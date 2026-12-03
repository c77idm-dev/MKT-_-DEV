import { and, asc, eq, inArray, isNull, like, notInArray, or, sql } from 'drizzle-orm';
import { ehRecusaDefinitiva, logErroML, mensagemErroML } from '@/conectores/marketplace/mercadolivre/erros';
import type { MotivoCanal } from '@/conectores/marketplace/tipos';
import type { DbOuTx } from '@/db/client';
import { contestacoesCanal, devolucoes, eventosHistorico, evidencias, itensDevolucao, reclamacoesMl } from '@/db/schema';
import { ehUuid } from '@/lib/uuid';
import type { DestinoItem, MotivoItem, StatusItem } from '@/modules/devolucoes/dominio';
import type { TipoEvidencia } from '@/modules/midia/dominio';
import { registrarEvento } from '@/modules/historico/eventos';
import { configML, type ConfigML } from './config';
import { obterConectorML } from './conector';
import { ErroContaML } from './contas';
import { motivoCanalML } from './dominio';

export type ItemConferido = {
  id: string;
  unidade: number;
  sku: string;
  status: StatusItem;
  destino: DestinoItem | null;
  motivo: MotivoItem | null;
  observacao: string | null;
};
export type Decisao = { tipo: 'OK' } | { tipo: 'CONTESTAR'; motivo: MotivoCanal; itensProblema: ItemConferido[] };

/** Suposição A9 do plano: limites do ML para a mensagem e para o número de fotos. */
export const LIMITE_MENSAGEM = 2000;
export const MAX_FOTOS_CONTESTACAO = 10;
/** Vão ao ML só fotos (spec §7.4: o vídeo fica no sistema como prova). */
export const TIPOS_FOTO_CONTESTACAO = ['FOTO_1_ETIQUETA', 'FOTO_2_EMBALAGEM', 'FOTO_3_PRODUTO', 'FOTO_4_CODIGO_SERIAL', 'EXTRA'] as const;
/**
 * (extra, E34) Devolução nova (fluxo 2): as fotos do pacote que vão ao ML, na ordem de envio (o defeito e a etiqueta
 * primeiro). A avaria das unidades e as Etiq. 2 e 3 só completam as vagas que sobrarem. Nunca a do chat nem a do guardado.
 */
export const TIPOS_FOTO_CONTESTACAO_V2 = [
  'PROD_DEFEITO',
  'ETIQ_1',
  'PROD_FRENTE',
  'PROD_VERSO',
  'PROD_LADO_E',
  'PROD_LADO_D',
  'PROD_TOPO',
  'PROD_BASE',
  'PROD_EMBALAGEM',
  'CODIGO_BARRAS',
  'EXTRA',
  'ETIQ_2',
  'ETIQ_3',
] as const satisfies readonly TipoEvidencia[];

/** Texto do motivo do item na mensagem ao ML (minúsculo, no meio da frase). */
export const TEXTO_MOTIVO_ITEM: Record<MotivoItem, string> = {
  AVARIADO: 'avariado',
  USADO: 'usado',
  DIVERGENTE: 'diferente do anunciado',
  INCOMPLETO: 'incompleto',
  COM_DEFEITO: 'com defeito',
  AUSENTE: 'não veio no pacote',
  OUTRO: 'outro problema',
};

function motivoDoItem(i: ItemConferido): MotivoItem | null {
  if (i.status === 'AUSENTE' || i.motivo === 'AUSENTE') return 'AUSENTE';
  if (i.destino === 'PROBLEMA') return i.motivo ?? 'OUTRO';
  return null;
}

/** Spec §6.3 e contrato §5.4: todos BOM → OK; algum PROBLEMA ou AUSENTE → contestação com o motivo do 1º item com problema (D8). */
export function decidirResultado(itens: ItemConferido[]): Decisao {
  const problemas = [...itens].sort((a, b) => a.unidade - b.unidade).filter((i) => motivoDoItem(i) !== null);
  const primeiro = problemas[0];
  if (!primeiro) return { tipo: 'OK' };
  return { tipo: 'CONTESTAR', motivo: motivoCanalML(motivoDoItem(primeiro) ?? 'OUTRO'), itensProblema: problemas };
}

