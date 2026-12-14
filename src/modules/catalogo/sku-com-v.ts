import { normalizarSku } from './documentos';

/**
 * (extra, 14/12) SKU com "V" no fim: no catálogo do ML o mesmo produto aparece com dois SKUs, o número e o número seguido de
 * "V" (`101308` e `101308V`: mesmo título, mesma voltagem, mesmo código de barras). Para a conferência os dois são um produto
 * só. A regra vale só para SKU feito de dígitos: `FONE-110V` e `FONE-110` continuam diferentes.
 */
const COM_V = /^(\d+)V$/;

/** O SKU normalizado sem o "V" do fim (`101308V` vira `101308`); os outros voltam só normalizados. */
export function skuSemV(sku: string): string {
  const normalizado = normalizarSku(sku);
  return COM_V.exec(normalizado)?.[1] ?? normalizado;
}

/** Dois SKUs do mesmo produto: iguais, ou um é o outro com "V" no fim. SKU vazio nunca é igual a nada. */
export function mesmoProdutoComV(a: string, b: string): boolean {
  const base = skuSemV(a);
  return base !== '' && base === skuSemV(b);
}

/** A mesma regra em SQL do Postgres (a coluna já guarda o SKU normalizado). Mudar uma sem a outra separa a lista da conferência. */
export const PADRAO_SQL_SKU_COM_V = '^([0-9]+)V$';
