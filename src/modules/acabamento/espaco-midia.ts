import { and, countDistinct, eq, ne, sql } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { devolucoes, evidencias, retiradasFull } from '@/db/schema';
import { devolucaoNoEscopo, retiradaNoEscopo } from '@/modules/empresas/escopo';
import type { Escopo } from '@/modules/empresas/tipos';
import type { TipoEvidencia } from '@/modules/midia/dominio';

/**
 * (extra, E34; R11-c) Estimativa simples do espaço das fotos e vídeos, para o Gestor decidir a retenção em Configurações ›
 * Conferência e mídias. Soma `tamanho` (o arquivo final; sem ele, o original) das evidências de devolução que ainda estão
 * guardadas, por tipo, e a média por devolução. Por empresa (o escopo); a tela soma as empresas.
 * (extra, E35; D20) As fotos das Retiradas do Full também contam (12 por item): entram em `porTipo` e em `bytes`, com a
 * quantidade de retiradas e os bytes delas à parte; a média continua só das devoluções.
 */
export type EspacoMidia = {
  porTipo: { tipo: TipoEvidencia; arquivos: number; bytes: number }[];
  /** Devoluções e retiradas. */
  bytes: number;
  devolucoes: number;
  mediaPorDevolucao: number;
  /** (extra, E35) Retiradas com mídia guardada e os bytes delas (já somados em `bytes`). */
  retiradas: number;
  bytesRetiradas: number;
};

type PorTipo = EspacoMidia['porTipo'];

export async function espacoMidiaDaEmpresa(db: DbOuTx, escopo: Escopo): Promise<EspacoMidia> {
  const onde = and(ne(evidencias.situacaoProcessamento, 'APAGADA'), devolucaoNoEscopo(escopo));
  const ondeRetirada = and(ne(evidencias.situacaoProcessamento, 'APAGADA'), retiradaNoEscopo(escopo));
  const porTipoRetiradas: PorTipo = await db
    .select({
      tipo: evidencias.tipo,
      arquivos: sql<number>`count(*)::int`,
      bytes: sql<number>`coalesce(sum(coalesce(${evidencias.tamanho}, ${evidencias.tamanhoOriginal})), 0)::bigint`.mapWith(Number),
    })
    .from(evidencias)
    .innerJoin(retiradasFull, eq(retiradasFull.id, evidencias.retiradaId))
    .where(ondeRetirada)
    .groupBy(evidencias.tipo)
    .orderBy(evidencias.tipo);
  const [{ totalRetiradas }] = await db
    .select({ totalRetiradas: countDistinct(evidencias.retiradaId) })
    .from(evidencias)
    .innerJoin(retiradasFull, eq(retiradasFull.id, evidencias.retiradaId))
    .where(ondeRetirada);
  const porTipo = await db
    .select({
      tipo: evidencias.tipo,
      arquivos: sql<number>`count(*)::int`,
      bytes: sql<number>`coalesce(sum(coalesce(${evidencias.tamanho}, ${evidencias.tamanhoOriginal})), 0)::bigint`.mapWith(Number),
    })
    .from(evidencias)
    .innerJoin(devolucoes, eq(devolucoes.id, evidencias.devolucaoId))
    .where(onde)
    .groupBy(evidencias.tipo)
    .orderBy(evidencias.tipo);
  const [{ total }] = await db
    .select({ total: countDistinct(evidencias.devolucaoId) })
    .from(evidencias)
    .innerJoin(devolucoes, eq(devolucoes.id, evidencias.devolucaoId))
    .where(onde);
  return somarEspaco(porTipo, Number(total), { porTipo: porTipoRetiradas, quantidade: Number(totalRetiradas) });
}

/**
 * Pura: total e média (arredondada) a partir das somas por tipo. (extra, E35) As retiradas somam no total e em `porTipo`
 * (mesmo tipo, uma linha só), mas não na média por devolução.
 */
export function somarEspaco(porTipo: PorTipo, devolucoesComMidia: number, retiradas: { porTipo: PorTipo; quantidade: number } = { porTipo: [], quantidade: 0 }): EspacoMidia {
  const somar = (lista: PorTipo) => lista.reduce((s, t) => s + t.bytes, 0);
  const bytesDevolucoes = somar(porTipo);
  const bytesRetiradas = somar(retiradas.porTipo);
  const juntos = new Map<TipoEvidencia, PorTipo[number]>();
  for (const t of [...porTipo, ...retiradas.porTipo]) {
    const atual = juntos.get(t.tipo);
    juntos.set(t.tipo, atual ? { tipo: t.tipo, arquivos: atual.arquivos + t.arquivos, bytes: atual.bytes + t.bytes } : { ...t });
  }
  return {
    porTipo: [...juntos.values()].sort((a, b) => a.tipo.localeCompare(b.tipo)),
    bytes: bytesDevolucoes + bytesRetiradas,
    devolucoes: devolucoesComMidia,
    mediaPorDevolucao: devolucoesComMidia > 0 ? Math.round(bytesDevolucoes / devolucoesComMidia) : 0,
    retiradas: retiradas.quantidade,
    bytesRetiradas,
  };
}

/** Pura: "1,5 GB", "320 MB", "12 KB" (base 1024, uma casa decimal, pt-BR). */
export function formatarBytes(bytes: number): string {
  const unidades = ['bytes', 'KB', 'MB', 'GB', 'TB'];
  let valor = bytes;
  let i = 0;
  while (valor >= 1024 && i < unidades.length - 1) {
    valor /= 1024;
    i += 1;
  }
  const texto = i === 0 ? String(Math.round(valor)) : valor.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
  return `${texto} ${unidades[i]}`;
}