/**
 * Texto inicial da contestação; o Gestor edita antes de enviar (D8). (extra, E34) Na devolução nova (`fluxoVersao` 2),
 * a observação do Gestor na análise entra antes da linha das fotos, que passa a falar das fotos do pacote.
 */
export function mensagemContestacao(p: {
  codigo: string;
  itensProblema: ItemConferido[];
  fotos: number;
  fluxoVersao?: number;
  observacaoGestor?: string | null;
}): string {
  const linhas = p.itensProblema.map((i) => {
    const observacao = i.observacao?.trim() ? ` ${i.observacao.trim()}` : '';
    return `- Unidade ${i.unidade} (SKU ${i.sku}): ${TEXTO_MOTIVO_ITEM[motivoDoItem(i) ?? 'OUTRO']}.${observacao}`;
  });
  const observacaoGestor = p.observacaoGestor?.trim();
  const linhaFotos = p.fluxoVersao === 2 ? 'As fotos do pacote estão anexadas.' : 'As fotos da conferência estão anexadas.';
  const texto = [
    `Na conferência da devolução ${p.codigo} encontramos:`,
    ...linhas,
    ...(observacaoGestor ? [`Observação: ${observacaoGestor}`] : []),
    ...(p.fotos > 0 ? [linhaFotos] : []),
  ].join('\n');
  return texto.length > LIMITE_MENSAGEM ? `${texto.slice(0, LIMITE_MENSAGEM - 1)}…` : texto;
}

/**
 * Fotos 1 e 2, Fotos 3 e 4 dos itens com problema, e extras; sem as que falharam (decisão 7 do plano).
 * (extra, E34) Na devolução nova, as fotos do pacote na ordem de TIPOS_FOTO_CONTESTACAO_V2 (fotosV2).
 */
export async function fotosParaContestacao(db: DbOuTx, devolucaoId: string, itensProblemaIds: string[]): Promise<string[]> {
  const [d] = await db.select({ fluxoVersao: devolucoes.fluxoVersao }).from(devolucoes).where(eq(devolucoes.id, devolucaoId));
  if (d?.fluxoVersao === 2) return fotosV2(db, devolucaoId, itensProblemaIds);
  const linhas = await db
    .select({ id: evidencias.id })
    .from(evidencias)
    .where(
      and(
        eq(evidencias.devolucaoId, devolucaoId),
        inArray(evidencias.tipo, [...TIPOS_FOTO_CONTESTACAO]),
        like(evidencias.tipoConteudo, 'image/%'),
        notInArray(evidencias.situacaoProcessamento, ['FALHOU', 'APAGADA']),
        itensProblemaIds.length > 0 ? or(isNull(evidencias.itemId), inArray(evidencias.itemId, itensProblemaIds)) : isNull(evidencias.itemId),
      ),
    )
    // Melhoria 2: as Fotos 1 a 4 sempre antes das fotos da avaria (EXTRA), sem depender da ordem do enum no banco.
    .orderBy(asc(sql`case when ${evidencias.tipo} = 'EXTRA' then 1 else 0 end`), asc(evidencias.tipo), asc(evidencias.enviadoEm))
    .limit(MAX_FOTOS_CONTESTACAO);
  return linhas.map((l) => l.id);
}

/**
 * (extra, E34) Até MAX_FOTOS_CONTESTACAO fotos da devolução nova: só imagens prontas (sem as que falharam ou foram
 * apagadas), as do pacote e a avaria das unidades com problema, na ordem de TIPOS_FOTO_CONTESTACAO_V2 decidida no SQL
 * (sem depender da ordem do enum no banco). A do chat e a do guardado ficam de fora (não estão na lista).
 */
