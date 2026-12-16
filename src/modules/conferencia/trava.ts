import { and, count, eq } from 'drizzle-orm';
import type { Db, DbOuTx } from '@/db/client';
import { devolucoes, itensDevolucao, usuarios } from '@/db/schema';
import { devolucaoVisivel } from '@/modules/apagadas/filtro';
import { pode } from '@/modules/auth/permissoes';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { FLUXO_E34, rotuloStatus } from '@/modules/devolucoes/dominio';
import { travandoComEsperaCurta } from '@/modules/devolucoes/espera-da-linha';
import { exigirTransicao } from '@/modules/devolucoes/transicoes';
import { exigirAcessoDevolucao } from '@/modules/empresas/acesso';
import { registrarEvento } from '@/modules/historico/eventos';
import { ErroConferencia } from './erros';

/**
 * Lê a devolução travando a linha até o fim da transação: duas pessoas no mesmo pacote esperam uma pela outra.
 * (extra, E29) A apagada não é achada: nada da conferência vale para ela.
 */
export async function travarDevolucao(tx: DbOuTx, devolucaoId: string) {
  const [d] = await tx
    .select({
      id: devolucoes.id,
      codigo: devolucoes.codigo,
      status: devolucoes.status,
      canal: devolucoes.canal,
      naoIdentificada: devolucoes.naoIdentificada,
      conferenteId: devolucoes.conferenteId,
      // (extra, E34) O fluxo (1 antigo, 2 novo), a empresa e as versões otimistas.
      fluxoVersao: devolucoes.fluxoVersao,
      empresaId: devolucoes.empresaId,
      dadosVersao: devolucoes.dadosVersao,
      decisaoVersao: devolucoes.decisaoVersao,
    })
    .from(devolucoes)
    .where(and(eq(devolucoes.id, devolucaoId), devolucaoVisivel))
    .for('update');
  if (!d) throw new ErroConferencia('Devolução não encontrada.');
  return d;
}

/**
 * (extra, E34, contrato R4) A mesma trava, mas esperando a linha só uns segundos: a tarefa `ml.enviar-resultado` pode segurar
 * a devolução enquanto fala com o ML. Quem sobe `dados_versao` ou decide o "Guardei" usa esta e, logo depois, confere a
 * empresa DENTRO da trava (`exigirAcessoDevolucao`: o Gestor pode ter mudado a empresa no meio).
 */
export function travarComEsperaCurta(tx: DbOuTx, devolucaoId: string) {
  return travandoComEsperaCurta(tx, () => travarDevolucao(tx, devolucaoId));
}

/** Contrato R9-3: o Operador edita fotos e dados depois do envio só nos dois estados de espera do fluxo novo. */
const MENSAGEM_JA_GUARDADA = 'Já guardada. Peça ao Gestor para corrigir.';

/**
 * (extra, E34) Guarda da edição depois do envio (contrato §2, "Edição do Operador"): devolução do fluxo novo em
 * AGUARDANDO_ANALISE ou AGUARDANDO_GUARDAR, por quem opera devoluções e acessa a empresa (qualquer Operador da empresa,
 * pergunta 12). Trava a linha com espera curta.
 */
export async function exigirEdicaoDepoisDoEnvio(tx: DbOuTx, devolucaoId: string, usuario: UsuarioSessao) {
  if (!pode(usuario.perfil, 'operar_devolucoes')) throw new ErroConferencia('Seu perfil não edita devoluções.');
  const d = await travarComEsperaCurta(tx, devolucaoId);
  await exigirAcessoDevolucao(tx, usuario, devolucaoId);
  if (d.fluxoVersao !== FLUXO_E34) throw new ErroConferencia('Esta devolução segue o fluxo antigo: só o Gestor corrige, pelo Corrigir.');
  if (d.status === 'EM_CONFERENCIA') throw new ErroConferencia('A conferência ainda está aberta: edite pela conferência.');
  if (d.status !== 'AGUARDANDO_ANALISE' && d.status !== 'AGUARDANDO_GUARDAR') {
    const antes = d.status === 'PENDENTE_CHEGADA' || d.status === 'NO_CD_MARKETPLACE' || d.status === 'AGUARDANDO_CONFERENCIA';
    throw new ErroConferencia(antes ? 'Esta devolução ainda não foi enviada ao Gestor.' : MENSAGEM_JA_GUARDADA);
  }
  return d;
}

async function nomeDoUsuario(tx: DbOuTx, id: string | null): Promise<string> {
  if (!id) return 'outra pessoa';
  const [u] = await tx.select({ nome: usuarios.nome }).from(usuarios).where(eq(usuarios.id, id));
  return u?.nome ?? 'outra pessoa';
}

/** A conferência está aberta por este usuário. Toda gravação da bancada passa por aqui (trava conferida no servidor). */
export async function exigirConferente(tx: DbOuTx, devolucaoId: string, usuario: UsuarioSessao) {
  const d = await travarDevolucao(tx, devolucaoId);
  if (d.status !== 'EM_CONFERENCIA' || d.conferenteId !== usuario.id) {
    throw new ErroConferencia('A conferência desta devolução não está aberta por você. Abra a devolução de novo.');
  }
  return d;
}

