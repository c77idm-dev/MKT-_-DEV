import { sql } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { pode } from '@/modules/auth/permissoes';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import type { SituacaoProcessamento } from '@/modules/midia/dominio';
import {
  ErroChat,
  ESPERA_ENVIO_MS,
  LIMITE_MENSAGENS_POR_CONSULTA,
  LIMITE_MENSAGENS_POR_MINUTO,
  MENSAGEM_MUITAS_MENSAGENS,
  perfilDaConversa,
  type PerfilConversa,
  type SituacaoConversa,
} from './dominio';

/**
 * (extra, E35, Frente C) O que as conversas da devolução (E34) e da retirada do Full (E35) têm em comum: quem escreve, o
 * relógio do banco, o limite de mensagens por pessoa (que conta as DUAS tabelas, R6) e a montagem da conversa para a tela.
 * As consultas de cada dono ficam no próprio arquivo (`mensagens.ts` para a devolução, `retirada.ts` para a retirada):
 * as tabelas vivas do chat da devolução não mudam (plano §7, alternativa aceita).
 */

/** De quem é a conversa. */
export type DonoConversa = { tipo: 'devolucao'; id: string } | { tipo: 'retirada'; id: string };

export type FotoDaMensagem = { evidenciaId: string; situacao: SituacaoProcessamento; url: string | null };

export type MensagemTela = {
  id: string;
  autorPerfil: PerfilConversa;
  autorNome: string | null;
  /** Escrita por quem está vendo. */
  minha: boolean;
  /** Do mesmo lado de quem está vendo (o "visto" é por lado, pergunta 14). */
  doMeuLado: boolean;
  texto: string | null;
  criadaEm: Date;
  foto: FotoDaMensagem | null;
  /** A foto existiu e saiu pelo prazo de guarda. */
  fotoRemovida: boolean;
  /** O outro lado já abriu a conversa depois desta mensagem. */
  vistaPeloOutroLado: boolean;
};

export type ConversaTela = {
  mensagens: MensagemTela[];
  situacao: SituacaoConversa | null;
  vistoPeloOutroLadoAte: Date | null;
  ultimaMensagemEm: Date | null;
  resolvidaEm: Date | null;
  /** Há mensagens mais antigas que as devolvidas (o limite de 100). */
  temMaisAntigas: boolean;
};

export const CONVERSA_VAZIA: ConversaTela = {
  mensagens: [],
  situacao: null,
  vistoPeloOutroLadoAte: null,
  ultimaMensagemEm: null,
  resolvidaEm: null,
  temMaisAntigas: false,
};

let esperaMs = ESPERA_ENVIO_MS;

/** Só para testes: encurta (ou, sem argumento, restaura) a espera da linha no envio. */
export function definirEsperaDoChatParaTestes(ms: number = ESPERA_ENVIO_MS): void {
  esperaMs = ms;
}

/** O `lock_timeout` do envio (vale para todas as esperas da transação). */
export async function limitarEsperaDoEnvio(tx: DbOuTx): Promise<void> {
  await tx.execute(sql`select set_config('lock_timeout', ${`${esperaMs}ms`}, true)`);
}

/** Relógio único do banco (R7), com precisão de milissegundo (o que o navegador devolve no `depois` e na resolução). */
export async function relogioDoBanco(db: DbOuTx): Promise<Date> {
  const [r] = await db.execute<{ agora: Date | string }>(sql`select date_trunc('milliseconds', clock_timestamp()) as agora`);
  return new Date(r.agora);
}

/** Só Operador e Gestor escrevem (o Fiscal só lê). */
export function exigirQuemConversa(usuario: UsuarioSessao): PerfilConversa {
  const perfil = perfilDaConversa(usuario.perfil);
  if (!perfil || !pode(usuario.perfil, 'conversar_devolucoes')) throw new ErroChat('Seu perfil só lê a conversa.', 403);
  return perfil;
}

/** Quem pode ler a conversa: quem conversa e quem acompanha (o Fiscal). */
export function podeLerConversa(usuario: UsuarioSessao): boolean {
  return pode(usuario.perfil, 'conversar_devolucoes') || pode(usuario.perfil, 'acompanhar');
}

/**
 * R6/R7: no máximo 20 mensagens por pessoa por minuto, somando as conversas das devoluções e das retiradas. Toma a trava
 * consultiva da pessoa (`chat:<usuario>`, a mesma das fotos do chat) até o fim da transação: dois envios ao mesmo tempo
 * contam um depois do outro.
 */