async function fotosV2(db: DbOuTx, devolucaoId: string, itensProblemaIds: string[]): Promise<string[]> {
  const ordem = sql`array_position(array[${sql.join(
    TIPOS_FOTO_CONTESTACAO_V2.map((t) => sql`${t}::text`),
    sql`, `,
  )}]::text[], ${evidencias.tipo}::text)`;
  const linhas = await db
    .select({ id: evidencias.id })
    .from(evidencias)
    .where(
      and(
        eq(evidencias.devolucaoId, devolucaoId),
        inArray(evidencias.tipo, [...TIPOS_FOTO_CONTESTACAO_V2]),
        like(evidencias.tipoConteudo, 'image/%'),
        notInArray(evidencias.situacaoProcessamento, ['FALHOU', 'APAGADA']),
        eq(evidencias.origemChat, false),
        itensProblemaIds.length > 0 ? or(isNull(evidencias.itemId), inArray(evidencias.itemId, itensProblemaIds)) : isNull(evidencias.itemId),
      ),
    )
    .orderBy(asc(ordem), asc(evidencias.enviadoEm), asc(evidencias.id))
    .limit(MAX_FOTOS_CONTESTACAO);
  return linhas.map((l) => l.id);
}

async function jaTemEvento(db: DbOuTx, devolucaoId: string, acao: string, motivo?: string): Promise<boolean> {
  const [e] = await db
    .select({ id: eventosHistorico.id })
    .from(eventosHistorico)
    .where(
      and(
        eq(eventosHistorico.entidade, 'devolucao'),
        eq(eventosHistorico.entidadeId, devolucaoId),
        eq(eventosHistorico.acao, acao),
        motivo === undefined ? undefined : sql`${eventosHistorico.dados}->>'motivo' = ${motivo}`,
      ),
    )
    .limit(1);
  return e !== undefined;
}

/**
 * (extra, E29) O "OK" já chegou ao ML: enviado pela API ou respondido à mão (modo bitbrain). Ele não volta: as correções
 * do Gestor avisam, e a contestação aberta depois dele fica registrada como divergência.
 */
export async function okJaDadoNoML(db: DbOuTx, devolucaoId: string): Promise<boolean> {
  return (await jaTemEvento(db, devolucaoId, 'ml_resultado_ok_enviado')) || (await jaTemEvento(db, devolucaoId, 'ml_ok_respondido_a_mao'));
}

/**
 * (extra, E29) O "OK" só pendente (modo bitbrain, ainda não respondido à mão) não saiu do sistema: quando a conferência
 * muda (reaberta, chegada desfeita ou agora com problema), ele sai de "Respostas para dar no ML", com o evento. A nova
 * conclusão sem problema o põe de volta (`registrarOkPendente`). Devolve se havia um.
 */
export async function descartarOkPendente(tx: DbOuTx, devolucaoId: string, agora: Date, usuarioId: string | null, motivo: string): Promise<boolean> {
  const limpas = await tx
    .update(reclamacoesMl)
    .set({ respostaPendente: null })
    .where(and(eq(reclamacoesMl.devolucaoId, devolucaoId), eq(reclamacoesMl.respostaPendente, 'OK')))
    .returning({ claimId: reclamacoesMl.claimId });
  if (limpas.length === 0) return false;
  await registrarEvento(tx, {
    entidade: 'devolucao',
    entidadeId: devolucaoId,
    acao: 'ml_ok_pendente_descartado',
    usuarioId,
    em: agora,
    dados: { motivo, antes: { respostaPendente: 'OK' }, depois: { respostaPendente: null } },
  });
  return true;
}

