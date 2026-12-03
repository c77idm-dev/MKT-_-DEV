import { and, asc, count, desc, eq, gt, gte, sql } from 'drizzle-orm';
import type { Db, DbOuTx } from '@/db/client';
import { ehLockTimeout, ehViolacaoDeUnicidade } from '@/db/erros';
import { conversas, devolucoes, evidencias, mensagensDevolucao, usuarios } from '@/db/schema';
import { ehUuid } from '@/lib/uuid';
import { devolucaoVisivel } from '@/modules/apagadas/filtro';
import { pode } from '@/modules/auth/permissoes';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { exigirAcessoDevolucao } from '@/modules/empresas/acesso';
import { ErroEmpresa, MENSAGEM_DEVOLUCAO_NAO_ENCONTRADA } from '@/modules/empresas/tipos';
import { registrarEvento } from '@/modules/historico/eventos';
import type { SituacaoProcessamento } from '@/modules/midia/dominio';
import { linksDasEvidencias } from '@/modules/midia/links-evidencias';
import {
  ErroChat,
  ESPERA_ENVIO_MS,
  LIMITE_MENSAGENS_POR_CONSULTA,
  LIMITE_MENSAGENS_POR_MINUTO,
  limparTexto,
  MENSAGEM_MUITAS_MENSAGENS,
  MENSAGEM_NAO_CONSEGUI_ENVIAR,
  perfilDaConversa,
  reabreAConversa,
  situacaoAposMensagem,
  validarMensagem,
  type PerfilConversa,
  type SituacaoConversa,
} from './dominio';

/**
 * (extra, E34, Frente C) Mensagens do chat interno (contrato §5, §8.4 e R7).
 * Ordem de travas (§5.2): o chat NÃO trava a devolução (lê empresa e status sem FOR UPDATE); trava só a linha de `conversas`.
 * O INSERT com chave estrangeira para a devolução toma FOR KEY SHARE, que espera o FOR UPDATE do job do ML: por isso o
 * envio roda com `lock_timeout` curto e, no estouro, diz "Não consegui enviar agora" (o cliente mantém o rascunho).
 * Nunca registra em log o texto das mensagens.
 */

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

let esperaMs = ESPERA_ENVIO_MS;

/** Só para testes: encurta (ou, sem argumento, restaura) a espera da linha no envio. */
export function definirEsperaDoChatParaTestes(ms: number = ESPERA_ENVIO_MS): void {
  esperaMs = ms;
}

/** Relógio único do banco (R7), com precisão de milissegundo (o que o navegador devolve no `depois` e na resolução). */
async function relogioDoBanco(db: DbOuTx): Promise<Date> {
  const [r] = await db.execute<{ agora: Date | string }>(sql`select date_trunc('milliseconds', clock_timestamp()) as agora`);
  return new Date(r.agora);
}

function naoEncontrada(): ErroChat {
  return new ErroChat(MENSAGEM_DEVOLUCAO_NAO_ENCONTRADA, 404);
}

/**
 * R7: 404 idêntico para devolução inexistente, apagada ou fora da empresa (a mesma mensagem e o mesmo código).
 * Devolve a empresa da devolução (nula só em dado antigo ainda sem empresa).
 */
async function devolucaoDoChat(db: DbOuTx, usuario: UsuarioSessao, devolucaoId: string): Promise<{ empresaId: string | null }> {
  if (!ehUuid(devolucaoId)) throw naoEncontrada();
  try {
    await exigirAcessoDevolucao(db, usuario, devolucaoId);
  } catch (erro) {
    if (erro instanceof ErroEmpresa) throw naoEncontrada();
    throw erro;
  }
  const [d] = await db
    .select({ empresaId: devolucoes.empresaId })
    .from(devolucoes)
    .where(and(eq(devolucoes.id, devolucaoId), devolucaoVisivel));
  if (!d) throw naoEncontrada();
  return d;
}

function exigirQuemConversa(usuario: UsuarioSessao): PerfilConversa {
  const perfil = perfilDaConversa(usuario.perfil);
  if (!perfil || !pode(usuario.perfil, 'conversar_devolucoes')) throw new ErroChat('Seu perfil só lê a conversa.', 403);
  return perfil;
}

