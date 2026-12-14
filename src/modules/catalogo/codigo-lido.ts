import { asc, eq, inArray, sql, type AnyColumn, type SQL } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { produtos } from '@/db/schema';
import { normalizarSku } from './documentos';
import { mesmoProdutoComV } from './sku-com-v';

/**
 * (extra) Bipar pelo EAN ou pelo SKU: a etiqueta EAN às vezes vem estragada e não lê, mas o SKU bate. Esta é a única função
 * que resolve o texto lido no campo de bipar de um PRODUTO (conferência da devolução, Retirada do Full e produtos do pacote
 * desconhecido). O "Receber pacote" (rastreio, pedido) é outra coisa e não passa por aqui.
 *
 * Ordem: primeiro como EAN, exatamente como sempre foi (sem espaços, em maiúsculas, sem zeros à esquerda). Só se NÃO achar
 * nada por EAN o texto é procurado como SKU (`trim()`, sem diferença de maiúsculas). O que casa com um EAN vale como EAN,
 * mesmo que também seja o SKU de outro produto.
 */
export type CodigoUsado = 'EAN' | 'SKU';

export type ProdutoCandidato = { id: string; sku: string; ean: string | null; descricao: string };

/**
 * Onde o código é lido. `item`: a unidade esperada de uma devolução (o SKU dela vence a busca no cadastro e é o caso do
 * pedido: "o SKU bate certinho"). `catalogo`: não há produto esperado (retirada e pacote desconhecido).
 */
export type ContextoLeitura = { tipo: 'item'; produtoEsperadoId: string | null; skuEsperado: string } | { tipo: 'catalogo' };

export type ResolucaoCodigo =
  /** `esperado`: é o produto da unidade esperada. `produto` é nulo só quando o item esperado está fora do cadastro. */
  | { tipo: 'achou'; codigoUsado: CodigoUsado; produto: ProdutoCandidato | null; esperado: boolean }
  /** O SKU casa com mais de um produto: a pessoa escolhe; nada é registrado antes. */
  | { tipo: 'varios'; codigoUsado: 'SKU'; candidatos: ProdutoCandidato[] }
  | { tipo: 'nao_achou' }
  /** A escolha mandada pela tela não está entre os candidatos deste código (nunca confiar no id vindo da tela). */
  | { tipo: 'escolha_invalida' };

/**
 * A expressão SQL de `eanLidoDeVerdade` (ver `leitura-codigo.ts`): `ean_lido` só quando a leitura foi um EAN. `eanLido` e `tipo`
 * são as colunas (ou fragmentos `sql` com o alias da consulta).
 */
export function eanLidoDeVerdadeSql(eanLido: AnyColumn | SQL, tipo: AnyColumn | SQL): SQL<string | null> {
  return sql<string | null>`(case when ${tipo} in ('SKU', 'DESCONHECIDO') then null else ${eanLido} end)`;
}

const COLUNAS = { id: produtos.id, sku: produtos.sku, ean: produtos.ean, descricao: produtos.descricao };
const LIMITE_CANDIDATOS = 20;

/** O texto como o leitor manda: sem espaços, em maiúsculas (igual ao `eanLido` de sempre). */
function comoEan(bruto: string): string {
  return bruto.replace(/\s+/g, '').toUpperCase();
}

async function acharPorEan(db: DbOuTx, bruto: string, preferirId: string | null): Promise<ProdutoCandidato | null> {
  const ean = comoEan(bruto);
  if (!/^\d+$/.test(ean)) return null;
  const achados = await db
    .select(COLUNAS)
    .from(produtos)
    .where(sql`ltrim(${produtos.ean}, '0') = ltrim(${ean}, '0')`)
    .orderBy(asc(produtos.sku))
    .limit(5);
  // Se o esperado estiver entre os achados, ele vence; senão, o primeiro em ordem fixa.
  return achados.find((a) => a.id === preferirId) ?? achados[0] ?? null;
}

