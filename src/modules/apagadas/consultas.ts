import { and, count, desc, eq, isNotNull, isNull, or, type SQL } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { devolucoes, retiradasFull, usuarios } from '@/db/schema';
import { ROTULO_STATUS } from '@/modules/devolucoes/dominio';
import type { Escopo } from '@/modules/empresas/tipos';
import { ROTULO_SITUACAO_RETIRADA } from '@/modules/retiradas/dominio';
import { diasParaSumir } from './dominio';

/**
 * (extra, E34) A empresa do escopo SEM o filtro das apagadas (`devolucaoNoEscopo` já esconde a apagada, e esta lista é
 * justamente a delas). No balde "A classificar", também a sem empresa (a mesma regra de `devolucaoNoEscopo`, M4).
 * Candidatas a ir para `empresas/escopo.ts` (pedido ao integrador).
 */
export function devolucaoNoEscopoInclusiveApagada(e: Escopo): SQL {
  return (e.aClassificar ? or(eq(devolucoes.empresaId, e.empresaId), isNull(devolucoes.empresaId)) : eq(devolucoes.empresaId, e.empresaId)) as SQL;
}

export function retiradaNoEscopoInclusiveApagada(e: Escopo): SQL {
  return (e.aClassificar ? or(eq(retiradasFull.empresaId, e.empresaId), isNull(retiradasFull.empresaId)) : eq(retiradasFull.empresaId, e.empresaId)) as SQL;
}

/** Até onde a lista vai (cada tipo). Em 90 dias, o normal é bem menos. */
export const LIMITE_APAGADAS = 300;

export type ItemApagado = {
  tipo: 'devolucao' | 'retirada';
  id: string;
  codigo: string;
  /** O status (devolução) ou a situação (retirada) em que ela estava, e para onde volta ao restaurar. */
  situacao: string;
  apagadaEm: Date;
  apagadaPorNome: string | null;
  diasParaSumir: number;
};

/** (revisão da E29) Quantas há de cada tipo na lista (as apagadas e não expurgadas), para o aviso do limite. */
export async function contarApagadas(db: DbOuTx, escopo: Escopo): Promise<{ devolucoes: number; retiradas: number }> {
  const [d] = await db
    .select({ total: count() })
    .from(devolucoes)
    .where(and(isNotNull(devolucoes.apagadaEm), isNull(devolucoes.expurgadaEm), devolucaoNoEscopoInclusiveApagada(escopo)));
  const [r] = await db
    .select({ total: count() })
    .from(retiradasFull)
    .where(and(isNotNull(retiradasFull.apagadaEm), retiradaNoEscopoInclusiveApagada(escopo)));
  return { devolucoes: Number(d?.total ?? 0), retiradas: Number(r?.total ?? 0) };
}

/**
 * Lista "Apagadas" (extra, emenda E29), só do Gestor: as devoluções e as retiradas apagadas e ainda não expurgadas pela
 * tarefa dos 90 dias, a mais recente primeiro. (extra, E34) Só da empresa do escopo.
 */
export async function listarApagadas(db: DbOuTx, escopo: Escopo, agora: Date = new Date()): Promise<ItemApagado[]> {
  const devs = await db
    .select({ id: devolucoes.id, codigo: devolucoes.codigo, status: devolucoes.status, apagadaEm: devolucoes.apagadaEm, apagadaPorNome: usuarios.nome })
    .from(devolucoes)
    .leftJoin(usuarios, eq(usuarios.id, devolucoes.apagadaPor))
    .where(and(isNotNull(devolucoes.apagadaEm), isNull(devolucoes.expurgadaEm), devolucaoNoEscopoInclusiveApagada(escopo)))
    .orderBy(desc(devolucoes.apagadaEm))
    .limit(LIMITE_APAGADAS);
  const rets = await db
    .select({
      id: retiradasFull.id,
      codigo: retiradasFull.codigo,
      situacao: retiradasFull.situacao,
      apagadaEm: retiradasFull.apagadaEm,
      apagadaPorNome: usuarios.nome,
    })
    .from(retiradasFull)
    .leftJoin(usuarios, eq(usuarios.id, retiradasFull.apagadaPor))
    .where(and(isNotNull(retiradasFull.apagadaEm), retiradaNoEscopoInclusiveApagada(escopo)))
    .orderBy(desc(retiradasFull.apagadaEm))
    .limit(LIMITE_APAGADAS);

  const itens: ItemApagado[] = [
    ...devs.map((d) => ({ tipo: 'devolucao' as const, id: d.id, codigo: d.codigo, situacao: ROTULO_STATUS[d.status], apagadaEm: d.apagadaEm!, apagadaPorNome: d.apagadaPorNome })),
    ...rets.map((r) => ({
      tipo: 'retirada' as const,
      id: r.id,
      codigo: r.codigo,
      situacao: ROTULO_SITUACAO_RETIRADA[r.situacao],
      apagadaEm: r.apagadaEm!,
      apagadaPorNome: r.apagadaPorNome,
    })),
  ].map((i) => ({ ...i, diasParaSumir: diasParaSumir(i.apagadaEm, agora) }));
  return itens.sort((a, b) => b.apagadaEm.getTime() - a.apagadaEm.getTime());
}