/** A foto anexada: do tipo CHAT, da mesma devolução, enviada pelo próprio autor, sem falha e ainda sem mensagem. */
async function conferirFoto(tx: DbOuTx, devolucaoId: string, evidenciaId: string, usuario: UsuarioSessao): Promise<void> {
  const [e] = await tx
    .select({ tipo: evidencias.tipo, enviadoPor: evidencias.enviadoPor, situacao: evidencias.situacaoProcessamento, usadaEm: mensagensDevolucao.id })
    .from(evidencias)
    .leftJoin(mensagensDevolucao, eq(mensagensDevolucao.evidenciaId, evidencias.id))
    .where(and(eq(evidencias.id, evidenciaId), eq(evidencias.devolucaoId, devolucaoId)));
  const valida = e && e.tipo === 'CHAT' && e.enviadoPor === usuario.id && !e.usadaEm && e.situacao !== 'FALHOU' && e.situacao !== 'APAGADA';
  if (!valida) throw new ErroChat('Esta foto não pode ir nesta mensagem. Anexe a foto de novo.', 409);
}

/**
 * Envia a mensagem (texto de 1 a 2000 caracteres e/ou uma foto CHAT já enviada pelo tus). Cria a conversa na primeira
 * mensagem; a do Operador deixa a conversa aguardando o Gestor, a do Gestor a deixa respondida; as duas reabrem a
 * resolvida (evento `conversa_reaberta`). Limite de 20 por pessoa por minuto, contado sob trava consultiva da pessoa.
 */