export async function iniciarConferencia(db: Db, devolucaoId: string, usuario: UsuarioSessao, agora: Date = new Date()): Promise<void> {
  exigirTransicao({ de: 'AGUARDANDO_CONFERENCIA', para: 'EM_CONFERENCIA', ator: usuario.perfil }, 'Seu perfil não pode conferir devoluções.');
  await db.transaction(async (tx) => {
    const d = await travarDevolucao(tx, devolucaoId);
    // (segurança, B2) A empresa é conferida sempre, nos dois fluxos. Antes, no fluxo antigo a Server Action confiava na tela e no
    // "Conferir pacote", e um Operador podia virar conferente de uma devolução v1 de outra empresa chamando a ação com o UUID.
    await exigirAcessoDevolucao(tx, usuario, devolucaoId);
    if (d.status === 'EM_CONFERENCIA') {
      if (d.conferenteId === usuario.id) return; // já é dele: só continua
      // (extra, E34, contrato R9-1) O Gestor pediu correção: a conferência voltou sem dono; quem abrir assume.
      if (d.conferenteId === null && d.fluxoVersao === FLUXO_E34) {
        await tx.update(devolucoes).set({ conferenteId: usuario.id, atualizadaEm: agora }).where(eq(devolucoes.id, devolucaoId));
        await registrarEvento(tx, {
          entidade: 'devolucao',
          entidadeId: devolucaoId,
          acao: 'conferencia_iniciada',
          de: 'EM_CONFERENCIA',
          para: 'EM_CONFERENCIA',
          usuarioId: usuario.id,
          em: agora,
          dados: { aposCorrecao: true },
        });
        return;
      }
      throw new ErroConferencia(`Em conferência por ${await nomeDoUsuario(tx, d.conferenteId)}.`);
    }
    if (d.status !== 'AGUARDANDO_CONFERENCIA') {
      throw new ErroConferencia(`A devolução ${d.codigo} está ${rotuloStatus(d.status).toLowerCase()}: não dá para conferir.`);
    }
    const [{ unidades }] = await tx.select({ unidades: count() }).from(itensDevolucao).where(eq(itensDevolucao.devolucaoId, devolucaoId));
    // (extra, E32) O pacote não identificado só espera o Gestor enquanto não tem unidades: com os produtos informados pelo
    // Operador no Recebimento, a conferência começa sem ele.
    if (d.naoIdentificada && unidades === 0) {
      throw new ErroConferencia('Pacote não identificado: o Gestor identifica o pedido antes da conferência.');
    }
    if (unidades === 0) throw new ErroConferencia('A devolução não tem unidades para conferir.');
    await tx
      .update(devolucoes)
      .set({ status: 'EM_CONFERENCIA', conferenteId: usuario.id, conferenciaIniciadaEm: agora, atualizadaEm: agora })
      .where(eq(devolucoes.id, devolucaoId));
    await registrarEvento(tx, {
      entidade: 'devolucao',
      entidadeId: devolucaoId,
      acao: 'conferencia_iniciada',
      de: 'AGUARDANDO_CONFERENCIA',
      para: 'EM_CONFERENCIA',
      usuarioId: usuario.id,
      em: agora,
    });
  });
}

async function voltarParaAguardando(tx: DbOuTx, devolucaoId: string, agora: Date): Promise<void> {
  await tx
    .update(devolucoes)
    .set({ status: 'AGUARDANDO_CONFERENCIA', conferenteId: null, conferenciaIniciadaEm: null, atualizadaEm: agora })
    .where(eq(devolucoes.id, devolucaoId));
}

export async function desistirConferencia(db: Db, devolucaoId: string, usuario: UsuarioSessao, agora: Date = new Date()): Promise<void> {
  exigirTransicao({ de: 'EM_CONFERENCIA', para: 'AGUARDANDO_CONFERENCIA', ator: usuario.perfil }, 'Seu perfil não pode conferir devoluções.');
  await db.transaction(async (tx) => {
    await exigirConferente(tx, devolucaoId, usuario);
    await voltarParaAguardando(tx, devolucaoId, agora);
    await registrarEvento(tx, {
      entidade: 'devolucao',
      entidadeId: devolucaoId,
      acao: 'conferencia_interrompida',
      de: 'EM_CONFERENCIA',
      para: 'AGUARDANDO_CONFERENCIA',
      usuarioId: usuario.id,
      em: agora,
    });
  });
}

/** Spec §11: o Gestor pode liberar a trava (por exemplo, quando o celular de quem conferia quebrou). */
export async function liberarTrava(db: Db, devolucaoId: string, usuario: UsuarioSessao, agora: Date = new Date()): Promise<void> {
  if (usuario.perfil !== 'GESTOR') throw new ErroConferencia('Só o Gestor libera a trava da conferência.');
  exigirTransicao({ de: 'EM_CONFERENCIA', para: 'AGUARDANDO_CONFERENCIA', ator: usuario.perfil });
  await db.transaction(async (tx) => {
    const d = await travarDevolucao(tx, devolucaoId);
    if (d.status !== 'EM_CONFERENCIA') throw new ErroConferencia('Esta devolução não está em conferência.');
    const conferente = await nomeDoUsuario(tx, d.conferenteId);
    await voltarParaAguardando(tx, devolucaoId, agora);
    await registrarEvento(tx, {
      entidade: 'devolucao',
      entidadeId: devolucaoId,
      acao: 'conferencia_trava_liberada',
      de: 'EM_CONFERENCIA',
      para: 'AGUARDANDO_CONFERENCIA',
      usuarioId: usuario.id,
      em: agora,
      dados: { conferenteId: d.conferenteId, conferente },
    });
  });
}