async function resolverSemEscolha(db: DbOuTx, bruto: string, contexto: ContextoLeitura): Promise<ResolucaoCodigo> {
  const esperadoId = contexto.tipo === 'item' ? contexto.produtoEsperadoId : null;
  const porEan = await acharPorEan(db, bruto, esperadoId);
  if (porEan) {
    // (extra, 14/12) O EAN é do produto com o mesmo SKU, com ou sem "V" no fim (`101308` e `101308V`): é o produto esperado.
    if (contexto.tipo === 'item' && porEan.id !== esperadoId && mesmoProdutoComV(porEan.sku, contexto.skuEsperado)) {
      const [esperado] = esperadoId ? await db.select(COLUNAS).from(produtos).where(eq(produtos.id, esperadoId)) : [];
      return { tipo: 'achou', codigoUsado: 'EAN', produto: esperado ?? porEan, esperado: true };
    }
    return { tipo: 'achou', codigoUsado: 'EAN', produto: porEan, esperado: porEan.id === esperadoId };
  }

  const sku = normalizarSku(bruto);
  if (sku === '') return { tipo: 'nao_achou' };

  // O SKU do item esperado vence a busca no cadastro (e a lista): é o caso do pedido, "o SKU bate certinho".
  // (extra, 14/12) Vale também o mesmo SKU com ou sem "V" no fim (ver `sku-com-v.ts`).
  if (contexto.tipo === 'item' && mesmoProdutoComV(contexto.skuEsperado, sku)) {
    if (!contexto.produtoEsperadoId) return { tipo: 'achou', codigoUsado: 'SKU', produto: null, esperado: true };
    const [esperado] = await db.select(COLUNAS).from(produtos).where(eq(produtos.id, contexto.produtoEsperadoId));
    return { tipo: 'achou', codigoUsado: 'SKU', produto: esperado ?? null, esperado: true };
  }

  // Todo SKU é gravado normalizado (`normalizarSku`: aparado, em maiúsculas) e é único: a busca é por igualdade e usa o índice
  // único. A lista "vários" só aparece com dado inconsistente (SKU gravado fora do padrão, como "abc-1" e "ABC-1"): por isso
  // também procura o texto como foi digitado e em minúsculas. Fica como proteção: nunca escolhemos sozinhos.
  const formas = [...new Set([sku, bruto.trim(), bruto.trim().toLowerCase()])];
  const candidatos = await db
    .select(COLUNAS)
    .from(produtos)
    .where(inArray(produtos.sku, formas))
    .orderBy(asc(produtos.sku))
    .limit(LIMITE_CANDIDATOS);
  if (candidatos.length === 0) return { tipo: 'nao_achou' };
  if (candidatos.length === 1) return { tipo: 'achou', codigoUsado: 'SKU', produto: candidatos[0], esperado: candidatos[0].id === esperadoId };
  return { tipo: 'varios', codigoUsado: 'SKU', candidatos };
}

/**
 * Resolve o texto lido. Com `escolhidoId` (o produto que a pessoa tocou na lista), o servidor refaz a busca e só aceita o
 * id se ele estiver entre os candidatos deste código; senão devolve `escolha_invalida`.
 */
export async function resolverCodigoLido(db: DbOuTx, bruto: string, contexto: ContextoLeitura, escolhidoId?: string): Promise<ResolucaoCodigo> {
  const r = await resolverSemEscolha(db, bruto, contexto);
  if (escolhidoId === undefined) return r;
  const esperadoId = contexto.tipo === 'item' ? contexto.produtoEsperadoId : null;
  if (r.tipo === 'varios') {
    const escolhido = r.candidatos.find((c) => c.id === escolhidoId);
    return escolhido ? { tipo: 'achou', codigoUsado: 'SKU', produto: escolhido, esperado: escolhido.id === esperadoId } : { tipo: 'escolha_invalida' };
  }
  if (r.tipo === 'achou' && r.produto?.id === escolhidoId) return r;
  return { tipo: 'escolha_invalida' };
}