export async function exigirLimiteDeMensagens(tx: DbOuTx, usuarioId: string, quando: Date): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`chat:${usuarioId}`}))`);
  const desde = new Date(quando.getTime() - 60_000).toISOString();
  const [r] = await tx.execute<{ total: number | string }>(sql`
    select (select count(*) from "mensagens_devolucao" where "autor_id" = ${usuarioId}::uuid and "criada_em" > ${desde}::timestamptz)
         + (select count(*) from "mensagens_retirada" where "autor_id" = ${usuarioId}::uuid and "criada_em" > ${desde}::timestamptz) as "total"`);
  if (Number(r.total) >= LIMITE_MENSAGENS_POR_MINUTO) throw new ErroChat(MENSAGEM_MUITAS_MENSAGENS, 429);
}

/** O estado da conversa lido do banco (as colunas são as mesmas nas duas tabelas). */
export type EstadoConversa = {
  situacao: string;
  ultimaMensagemEm: Date;
  operadorVistoAte: Date | null;
  gestorVistoAte: Date | null;
  resolvidaEm: Date | null;
};

/** Uma mensagem lida do banco, com o autor e a foto (as colunas são as mesmas nas duas tabelas). */
export type LinhaMensagem = {
  id: string;
  autorId: string | null;
  autorPerfil: string;
  autorNome: string | null;
  texto: string | null;
  criadaEm: Date;
  tinhaFoto: boolean;
  evidenciaId: string | null;
  situacaoFoto: SituacaoProcessamento | null;
  caminho: string | null;
  provedor: string | null;
};

/**
 * Monta a conversa para a tela. `linhas` já vem da mais antiga para a mais nova; sem `depois` traz até 101 (a 101.ª só
 * diz que há mais antigas e é descartada).
 */
export function montarConversaTela(
  usuario: UsuarioSessao,
  c: EstadoConversa,
  linhas: LinhaMensagem[],
  depois: Date | undefined,
  links: Map<string, string>,
): ConversaTela {
  const meuLado = perfilDaConversa(usuario.perfil);
  const temMaisAntigas = !depois && linhas.length > LIMITE_MENSAGENS_POR_CONSULTA;
  const visiveis = linhasVisiveis(linhas, depois);
  const vistoAte = (lado: PerfilConversa) => (lado === 'OPERADOR' ? c.gestorVistoAte : c.operadorVistoAte);
  return {
    situacao: c.situacao as SituacaoConversa,
    ultimaMensagemEm: c.ultimaMensagemEm,
    resolvidaEm: c.resolvidaEm,
    // O Fiscal só lê: para ele, "visto" é o do Gestor.
    vistoPeloOutroLadoAte: vistoAte(meuLado ?? 'OPERADOR'),
    temMaisAntigas,
    mensagens: visiveis.map((l) => {
      const autorPerfil = l.autorPerfil as PerfilConversa;
      const visto = vistoAte(autorPerfil);
      return {
        id: l.id,
        autorPerfil,
        autorNome: l.autorNome,
        minha: l.autorId === usuario.id,
        doMeuLado: autorPerfil === meuLado,
        texto: l.texto,
        criadaEm: l.criadaEm,
        foto: l.evidenciaId ? { evidenciaId: l.evidenciaId, situacao: l.situacaoFoto!, url: links.get(l.evidenciaId) ?? null } : null,
        fotoRemovida: l.tinhaFoto && (!l.evidenciaId || l.situacaoFoto === 'APAGADA'),
        vistaPeloOutroLado: visto !== null && visto.getTime() >= l.criadaEm.getTime(),
      };
    }),
  };
}

/** As linhas que a tela mostra: sem `depois`, a 101.ª (a mais antiga) só avisa que há mais antigas. */
export function linhasVisiveis(linhas: LinhaMensagem[], depois: Date | undefined): LinhaMensagem[] {
  return !depois && linhas.length > LIMITE_MENSAGENS_POR_CONSULTA ? linhas.slice(1) : linhas;
}

/** As fotos das linhas visíveis, para pedir os links assinados de uma vez. */
export function fotosDasLinhas(linhas: LinhaMensagem[], depois: Date | undefined): { id: string; situacao: SituacaoProcessamento; caminho: string | null; provedor: string | null }[] {
  return linhasVisiveis(linhas, depois)
    .filter((l) => l.evidenciaId)
    .map((l) => ({ id: l.evidenciaId!, situacao: l.situacaoFoto!, caminho: l.caminho, provedor: l.provedor }));
}