/** (extra, E29) O resultado novo contradiz o que já foi dado ao ML: fica no histórico, uma vez por motivo. */
async function registrarDivergencia(db: DbOuTx, devolucaoId: string, motivo: 'contestacao_depois_do_ok' | 'ok_com_contestacao', agora: Date): Promise<void> {
  if (await jaTemEvento(db, devolucaoId, 'ml_resultado_divergente', motivo)) return;
  await registrarEvento(db, { entidade: 'devolucao', entidadeId: devolucaoId, acao: 'ml_resultado_divergente', usuarioId: null, em: agora, dados: { motivo } });
}

/** (extra, E29) As etapas em que o resultado da conferência vale: a conferência terminada. */
const ETAPAS_DO_RESULTADO: readonly string[] = ['AGUARDANDO_NF', 'CONCLUIDA'];

export type ResultadoProcessamento =
  | 'sem_devolucao'
  | 'outro_canal'
  | 'sem_vinculo'
  | 'ok_enviado'
  | 'ok_ja_enviado'
  | 'ok_recusado'
  | 'ok_pendente_manual'
  | 'ok_pendente_ja_registrado'
  | 'contestacao_criada'
  | 'contestacao_existente'
  // (extra, E29)
  | 'fora_da_etapa'
  | 'ok_bloqueado_contestacao'
  | 'contestacao_criada_apos_ok';

/**
 * (extra, E29, revisão) A devolução travada e o resultado dela: primeiro a linha (`for update`, a mesma trava das
 * correções do Gestor), depois a trava de aviso do resultado. A ordem é sempre esta (linha, depois aviso): quem trava a
 * linha primeiro (reabrir, desfazer, trocar o estoque) nunca espera quem já tem o aviso, e o contrário também não.
 * Devolve o que a tarefa precisa, lido já com a trava: a tarefa que esperava vê o resultado da correção que comitou.
 */
async function travarResultado(tx: DbOuTx, devolucaoId: string) {
  const [d] = await tx
    .select({
      id: devolucoes.id,
      codigo: devolucoes.codigo,
      devolucaoExternaId: devolucoes.devolucaoExternaId,
      reclamacaoId: devolucoes.reclamacaoId,
      prazo: devolucoes.prazoConferenciaCanal,
      status: devolucoes.status,
      conferidaEm: devolucoes.conferidaEm,
      fluxoVersao: devolucoes.fluxoVersao,
      analiseObservacao: devolucoes.analiseObservacao,
    })
    .from(devolucoes)
    .where(eq(devolucoes.id, devolucaoId))
    .for('update');
  await travaDoResultado(tx, devolucaoId);
  return d ?? null;
}

/**
 * (extra, E29, revisão) A trava de aviso do resultado (a mesma chave do envio do "OK" e da contestação). Reabrir e
 * desfazer a tomam depois de travar a linha, para esperar a tarefa que está no meio do envio.
 */
