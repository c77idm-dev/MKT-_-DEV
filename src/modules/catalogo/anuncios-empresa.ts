import { and, asc, eq, inArray, isNull, lt, not, sql, type AnyColumn } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { eanRepetidoCatalogo, empresas, produtoAnuncio } from '@/db/schema';
import { empresasDoUsuario } from '@/modules/empresas/acesso';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { PADRAO_SQL_SKU_COM_V } from './sku-com-v';

/**
 * (extra, catálogo do ML por empresa) Onde cada produto é anunciado. O produto é um por SKU; cada anúncio lido vira uma
 * ligação com a empresa da conta. Nada aqui apaga: o anúncio que some só ganha `ausente_desde`.
 */

export type ItemLigacao = { produtoId: string; mlItemId: string; variacaoId: string | null; statusMl: 'active' | 'paused' };

/** Grava as ligações do lote (idempotente). Ordem fixa por anúncio e variação: duas importações ao mesmo tempo não se travam. */
export async function gravarLigacoes(tx: DbOuTx, empresaId: string, itens: readonly ItemLigacao[], agora: Date): Promise<number> {
  const unicos = new Map<string, ItemLigacao>();
  for (const i of itens) unicos.set(`${i.mlItemId}|${i.variacaoId ?? ''}`, i);
  const linhas = [...unicos.values()]
    .sort((a, b) => (a.mlItemId + (a.variacaoId ?? '') < b.mlItemId + (b.variacaoId ?? '') ? -1 : 1))
    .map((i) => ({ produtoId: i.produtoId, empresaId, mlItemId: i.mlItemId, variacaoId: i.variacaoId ?? '', statusMl: i.statusMl, lidoEm: agora }));
  if (linhas.length === 0) return 0;
  await tx
    .insert(produtoAnuncio)
    .values(linhas)
    .onConflictDoUpdate({
      target: [produtoAnuncio.empresaId, produtoAnuncio.mlItemId, produtoAnuncio.variacaoId],
      set: { produtoId: sql`excluded.produto_id`, statusMl: sql`excluded.status_ml`, lidoEm: sql`excluded.lido_em`, ausenteDesde: null },
    });
  return linhas.length;
}

/**
 * As ligações da empresa não vistas na leitura que começou em `leituraIniciadaEm` ganham `ausente_desde`. Quem chama só o faz
 * depois de uma leitura COMPLETA (spec §12.4).
 */
export async function marcarAusentes(db: DbOuTx, empresaId: string, leituraIniciadaEm: Date, agora: Date): Promise<number> {
  const marcadas = await db
    .update(produtoAnuncio)
    .set({ ausenteDesde: agora })
    .where(and(eq(produtoAnuncio.empresaId, empresaId), lt(produtoAnuncio.lidoEm, leituraIniciadaEm), isNull(produtoAnuncio.ausenteDesde)))
    .returning({ id: produtoAnuncio.id });
  return marcadas.length;
}

export type EmpresaDoProduto = { empresaId: string; nome: string; pausado: boolean };

const veTodas = (u: UsuarioSessao) => u.perfil === 'GESTOR' || u.perfil === 'FISCAL';

/** Ids das empresas que o usuário pode ver aqui: Gestor e Fiscal, todas (inclusive o balde do modo api); Operador, as vinculadas. */
async function empresasVisiveis(db: DbOuTx, usuario: UsuarioSessao): Promise<string[] | null> {
  return veTodas(usuario) ? null : (await empresasDoUsuario(db, usuario)).map((e) => e.id);
}

/** As empresas onde cada produto está anunciado (sem os anúncios ausentes), só as do usuário, ordenadas pelo nome. */
export async function empresasDoProduto(db: DbOuTx, usuario: UsuarioSessao, produtoIds: string[]): Promise<Map<string, EmpresaDoProduto[]>> {
  const mapa = new Map<string, EmpresaDoProduto[]>();
  if (produtoIds.length === 0) return mapa;
  const visiveis = await empresasVisiveis(db, usuario);
  if (visiveis && visiveis.length === 0) return mapa;
  const linhas = await db
    .select({
      produtoId: produtoAnuncio.produtoId,
      empresaId: produtoAnuncio.empresaId,
      nome: empresas.nome,
      ativos: sql<number>`count(*) filter (where ${produtoAnuncio.statusMl} = 'active')`.mapWith(Number),
    })
    .from(produtoAnuncio)
    .innerJoin(empresas, eq(empresas.id, produtoAnuncio.empresaId))
    .where(and(inArray(produtoAnuncio.produtoId, produtoIds), isNull(produtoAnuncio.ausenteDesde), visiveis ? inArray(produtoAnuncio.empresaId, visiveis) : undefined))
    .groupBy(produtoAnuncio.produtoId, produtoAnuncio.empresaId, empresas.nome)
    .orderBy(asc(empresas.nome));
  for (const l of linhas) {
    const lista = mapa.get(l.produtoId) ?? [];
    lista.push({ empresaId: l.empresaId, nome: l.nome, pausado: l.ativos === 0 });
    mapa.set(l.produtoId, lista);
  }
  return mapa;
}

