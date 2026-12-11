import { and, eq, inArray, isNull, ne, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import type { ProdutoDoAnuncioML } from '@/conectores/marketplace/mercadolivre/tipos';
import type { DbOuTx } from '@/db/client';
import { itensDevolucao, produtos } from '@/db/schema';
import { normalizarSku } from '@/modules/catalogo/documentos';
import { registrarEvento } from '@/modules/historico/eventos';

/**
 * Produtos do ML (extra, emenda E22). O catálogo da produção quase não tem produtos: a sincronização cadastra pelo anúncio
 * o SKU que falta (título, GTIN, foto e id do anúncio; sem fornecedor) e, no produto que já existe, preenche só a foto, o
 * EAN e o id do anúncio que estiverem vazios. Descrição, fornecedor, NCM, custo e unidade são das pessoas: nunca mudam.
 */

/** O limite do SKU no cadastro (interpretarLinhaProduto). */
const MAX_SKU = 60;

export type ResultadoProdutosML = {
  criados: string[];
  completados: string[];
  /** (extra, catálogo) SKU novo que ficou de fora porque o anúncio não tem título. */
  semTitulo: string[];
  /** (extra, catálogo) SKU normalizado → id do produto, de todo SKU tratado: criado, completado ou inalterado. */
  produtoPorSku: Map<string, string>;
  /** (extra, catálogo) SKU cujo EAN do anúncio já era de outro produto: ficou sem EAN (o primeiro SKU lido fica com ele). */
  eanRepetido: ConflitoEan[];
};

/** O par do EAN repetido: quem ficou sem o código, quem o tem, o código e os títulos curtos de cada um. */
export type ConflitoEan = { sku: string; skuDono: string; ean: string; titulo: string; tituloDono: string };
const titulo = (t: string | null) => (t ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);

/** Um anúncio por SKU normalizado (o 1º), em ordem de SKU: duas sincronizações ao mesmo tempo travam os produtos na mesma ordem. */
function porSku(lista: readonly ProdutoDoAnuncioML[]): [string, ProdutoDoAnuncioML][] {
  const mapa = new Map<string, ProdutoDoAnuncioML>();
  for (const p of lista) {
    const sku = normalizarSku(p.sku);
    if (sku && sku.length <= MAX_SKU && !mapa.has(sku)) mapa.set(sku, p);
  }
  return [...mapa].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

const vazio = (valor: string | null) => (valor ?? '').trim() === '';

/**
 * O mesmo EAN, sem contar os zeros à esquerda. A expressão do lado da coluna é a do índice `produtos_ean_sem_zeros_idx`
 * (migração 0033): mudar uma sem a outra faz a consulta voltar a ler a tabela inteira.
 */
export function eanSemZerosIgual(ean: string): SQL {
  return sql`ltrim(${produtos.ean}, '0') = ltrim(${ean}, '0')`;
}

/** O produto que já tem o EAN (outro que não `exceto`), ou null se está livre. O leitor da conferência acha o produto pelo EAN. */
async function donoDoEan(tx: DbOuTx, ean: string, exceto?: string) {
  const [outro] = await tx
    .select({ id: produtos.id, sku: produtos.sku, descricao: produtos.descricao })
    .from(produtos)
    .where(and(eanSemZerosIgual(ean), exceto ? ne(produtos.id, exceto) : undefined))
    .orderBy(produtos.sku)
    .limit(1);
  return outro ?? null;
}

/**
 * A trava do EAN (extra, catálogo): duas transações com SKUs diferentes e o mesmo GTIN procuravam o dono ao mesmo tempo, não
 * viam a outra (ainda sem commit) e as duas gravavam o código. `pg_advisory_xact_lock` por EAN sem zeros à esquerda (a mesma
 * normalização da comparação), pedida ANTES da procura e solta no fim da transação. Num lote, todas de uma vez e em ordem
 * estável (ordenadas): duas transações com EANs em comum pedem na mesma ordem e não se travam uma à outra.
 */
async function travarEans(tx: DbOuTx, eans: readonly string[]): Promise<void> {
  const chaves = [...new Set(eans.map((e) => e.replace(/^0+/, '')))].sort();
  for (const chave of chaves) await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`produtos.ean:${chave}`}, 0))`);
}

/** Grava o valor só se a coluna ainda estiver vazia na hora do UPDATE (alguém pode ter salvo o cadastro depois da leitura). */
function seVazio(coluna: AnyPgColumn, valor: string): SQL {
  return sql`case when nullif(btrim(${coluna}), '') is null then ${valor} else ${coluna} end`;
}

/** Chamar na transação da sincronização, antes de criar os itens da devolução (assim eles já nascem ligados ao produto). */
export async function cadastrarProdutosDosAnuncios(
  tx: DbOuTx,
  lista: readonly ProdutoDoAnuncioML[],
  agora: Date,
  origem: { reclamacaoId: string } | { catalogo: string },
): Promise<ResultadoProdutosML> {
  const resultado: ResultadoProdutosML = { criados: [], completados: [], semTitulo: [], produtoPorSku: new Map(), eanRepetido: [] };
  const dadosOrigem = 'catalogo' in origem ? { catalogo: origem.catalogo } : { reclamacaoId: origem.reclamacaoId };
  const anuncios = porSku(lista);
  await travarEans(tx, anuncios.flatMap(([, anuncio]) => (anuncio.ean ? [anuncio.ean] : [])));
  for (const [sku, anuncio] of anuncios) {
    const [atual] = await tx
      .select({ id: produtos.id, ean: produtos.ean, descricao: produtos.descricao, fotoUrl: produtos.fotoUrl, mlItemId: produtos.mlItemId })
      .from(produtos)
      .where(eq(produtos.sku, sku))
      .limit(1);

    if (!atual) {
      // A descrição é obrigatória no cadastro: anúncio sem título não cadastra.
      if (!anuncio.descricao) {
        resultado.semTitulo.push(sku);
        continue;
      }
      const dono = anuncio.ean ? await donoDoEan(tx, anuncio.ean) : null;
      const ean = anuncio.ean && !dono ? anuncio.ean : null;
      if (anuncio.ean && dono) {
        resultado.eanRepetido.push({ sku, skuDono: dono.sku, ean: anuncio.ean, titulo: titulo(anuncio.descricao), tituloDono: titulo(dono.descricao) });
      }
      const [criado] = await tx
        .insert(produtos)
        .values({ sku, descricao: anuncio.descricao, ean, fotoUrl: anuncio.fotoUrl, mlItemId: anuncio.mlItemId })
        .onConflictDoNothing({ target: produtos.sku })
        .returning({ id: produtos.id });
      // Outra sincronização cadastrou o mesmo SKU no meio: fica o dela.
      if (!criado) {
        const [dele] = await tx.select({ id: produtos.id }).from(produtos).where(eq(produtos.sku, sku)).limit(1);
        if (dele) resultado.produtoPorSku.set(sku, dele.id);
        continue;
      }
      resultado.produtoPorSku.set(sku, criado.id);
      await registrarEvento(tx, {
        entidade: 'produto',
        entidadeId: criado.id,
        acao: 'ml_produto_criado',
        usuarioId: null,
        em: agora,
        dados: { sku, mlItemId: anuncio.mlItemId, ...dadosOrigem, ean, fotoUrl: anuncio.fotoUrl },
      });
      resultado.criados.push(sku);
      continue;
    }

    resultado.produtoPorSku.set(sku, atual.id);
    const set: Partial<Record<'fotoUrl' | 'mlItemId' | 'ean', SQL>> = {};
    const campos: string[] = [];
    if (vazio(atual.fotoUrl) && anuncio.fotoUrl) {
      set.fotoUrl = seVazio(produtos.fotoUrl, anuncio.fotoUrl);
      campos.push('foto_url');
    }
    if (vazio(atual.mlItemId)) {
      set.mlItemId = seVazio(produtos.mlItemId, anuncio.mlItemId);
      campos.push('ml_item_id');
    }
    if (vazio(atual.ean) && anuncio.ean) {
      const dono = await donoDoEan(tx, anuncio.ean, atual.id);
      if (!dono) {
        set.ean = seVazio(produtos.ean, anuncio.ean);
        campos.push('ean');
      } else {
        resultado.eanRepetido.push({ sku, skuDono: dono.sku, ean: anuncio.ean, titulo: titulo(atual.descricao), tituloDono: titulo(dono.descricao) });
      }
    }
    if (campos.length === 0) continue;
    await tx
      .update(produtos)
      .set({ ...set, atualizadoEm: agora })
      .where(eq(produtos.id, atual.id));
    await registrarEvento(tx, {
      entidade: 'produto',
      entidadeId: atual.id,
      acao: 'ml_produto_completado',
      usuarioId: null,
      em: agora,
      dados: { sku, mlItemId: anuncio.mlItemId, ...dadosOrigem, campos },
    });
    resultado.completados.push(sku);
  }
  // Como criarProduto e a planilha: liga os itens ainda não lidos de TODAS as devoluções com esses SKUs (dentro do savepoint).
  const skus = anuncios.map(([sku]) => sku);
  if (skus.length > 0) {
    // `ean_lido` nulo = nenhuma leitura de qualquer tipo (EAN, SKU ou desconhecido): não é o "EAN de verdade" (leitura-codigo.ts).
    await tx
      .update(itensDevolucao)
      .set({ produtoEsperadoId: produtos.id })
      .from(produtos)
      .where(and(isNull(itensDevolucao.produtoEsperadoId), isNull(itensDevolucao.eanLido), eq(itensDevolucao.sku, produtos.sku), inArray(produtos.sku, skus)));
  }
  return resultado;
}

/**
 * Liga ao produto do mesmo SKU os itens desta devolução que ainda estão sem produto esperado e não foram lidos na bancada (`ean_lido` nulo = nenhuma leitura, de qualquer tipo; um item lido com o catálogo vazio não vira divergente) (as devoluções sincronizadas
 * antes dos produtos do ML ganham o vínculo na próxima sincronização). Não troca uma ligação que já existe.
 */
export async function ligarItensSemProduto(tx: DbOuTx, devolucaoId: string): Promise<void> {
  await tx
    .update(itensDevolucao)
    .set({ produtoEsperadoId: produtos.id })
    .from(produtos)
    .where(and(eq(itensDevolucao.devolucaoId, devolucaoId), isNull(itensDevolucao.produtoEsperadoId), isNull(itensDevolucao.eanLido), eq(itensDevolucao.sku, produtos.sku)));
}