export async function enviarMensagem(
  db: Db,
  p: { devolucaoId: string; texto: string | null; evidenciaId: string | null },
  usuario: UsuarioSessao,
  agora?: Date,
): Promise<{ mensagemId: string; situacao: SituacaoConversa }> {
  const perfil = exigirQuemConversa(usuario);
  const texto = limparTexto(p.texto);
  const evidenciaId = p.evidenciaId?.trim() || null;
  if (evidenciaId && !ehUuid(evidenciaId)) throw new ErroChat('Esta foto não pode ir nesta mensagem. Anexe a foto de novo.', 409);
  const erro = validarMensagem({ texto, evidenciaId });
  if (erro) throw new ErroChat(erro, 400);
  try {
    return await db.transaction(async (tx) => {
      // Vale para todas as esperas desta transação (a conversa, a trava consultiva e a chave estrangeira da devolução).
      await tx.execute(sql`select set_config('lock_timeout', ${`${esperaMs}ms`}, true)`);
      const d = await devolucaoDoChat(tx, usuario, p.devolucaoId);
      if (!d.empresaId) throw new ErroChat('Esta devolução ainda não tem empresa. Peça ao Gestor para escolher a empresa dela.', 409);
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`chat:${usuario.id}`}))`);
      const quando = agora ?? (await relogioDoBanco(tx));
      const [{ total }] = await tx
        .select({ total: count() })
        .from(mensagensDevolucao)
        .where(and(eq(mensagensDevolucao.autorId, usuario.id), gt(mensagensDevolucao.criadaEm, new Date(quando.getTime() - 60_000))));
      if (total >= LIMITE_MENSAGENS_POR_MINUTO) throw new ErroChat(MENSAGEM_MUITAS_MENSAGENS, 429);
      if (evidenciaId) await conferirFoto(tx, p.devolucaoId, evidenciaId, usuario);

      const [anterior] = await tx
        .select({ situacao: conversas.situacao })
        .from(conversas)
        .where(eq(conversas.devolucaoId, p.devolucaoId))
        .for('update');
      const situacao = situacaoAposMensagem(perfil);
      const quandoIso = quando.toISOString();
      const operadorVisto = perfil === 'OPERADOR' ? quandoIso : null;
      const gestorVisto = perfil === 'GESTOR' ? quandoIso : null;
      const gestorPor = perfil === 'GESTOR' ? usuario.id : null;
      // Datas vão em texto ISO (o driver não serializa Date em SQL escrito à mão).
      // A empresa vem da devolução (e, na mensagem, da conversa): a chave composta garante que nunca divergem.
      await tx.execute(sql`
        insert into "conversas" ("devolucao_id", "empresa_id", "situacao", "ultima_mensagem_em", "ultima_do_perfil",
                                 "operador_visto_ate", "gestor_visto_ate", "gestor_visto_por")
        select "d"."id", "d"."empresa_id", ${situacao}::text, ${quandoIso}::timestamptz, ${perfil}::text,
               ${operadorVisto}::timestamptz, ${gestorVisto}::timestamptz, ${gestorPor}::uuid
          from "devolucoes" "d" where "d"."id" = ${p.devolucaoId}::uuid
        on conflict ("devolucao_id") do update set
          "situacao" = excluded."situacao",
          "ultima_mensagem_em" = excluded."ultima_mensagem_em",
          "ultima_do_perfil" = excluded."ultima_do_perfil",
          "resolvida_em" = null,
          "resolvida_por" = null,
          "operador_visto_ate" = greatest("conversas"."operador_visto_ate", excluded."operador_visto_ate"),
          "gestor_visto_ate" = greatest("conversas"."gestor_visto_ate", excluded."gestor_visto_ate"),
          "gestor_visto_por" = coalesce(excluded."gestor_visto_por", "conversas"."gestor_visto_por")
        where excluded."ultima_mensagem_em" >= "conversas"."ultima_mensagem_em"`);
      const [nova] = await tx.execute<{ id: string }>(sql`
        insert into "mensagens_devolucao" ("devolucao_id", "empresa_id", "autor_id", "autor_perfil", "texto", "evidencia_id", "tinha_foto", "criada_em")
        select "c"."devolucao_id", "c"."empresa_id", ${usuario.id}::uuid, ${perfil}::text, ${texto}::text, ${evidenciaId}::uuid,
               ${evidenciaId !== null}::boolean, ${quandoIso}::timestamptz
          from "conversas" "c" where "c"."devolucao_id" = ${p.devolucaoId}::uuid
        returning "id"`);
      if (reabreAConversa((anterior?.situacao as SituacaoConversa | undefined) ?? null)) {
        await registrarEvento(tx, { entidade: 'devolucao', entidadeId: p.devolucaoId, acao: 'conversa_reaberta', usuarioId: usuario.id, em: quando, dados: {} });
      }
      const [atual] = await tx.select({ situacao: conversas.situacao }).from(conversas).where(eq(conversas.devolucaoId, p.devolucaoId));
      return { mensagemId: nova.id, situacao: atual.situacao as SituacaoConversa };
    });
  } catch (erro) {
    if (ehLockTimeout(erro)) throw new ErroChat(MENSAGEM_NAO_CONSEGUI_ENVIAR, 503);
    // A mesma foto em duas mensagens ao mesmo tempo: a segunda bate na unicidade de evidencia_id.
    if (ehViolacaoDeUnicidade(erro)) throw new ErroChat('Esta foto não pode ir nesta mensagem. Anexe a foto de novo.', 409);
    throw erro;
  }
}

/**
 * As mensagens da devolução, da mais antiga para a mais nova. Sem `depois`: as 100 mais recentes. Com `depois`: as que
 * chegaram depois (no máximo 100). Lê quem conversa (Operador e Gestor) e quem acompanha (o Fiscal, só leitura).
 */
export async function listarMensagens(db: DbOuTx, usuario: UsuarioSessao, devolucaoId: string, depois?: Date): Promise<ConversaTela> {
  if (!pode(usuario.perfil, 'conversar_devolucoes') && !pode(usuario.perfil, 'acompanhar')) throw naoEncontrada();
  await devolucaoDoChat(db, usuario, devolucaoId);
  const meuLado = perfilDaConversa(usuario.perfil);
  const [c] = await db
    .select({
      situacao: conversas.situacao,
      ultimaMensagemEm: conversas.ultimaMensagemEm,
      operadorVistoAte: conversas.operadorVistoAte,
      gestorVistoAte: conversas.gestorVistoAte,
      resolvidaEm: conversas.resolvidaEm,
    })
    .from(conversas)
    .where(eq(conversas.devolucaoId, devolucaoId));
  if (!c) return { mensagens: [], situacao: null, vistoPeloOutroLadoAte: null, ultimaMensagemEm: null, resolvidaEm: null, temMaisAntigas: false };

  const colunas = {
    id: mensagensDevolucao.id,
    autorId: mensagensDevolucao.autorId,
    autorPerfil: mensagensDevolucao.autorPerfil,
    autorNome: usuarios.nome,
    texto: mensagensDevolucao.texto,
    criadaEm: mensagensDevolucao.criadaEm,
    tinhaFoto: mensagensDevolucao.tinhaFoto,
    evidenciaId: evidencias.id,
    situacaoFoto: evidencias.situacaoProcessamento,
    caminho: evidencias.caminho,
    provedor: evidencias.provedor,
  };
  const base = db
    .select(colunas)
    .from(mensagensDevolucao)
    .leftJoin(usuarios, eq(usuarios.id, mensagensDevolucao.autorId))
    .leftJoin(evidencias, eq(evidencias.id, mensagensDevolucao.evidenciaId));
  const linhas = depois
    ? await base
        .where(and(eq(mensagensDevolucao.devolucaoId, devolucaoId), gt(mensagensDevolucao.criadaEm, depois)))
        .orderBy(asc(mensagensDevolucao.criadaEm), asc(mensagensDevolucao.id))
        .limit(LIMITE_MENSAGENS_POR_CONSULTA)
    : (
        await base
          .where(eq(mensagensDevolucao.devolucaoId, devolucaoId))
          .orderBy(desc(mensagensDevolucao.criadaEm), desc(mensagensDevolucao.id))
          .limit(LIMITE_MENSAGENS_POR_CONSULTA + 1)
      ).reverse();
  const temMaisAntigas = !depois && linhas.length > LIMITE_MENSAGENS_POR_CONSULTA;
  const visiveis = temMaisAntigas ? linhas.slice(1) : linhas;
  const links = await linksDasEvidencias(
    visiveis.filter((l) => l.evidenciaId).map((l) => ({ id: l.evidenciaId!, situacao: l.situacaoFoto!, caminho: l.caminho, provedor: l.provedor })),
  );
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

/** §5.1: ao abrir a conversa, o lado de quem abriu fica "visto" até a última mensagem. POST, só Operador e Gestor. */
export async function marcarVisto(db: Db, usuario: UsuarioSessao, devolucaoId: string, agora: Date = new Date()): Promise<void> {
  void agora;
  const perfil = exigirQuemConversa(usuario);
  await devolucaoDoChat(db, usuario, devolucaoId);
  const ultima = sql`(select max("m"."criada_em") from "mensagens_devolucao" "m" where "m"."devolucao_id" = ${devolucaoId}::uuid)`;
  if (perfil === 'OPERADOR') {
    await db
      .update(conversas)
      .set({ operadorVistoAte: sql`greatest(${conversas.operadorVistoAte}, ${ultima})` })
      .where(eq(conversas.devolucaoId, devolucaoId));
  } else {
    await db
      .update(conversas)
      .set({ gestorVistoAte: sql`greatest(${conversas.gestorVistoAte}, ${ultima})`, gestorVistoPor: usuario.id })
      .where(eq(conversas.devolucaoId, devolucaoId));
  }
}

/**
 * "Marcar como resolvida" (só o Gestor). R7: recebe a última mensagem que o Gestor viu na tela; se chegou outra depois,
 * recusa (ele lê antes). Resolvida de novo não faz nada. Evento `conversa_resolvida`.
 */
export async function resolverConversa(
  db: Db,
  p: { devolucaoId: string; ultimaMensagemEm: Date | null },
  usuario: UsuarioSessao,
  agora?: Date,
): Promise<void> {
  if (!pode(usuario.perfil, 'resolver_conversa')) throw new ErroChat('Só o Gestor marca a conversa como resolvida.', 403);
  await db.transaction(async (tx) => {
    await devolucaoDoChat(tx, usuario, p.devolucaoId);
    const [c] = await tx
      .select({ situacao: conversas.situacao, ultimaMensagemEm: conversas.ultimaMensagemEm })
      .from(conversas)
      .where(eq(conversas.devolucaoId, p.devolucaoId))
      .for('update');
    if (!c) throw new ErroChat('Ainda não há conversa nesta devolução.', 409);
    if (c.situacao === 'RESOLVIDA') return;
    if (p.ultimaMensagemEm && c.ultimaMensagemEm.getTime() > p.ultimaMensagemEm.getTime()) {
      throw new ErroChat('Chegou mensagem nova na conversa. Leia antes de marcar como resolvida.', 409);
    }
    const quando = agora ?? (await relogioDoBanco(tx));
    await tx
      .update(conversas)
      .set({
        situacao: 'RESOLVIDA',
        resolvidaEm: quando,
        resolvidaPor: usuario.id,
        gestorVistoAte: sql`greatest(${conversas.gestorVistoAte}, ${conversas.ultimaMensagemEm})`,
        gestorVistoPor: usuario.id,
      })
      .where(and(eq(conversas.devolucaoId, p.devolucaoId), gte(conversas.ultimaMensagemEm, c.ultimaMensagemEm)));
    await registrarEvento(tx, { entidade: 'devolucao', entidadeId: p.devolucaoId, acao: 'conversa_resolvida', usuarioId: usuario.id, em: quando, dados: {} });
  });
}