/** As empresas do filtro: as que têm anúncio ligado (sem ausentes) e que o usuário vê, ordenadas pelo nome. */
export async function empresasComAnuncio(db: DbOuTx, usuario: UsuarioSessao): Promise<{ id: string; nome: string }[]> {
  const visiveis = await empresasVisiveis(db, usuario);
  if (visiveis && visiveis.length === 0) return [];
  return db
    .selectDistinct({ id: empresas.id, nome: empresas.nome })
    .from(produtoAnuncio)
    .innerJoin(empresas, eq(empresas.id, produtoAnuncio.empresaId))
    .where(and(isNull(produtoAnuncio.ausenteDesde), visiveis ? inArray(produtoAnuncio.empresaId, visiveis) : undefined))
    .orderBy(asc(empresas.nome));
}

/**
 * Se o usuário pode filtrar por esta empresa: ela tem de estar entre as do filtro, a lista de `empresasComAnuncio` que a
 * página já carregou (não busca de novo). Outra empresa, ou nenhuma, volta a "Todas" (null).
 */
export function empresaDoFiltro(doFiltro: readonly { id: string }[], empresaId: string | undefined): string | null {
  if (!empresaId) return null;
  return doFiltro.find((e) => e.id === empresaId)?.id ?? null;
}

export type ConflitoEanGravar = { sku: string; skuDono: string; ean: string; titulo: string; tituloDono: string };

/** Registra os pares de EAN repetido (um por empresa, SKU, SKU dono e EAN): reimportar só renova `visto_em`. */
export async function gravarEanRepetido(tx: DbOuTx, empresaId: string, pares: readonly ConflitoEanGravar[], agora: Date): Promise<void> {
  const unicos = new Map<string, ConflitoEanGravar>();
  for (const p of pares) unicos.set(`${p.sku}|${p.skuDono}|${p.ean}`, p);
  if (unicos.size === 0) return;
  await tx
    .insert(eanRepetidoCatalogo)
    .values([...unicos.values()].map((p) => ({ empresaId, ...p, vistoEm: agora })))
    .onConflictDoUpdate({
      target: [eanRepetidoCatalogo.empresaId, eanRepetidoCatalogo.sku, eanRepetidoCatalogo.skuDono, eanRepetidoCatalogo.ean],
      set: { titulo: sql`excluded.titulo`, tituloDono: sql`excluded.titulo_dono`, vistoEm: sql`excluded.visto_em` },
    });
}

export type LinhaEanRepetido = { empresaId: string; empresa: string; sku: string; titulo: string; skuDono: string; tituloDono: string; ean: string };

/**
 * Para a página de importação: os pares com teto (`limite`) e o total, só das empresas do usuário. (extra, 14/12) Os pares do
 * mesmo SKU com e sem "V" no fim ficam fora de `total` e de `linhas`; `mesmoProdutoComV` diz quantos são.
 */
export async function listarEanRepetido(
  db: DbOuTx,
  usuario: UsuarioSessao,
  o: { limite: number; empresaId?: string },
): Promise<{ total: number; mesmoProdutoComV: number; linhas: LinhaEanRepetido[] }> {
  const visiveis = await empresasVisiveis(db, usuario);
  if (visiveis && visiveis.length === 0) return { total: 0, mesmoProdutoComV: 0, linhas: [] };
  const doUsuario = and(visiveis ? inArray(eanRepetidoCatalogo.empresaId, visiveis) : undefined, o.empresaId ? eq(eanRepetidoCatalogo.empresaId, o.empresaId) : undefined);
  // (extra, 14/12) O par do mesmo SKU com e sem "V" no fim é um produto só (`sku-com-v.ts`): sai da lista e é contado à parte.
  const semV = (coluna: AnyColumn) => sql`regexp_replace(${coluna}, ${PADRAO_SQL_SKU_COM_V}, '\\1')`;
  const comV = sql`${semV(eanRepetidoCatalogo.sku)} = ${semV(eanRepetidoCatalogo.skuDono)}`;
  const onde = and(doUsuario, not(comV));
  const [{ total, mesmoProdutoComV }] = await db
    .select({ total: sql<number>`count(*) filter (where not ${comV})`.mapWith(Number), mesmoProdutoComV: sql<number>`count(*) filter (where ${comV})`.mapWith(Number) })
    .from(eanRepetidoCatalogo)
    .where(doUsuario);
  const linhas = await db
    .select({
      empresaId: eanRepetidoCatalogo.empresaId,
      empresa: empresas.nome,
      sku: eanRepetidoCatalogo.sku,
      titulo: eanRepetidoCatalogo.titulo,
      skuDono: eanRepetidoCatalogo.skuDono,
      tituloDono: eanRepetidoCatalogo.tituloDono,
      ean: eanRepetidoCatalogo.ean,
    })
    .from(eanRepetidoCatalogo)
    .innerJoin(empresas, eq(empresas.id, eanRepetidoCatalogo.empresaId))
    .where(onde)
    .orderBy(asc(eanRepetidoCatalogo.ean), asc(eanRepetidoCatalogo.sku), asc(empresas.nome))
    .limit(o.limite);
  return { total, mesmoProdutoComV, linhas };
}
