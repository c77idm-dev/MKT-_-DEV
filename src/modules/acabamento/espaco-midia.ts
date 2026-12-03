import { and, countDistinct, eq, ne, sql } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { devolucoes, evidencias } from '@/db/schema';
import { devolucaoNoEscopo } from '@/modules/empresas/escopo';
import type { Escopo } from '@/modules/empresas/tipos';
import type { TipoEvidencia } from '@/modules/midia/dominio';

/**
 * (extra, E34; R11-c) Estimativa simples do espaço das fotos e vídeos, para o Gestor decidir a retenção em Configurações ›
 * Conferência e mídias. Soma `tamanho` (o arquivo final; sem ele, o original) das evidências de devolução que ainda estão
 * guardadas, por tipo, e a média por devolução. Por empresa (o escopo); a tela soma as empresas.
 */
export type EspacoMidia = {
  porTipo: { tipo: TipoEvidencia; arquivos: number; bytes: number }[];
  bytes: number;
  devolucoes: number;
  mediaPorDevolucao: number;
};

export async function espacoMidiaDaEmpresa(db: DbOuTx, escopo: Escopo): Promise<EspacoMidia> {
  const onde = and(ne(evidencias.situacaoProcessamento, 'APAGADA'), devolucaoNoEscopo(escopo));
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
  return somarEspaco(porTipo, Number(total));
}

/** Pura: total e média (arredondada) a partir das somas por tipo. */
export function somarEspaco(porTipo: EspacoMidia['porTipo'], devolucoesComMidia: number): EspacoMidia {
  const bytes = porTipo.reduce((s, t) => s + t.bytes, 0);
  return { porTipo, bytes, devolucoes: devolucoesComMidia, mediaPorDevolucao: devolucoesComMidia > 0 ? Math.round(bytes / devolucoesComMidia) : 0 };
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
