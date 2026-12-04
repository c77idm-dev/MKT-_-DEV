import { and, asc, eq, gt, inArray, isNotNull, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { contestacoesCanal, devolucoes, eventosHistorico, itensDevolucao, lotes, notasFiscais, retiradasFull } from '@/db/schema';
import { devolucaoIdVisivel } from '@/modules/apagadas/filtro';
import { devolucaoNoEscopo, retiradaNoEscopo } from '@/modules/empresas/escopo';
import type { Escopo } from '@/modules/empresas/tipos';
import { STATUS_ML_CANCELAMENTO, STATUS_ML_EXTRAVIO } from '@/modules/mercado-livre/status';
import { diasUteisDepois, HORAS_ANALISE_PARADA, JANELA_ALERTA_EVENTO_MS, prazoVencendo } from './alertas-regras';

/**
 * Antes de a resposta ir ao ML. (extra, E34) Na v2 ela só sai no "Guardei": os dois status da análise entram (R9-3).
 */
const ANTES_DA_CONFERENCIA = ['PENDENTE_CHEGADA', 'AGUARDANDO_CONFERENCIA', 'EM_CONFERENCIA', 'AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR'] as const;

/**
 * (extra, E34) Todos os alertas por devolução são da empresa do escopo (contrato §8.5). Os de lote (NF de remessa, NF
 * cancelada com o lote adiante) continuam reunindo as empresas: lotes ficam fora da E34 (pergunta 10).
 */
function daDevolucao(escopo: Escopo): SQL {
  return devolucaoNoEscopo(escopo);
}

/** Prazo do ML em até 24 h (ou vencido), só antes da conferência (decisão 11). */
export async function devolucoesComPrazoVencendo(db: DbOuTx, escopo: Escopo, agora: Date): Promise<string[]> {
  const linhas = await db
    .select({ id: devolucoes.id, prazo: devolucoes.prazoConferenciaCanal })
    .from(devolucoes)
    .where(and(inArray(devolucoes.status, [...ANTES_DA_CONFERENCIA]), isNotNull(devolucoes.prazoConferenciaCanal), daDevolucao(escopo)));
  return linhas.filter((l) => l.prazo && prazoVencendo(l.prazo, agora)).map((l) => l.id);
}

/** Contestações AGUARDANDO_GESTOR ou FALHOU com prazo vencendo (ENVIADA conta como resolvida). */
export async function contestacoesComPrazoVencendo(db: DbOuTx, escopo: Escopo, agora: Date): Promise<{ id: string; devolucaoCodigo: string }[]> {
  const linhas = await db
    .select({ id: contestacoesCanal.id, devolucaoCodigo: devolucoes.codigo, prazo: contestacoesCanal.prazo })
    .from(contestacoesCanal)
    .innerJoin(devolucoes, eq(devolucoes.id, contestacoesCanal.devolucaoId))
    .where(and(inArray(contestacoesCanal.status, ['AGUARDANDO_GESTOR', 'FALHOU']), isNotNull(contestacoesCanal.prazo), daDevolucao(escopo)));
  return linhas.filter((l) => l.prazo && prazoVencendo(l.prazo, agora)).map(({ id, devolucaoCodigo }) => ({ id, devolucaoCodigo }));
}

/** NF rejeitada de devolução (ids das devoluções, da empresa do escopo) e de remessa (códigos dos lotes, de todas). */
export async function notasRejeitadas(db: DbOuTx, escopo: Escopo): Promise<{ devolucaoIds: string[]; lotes: { codigo: string }[] }> {
  const linhas = await db
    .select({ devolucaoId: notasFiscais.devolucaoId, loteCodigo: lotes.codigo })
    .from(notasFiscais)
    .leftJoin(lotes, eq(lotes.id, notasFiscais.loteId))
    // (extra, E29) A NF rejeitada da devolução apagada não vira alerta (a de remessa não tem devolução).
    .leftJoin(devolucoes, eq(devolucoes.id, notasFiscais.devolucaoId))
    .where(and(eq(notasFiscais.situacao, 'REJEITADA'), or(isNull(notasFiscais.devolucaoId), daDevolucao(escopo))));
  const devolucaoIds = [...new Set(linhas.flatMap((l) => (l.devolucaoId ? [l.devolucaoId] : [])))];
  const codigos = [...new Set(linhas.flatMap((l) => (l.loteCodigo ? [l.loteCodigo] : [])))].sort();
  return { devolucaoIds, lotes: codigos.map((codigo) => ({ codigo })) };
}

export async function contarSemFornecedor(db: DbOuTx, escopo: Escopo): Promise<number> {
  const [{ total }] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(itensDevolucao)
    .innerJoin(devolucoes, eq(devolucoes.id, itensDevolucao.devolucaoId))
    .where(and(eq(itensDevolucao.status, 'SEM_FORNECEDOR'), daDevolucao(escopo)));
  return total;
}

/** (extra) PENDENTE_CHEGADA, entregue pelo canal há 2 dias úteis ou mais (decisão 12). */
export async function devolucoesEntreguesSemLeitura(db: DbOuTx, escopo: Escopo, agora: Date): Promise<string[]> {
  const linhas = await db
    .select({ id: devolucoes.id, entregue: devolucoes.entregueSegundoCanalEm })
    .from(devolucoes)
    .where(and(eq(devolucoes.status, 'PENDENTE_CHEGADA'), isNotNull(devolucoes.entregueSegundoCanalEm), daDevolucao(escopo)));
  return linhas.filter((l) => l.entregue && diasUteisDepois(l.entregue, agora) >= 2).map((l) => l.id);
}

/**
 * O filtro do escopo para SQL em que a devolução aparece pelo id numa coluna de texto (o `entidade_id` do histórico),
 * como `devolucaoIdVisivel` da E29: não apagada e da empresa do escopo (no balde, também a sem empresa).
 */
function devolucaoIdNoEscopo(colunaId: SQL | { getSQL(): SQL }, escopo: Escopo): SQL {
  const daEmpresa = escopo.aClassificar
    ? sql`("dv"."empresa_id" = ${escopo.empresaId}::uuid or "dv"."empresa_id" is null)`
    : sql`"dv"."empresa_id" = ${escopo.empresaId}::uuid`;
  return sql`exists (select 1 from "devolucoes" "dv" where "dv"."id"::text = ${colunaId} and "dv"."apagada_em" is null and ${daEmpresa})`;
}

/** Entidades com um evento `acao` nos últimos 7 dias (decisão 10). O índice (acao, em) atende. */
async function entidadesComEventoRecente(
  db: DbOuTx,
  entidade: 'devolucao' | 'lote',
  acao: string,
  agora: Date,
  /** null só para os lotes (reúnem todas as empresas); a devolução sempre passa o escopo. */
  escopo: Escopo | null,
  extra?: SQL,
): Promise<string[]> {
  const desde = new Date(agora.getTime() - JANELA_ALERTA_EVENTO_MS);
  const linhas = await db
    .selectDistinct({ id: eventosHistorico.entidadeId })
    .from(eventosHistorico)
    .where(
      and(
        eq(eventosHistorico.entidade, entidade),
        eq(eventosHistorico.acao, acao),
        gt(eventosHistorico.em, desde),
        extra,
        // (extra, E29) O alerta da devolução apagada some com ela. (E34) E só o da empresa do escopo.
        entidade !== 'devolucao'
          ? undefined
          : escopo
            ? devolucaoIdNoEscopo(eventosHistorico.entidadeId, escopo)
            : devolucaoIdVisivel(eventosHistorico.entidadeId),
      ),
    );
  return linhas.map((l) => l.id);
}

/** Decisão 10: só cancelamento ou extravio no ML; "delivered" depois da leitura física é a vida normal. */
export async function devolucoesComMLEncerradoAposChegada(db: DbOuTx, escopo: Escopo, agora: Date): Promise<string[]> {
  const encerrados = [...STATUS_ML_CANCELAMENTO, ...STATUS_ML_EXTRAVIO];
  const lista = sql.join(
    encerrados.map((s) => sql`${s}`),
    sql`, `,
  );
  return entidadesComEventoRecente(
    db,
    'devolucao',
    'ml_status_apos_chegada',
    agora,
    escopo,
    sql`split_part(${eventosHistorico.dados}->>'statusCanal', '/', 1) in (${lista})`,
  );
}

export async function devolucoesComAlertaLote(db: DbOuTx, escopo: Escopo, agora: Date): Promise<string[]> {
  return entidadesComEventoRecente(db, 'devolucao', 'lote_alerta_nf_cancelada', agora, escopo);
}

/** Os lotes reúnem todas as empresas (fora da E34, pergunta 10): sem escopo. */
export async function lotesComAlertaNfCancelada(db: DbOuTx, agora: Date): Promise<{ codigo: string }[]> {
  const ids = await entidadesComEventoRecente(db, 'lote', 'lote_alerta_nf_cancelada', agora, null);
  if (ids.length === 0) return [];
  return db.select({ codigo: lotes.codigo }).from(lotes).where(inArray(lotes.id, ids)).orderBy(lotes.codigo);
}

/**
 * (extra, E34; contrato R9-3) "Análise parada há N horas": devoluções em Aguardando análise do Gestor enviadas há mais de
 * `HORAS_ANALISE_PARADA` horas, da mais antiga para a mais nova.
 */
export async function devolucoesComAnaliseParada(db: DbOuTx, escopo: Escopo, agora: Date): Promise<string[]> {
  const limite = new Date(agora.getTime() - HORAS_ANALISE_PARADA * 60 * 60 * 1000);
  const linhas = await db
    .select({ id: devolucoes.id })
    .from(devolucoes)
    .where(and(eq(devolucoes.status, 'AGUARDANDO_ANALISE'), lt(devolucoes.enviadaAnaliseEm, limite), daDevolucao(escopo)))
    .orderBy(asc(devolucoes.enviadaAnaliseEm));
  return linhas.map((l) => l.id);
}

/**
 * (extra, E34; R11-b) "Decidida e não guardada no dia": Aguardando guardar com a decisão de um dia anterior ao de hoje no fuso
 * de São Paulo (a mesma regra de `guardaVencida`, aqui em SQL, sem coluna nova).
 */
export async function devolucoesDecididasNaoGuardadas(db: DbOuTx, escopo: Escopo, agora: Date): Promise<string[]> {
  const linhas = await db
    .select({ id: devolucoes.id })
    .from(devolucoes)
    .where(
      and(
        eq(devolucoes.status, 'AGUARDANDO_GUARDAR'),
        sql`(${devolucoes.analisadaEm} at time zone 'America/Sao_Paulo')::date < (${agora.toISOString()}::timestamptz at time zone 'America/Sao_Paulo')::date`,
        daDevolucao(escopo),
      ),
    )
    .orderBy(asc(devolucoes.analisadaEm));
  return linhas.map((l) => l.id);
}

/**
 * (extra, E35) "Análise parada há mais de N horas" das retiradas do fluxo 2: ids das retiradas em AGUARDANDO_ANALISE enviadas
 * há mais de `HORAS_ANALISE_PARADA` horas, da mais antiga para a mais nova, só do escopo (não apagadas).
 */
export async function retiradasComAnaliseParada(db: DbOuTx, escopo: Escopo, agora: Date): Promise<string[]> {
  const limite = new Date(agora.getTime() - HORAS_ANALISE_PARADA * 60 * 60 * 1000);
  const linhas = await db
    .select({ id: retiradasFull.id })
    .from(retiradasFull)
    .where(and(eq(retiradasFull.situacao, 'AGUARDANDO_ANALISE'), lt(retiradasFull.enviadaAnaliseEm, limite), retiradaNoEscopo(escopo)))
    .orderBy(asc(retiradasFull.enviadaAnaliseEm));
  return linhas.map((l) => l.id);
}

/**
 * (extra, E35) "Decidida e não guardada no dia" das retiradas: ids das retiradas em AGUARDANDO_GUARDAR com `analisada_em` de
 * um dia anterior ao de hoje (fuso de São Paulo, a mesma SQL de `devolucoesDecididasNaoGuardadas`), só do escopo.
 */
export async function retiradasDecididasNaoGuardadas(db: DbOuTx, escopo: Escopo, agora: Date): Promise<string[]> {
  const linhas = await db
    .select({ id: retiradasFull.id })
    .from(retiradasFull)
    .where(
      and(
        eq(retiradasFull.situacao, 'AGUARDANDO_GUARDAR'),
        sql`(${retiradasFull.analisadaEm} at time zone 'America/Sao_Paulo')::date < (${agora.toISOString()}::timestamptz at time zone 'America/Sao_Paulo')::date`,
        retiradaNoEscopo(escopo),
      ),
    )
    .orderBy(asc(retiradasFull.analisadaEm));
  return linhas.map((l) => l.id);
}

/**
 * (extra, E35) Os códigos RF-… das retiradas pelos ids, na ordem pedida, para os links do detalhe dos alertas. Os ids já
 * vêm das consultas escopadas acima; o filtro do escopo se repete para nenhum id de fora virar link.
 */
export async function codigosDasRetiradas(db: DbOuTx, escopo: Escopo, ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const linhas = await db
    .select({ id: retiradasFull.id, codigo: retiradasFull.codigo })
    .from(retiradasFull)
    .where(and(inArray(retiradasFull.id, ids), retiradaNoEscopo(escopo)));
  const porId = new Map(linhas.map((l) => [l.id, l.codigo]));
  return ids.flatMap((id) => {
    const codigo = porId.get(id);
    return codigo ? [codigo] : [];
  });
}

/**
 * (extra, E34; contrato §6.4) Registros ainda sem empresa (entre o deploy 1 e a migração NOT NULL): devoluções e retiradas
 * com `empresa_id` nulo, contadas SEM escopo (é a saúde do backfill, só número).
 */
export async function contarRegistrosSemEmpresa(db: DbOuTx): Promise<number> {
  const [d] = await db.select({ total: sql<number>`count(*)::int` }).from(devolucoes).where(isNull(devolucoes.empresaId));
  const [r] = await db.select({ total: sql<number>`count(*)::int` }).from(retiradasFull).where(isNull(retiradasFull.empresaId));
  return (d?.total ?? 0) + (r?.total ?? 0);
}