export async function travaDoResultado(tx: DbOuTx, devolucaoId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(3, hashtext(${`resultado:${devolucaoId}`}))`);
}

/**
 * Tarefa ml.enviar-resultado (contrato §5.4), enviada pela Fase 2 ao concluir a conferência. Idempotente:
 * - o "OK" vai uma vez (trava por devolução e o evento ml_resultado_ok_enviado);
 * - a contestação é uma por devolução (índice único).
 * Lança (nova tentativa) só em erro passageiro ou sem conta conectada.
 * (extra, E29) As correções do Gestor mudam a conferência depois do resultado:
 * - fora da conferência terminada (reaberta, chegada desfeita, cancelada), a tarefa que ainda estava na fila não faz nada;
 *   a nova conclusão manda de novo (outra chave na fila);
 * - com a contestação já enviada, pedida ou que falhou, o "OK" não vai (nem fica pendente): divergência no histórico;
 * - a contestação nova tira o "OK" só pendente da lista e, depois do "OK" já dado no ML, fica registrada como divergência
 *   (a E29 manda abrir a contestação; quem chama avisa o Gestor).
 * (revisão da E29) A decisão é tomada com a devolução travada: a etapa, a conferência, as unidades e a contestação são
 * lidas dentro da transação (a correção do Gestor que comitou antes é vista; a que chega depois espera a tarefa).
 */
export async function processarResultadoConferencia(
  db: DbOuTx,
  devolucaoId: string,
  agora: Date,
  config: ConfigML = configML(),
): Promise<ResultadoProcessamento> {
  if (!ehUuid(devolucaoId)) return 'sem_devolucao';
  // Leitura sem trava, só do que não muda com as correções: de quem é a devolução e se ela tem o vínculo com o ML.
  const [previa] = await db
    .select({ id: devolucoes.id, canal: devolucoes.canal, devolucaoExternaId: devolucoes.devolucaoExternaId })
    .from(devolucoes)
    .where(eq(devolucoes.id, devolucaoId));
  if (!previa) return 'sem_devolucao';
  if (previa.canal !== 'MERCADO_LIVRE') return 'outro_canal';
  if (!previa.devolucaoExternaId) {
    if (!(await jaTemEvento(db, previa.id, 'ml_resultado_sem_vinculo'))) {
      await registrarEvento(db, { entidade: 'devolucao', entidadeId: previa.id, acao: 'ml_resultado_sem_vinculo', usuarioId: null, em: agora });
    }
    return 'sem_vinculo';
  }

  return db.transaction(async (tx): Promise<ResultadoProcessamento> => {
    const dev = await travarResultado(tx, previa.id);
    if (!dev) return 'sem_devolucao';
    const devolucaoExternaId = dev.devolucaoExternaId;
    if (!devolucaoExternaId) return 'sem_vinculo';
    if (!ETAPAS_DO_RESULTADO.includes(dev.status) || !dev.conferidaEm) return 'fora_da_etapa';

    const itens = await tx
      .select({
        id: itensDevolucao.id,
        unidade: itensDevolucao.unidade,
        sku: itensDevolucao.sku,
        status: itensDevolucao.status,
        destino: itensDevolucao.destino,
        motivo: itensDevolucao.motivo,
        observacao: itensDevolucao.observacao,
      })
      .from(itensDevolucao)
      .where(eq(itensDevolucao.devolucaoId, dev.id))
      .orderBy(asc(itensDevolucao.unidade));
    const decisao = decidirResultado(itens);

    if (decisao.tipo === 'CONTESTAR') {
      const fotos = await fotosParaContestacao(
        tx,
        dev.id,
        decisao.itensProblema.map((i) => i.id),
      );
      await descartarOkPendente(tx, dev.id, agora, null, 'A conferência tem unidade com problema: a contestação fica no lugar do "OK".');
      const okDado = await okJaDadoNoML(tx, dev.id);
      const [nova] = await tx
        .insert(contestacoesCanal)
        .values({
          devolucaoId: dev.id,
          motivoCanal: decisao.motivo,
          mensagem: mensagemContestacao({
            codigo: dev.codigo,
            itensProblema: decisao.itensProblema,
            fotos: fotos.length,
            fluxoVersao: dev.fluxoVersao,
            observacaoGestor: dev.analiseObservacao,
          }),
          evidencias: fotos,
          prazo: dev.prazo,
          criadaEm: agora,
          atualizadaEm: agora,
        })
        .onConflictDoNothing({ target: contestacoesCanal.devolucaoId })
        .returning({ id: contestacoesCanal.id });
      if (!nova) return 'contestacao_existente';
      await registrarEvento(tx, {
        entidade: 'devolucao',
        entidadeId: dev.id,
        acao: 'contestacao_criada',
        usuarioId: null,
        dados: { contestacaoId: nova.id, motivo: decisao.motivo, fotos: fotos.length },
        em: agora,
      });
      if (!okDado) return 'contestacao_criada';
      await registrarDivergencia(tx, dev.id, 'contestacao_depois_do_ok', agora);
      return 'contestacao_criada_apos_ok';
    }

    // (extra, E29) O que já foi mandado ao ML não volta: com a contestação enviada, pedida ou que falhou, o "OK" não vai.
    const [contestacao] = await tx
      .select({ status: contestacoesCanal.status, revisadoPor: contestacoesCanal.revisadoPor })
      .from(contestacoesCanal)
      .where(eq(contestacoesCanal.devolucaoId, dev.id));
    if (contestacao && (contestacao.status !== 'AGUARDANDO_GESTOR' || contestacao.revisadoPor !== null)) {
      await registrarDivergencia(tx, dev.id, 'ok_com_contestacao', agora);
      return 'ok_bloqueado_contestacao';
    }

    // §4.6: no modo bitbrain o sistema não escreve no ML; o "OK" fica pendente para o Gestor responder à mão.
    if (config.modo === 'bitbrain') return registrarOkPendente(tx, { id: dev.id, reclamacaoId: dev.reclamacaoId }, agora);

    if (await jaTemEvento(tx, dev.id, 'ml_resultado_ok_enviado')) return 'ok_ja_enviado';
    const conector = await obterConectorML(db);
    if (!conector) throw new ErroContaML('A conta do Mercado Livre não está conectada: o "OK" vai quando ela voltar.');
    try {
      await conector.enviarResultadoConferencia(devolucaoExternaId, { tipo: 'OK' });
    } catch (erro) {
      if (!ehRecusaDefinitiva(erro)) throw erro;
      logErroML('resultado OK', erro, { devolucaoId: dev.id });
      await registrarEvento(tx, {
        entidade: 'devolucao',
        entidadeId: dev.id,
        acao: 'ml_resultado_ok_recusado',
        usuarioId: null,
        dados: { erro: mensagemErroML(erro) },
        em: agora,
      });
      return 'ok_recusado';
    }
    await registrarEvento(tx, { entidade: 'devolucao', entidadeId: dev.id, acao: 'ml_resultado_ok_enviado', usuarioId: null, em: agora });
    return 'ok_enviado';
  });
}

/**
 * Modo bitbrain (§4.6): grava resposta_pendente = 'OK' na reclamação e o evento ml_resposta_manual_pendente.
 * Idempotente: rodar de novo não repete, e depois de "Marcar como respondido" a pendência não volta (o "OK" já está no
 * ML). (extra, E29) O "OK" pendente que uma correção do Gestor tirou (`descartarOkPendente`) volta na nova conclusão.
 */
export async function registrarOkPendente(
  db: DbOuTx,
  dev: { id: string; reclamacaoId: string | null },
  agora: Date,
): Promise<'ok_pendente_manual' | 'ok_pendente_ja_registrado' | 'sem_vinculo'> {
  const reclamacaoId = dev.reclamacaoId;
  if (!reclamacaoId) return 'sem_vinculo';
  return db.transaction(async (tx) => {
    await travaDoResultado(tx, dev.id);
    if (await jaTemEvento(tx, dev.id, 'ml_ok_respondido_a_mao')) return 'ok_pendente_ja_registrado';
    const [atual] = await tx.select({ resposta: reclamacoesMl.respostaPendente }).from(reclamacoesMl).where(eq(reclamacoesMl.claimId, reclamacaoId));
    if (atual?.resposta === 'OK') return 'ok_pendente_ja_registrado';
    await tx
      .insert(reclamacoesMl)
      .values({ claimId: reclamacaoId, devolucaoId: dev.id, sincronizadaEm: agora, respostaPendente: 'OK' })
      .onConflictDoUpdate({ target: reclamacoesMl.claimId, set: { respostaPendente: 'OK' } });
    await registrarEvento(tx, {
      entidade: 'devolucao',
      entidadeId: dev.id,
      acao: 'ml_resposta_manual_pendente',
      usuarioId: null,
      dados: { resposta: 'OK' },
      em: agora,
    });
    return 'ok_pendente_manual';
  });
}
