import { sql } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { produtos } from '@/db/schema';
import { mensagemLimiteUnidades } from './criar';
import { LIMITE_QUANTIDADE_INFORMADA, LIMITE_UNIDADES_DEVOLUCAO } from './dominio';
import { ErroDevolucao } from './erros';

const TAMANHO_EAN_INFORMADO = 50;

/** O que o Operador informa: o EAN lido (ou digitado) e a quantidade. */
export type ProdutoInformado = { ean: string; quantidade: number };

/** O produto informado já resolvido: do cadastro (`produtoId`, `sku`) ou "sem cadastro" (`produtoId` nulo, `sku` = "EAN …"). */
export type ProdutoInformadoResolvido = ProdutoInformado & { produtoId: string | null; sku: string; semCadastro: boolean };

/** O SKU de uma unidade sem cadastro: o EAN lido, legível na conferência e na tela do Gestor. */
export function skuSemCadastro(ean: string): string {
  return `EAN ${ean}`;
}

/**
 * (extra, E32) Valida a lista informada: EAN sem espaços (em maiúsculas, como o leitor manda) de 1 a 50 caracteres e
 * quantidade inteira de 1 a 99; o mesmo EAN soma (também de 1 a 99 no total); o total cabe no limite de unidades.
 */
export function validarProdutosInformados(bruto: { ean: unknown; quantidade: unknown }[]): ProdutoInformado[] {
  if (bruto.length === 0) throw new ErroDevolucao('Informe pelo menos um produto (EAN e quantidade).');
  const soma = new Map<string, number>();
  for (const item of bruto) {
    const ean = String(item.ean ?? '').replace(/\s+/g, '').toUpperCase();
    if (ean.length === 0 || ean.length > TAMANHO_EAN_INFORMADO) throw new ErroDevolucao('Leia ou digite o código de barras (até 50 caracteres).');
    const texto = String(item.quantidade ?? '').trim();
    const quantidade = /^\d+$/.test(texto) ? Number(texto) : NaN;
    if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > LIMITE_QUANTIDADE_INFORMADA) {
      throw new ErroDevolucao(`Quantidade inválida (${ean}): use um número de 1 a ${LIMITE_QUANTIDADE_INFORMADA}.`);
    }
    soma.set(ean, (soma.get(ean) ?? 0) + quantidade);
  }
  const itens = [...soma].map(([ean, quantidade]) => ({ ean, quantidade }));
  for (const i of itens) {
    if (i.quantidade > LIMITE_QUANTIDADE_INFORMADA) throw new ErroDevolucao(`Quantidade inválida (${i.ean}): use um número de 1 a ${LIMITE_QUANTIDADE_INFORMADA}.`);
  }
  const total = itens.reduce((s, i) => s + i.quantidade, 0);
  if (total > LIMITE_UNIDADES_DEVOLUCAO) throw new ErroDevolucao(mensagemLimiteUnidades(total));
  return itens;
}

/** O cadastro pelo EAN sem zeros à esquerda (como na conferência e na Retirada do Full); o primeiro SKU em ordem vence. */
export async function resolverProdutosInformados(db: DbOuTx, itens: ProdutoInformado[]): Promise<ProdutoInformadoResolvido[]> {
  const resolvidos: ProdutoInformadoResolvido[] = [];
  for (const item of itens) {
    const [produto] = /^\d+$/.test(item.ean)
      ? await db
          .select({ id: produtos.id, sku: produtos.sku })
          .from(produtos)
          .where(sql`ltrim(${produtos.ean}, '0') = ltrim(${item.ean}, '0')`)
          .orderBy(produtos.sku)
          .limit(1)
      : [];
    resolvidos.push({ ...item, produtoId: produto?.id ?? null, sku: produto?.sku ?? skuSemCadastro(item.ean), semCadastro: !produto });
  }
  return resolvidos;
}

/** Os itens do formulário (campos `produtoEan` e `produtoQuantidade` repetidos, na mesma ordem). */
export function produtosDoFormulario(dados: FormData): { ean: string; quantidade: string }[] {
  const eans = dados.getAll('produtoEan').map(String);
  const quantidades = dados.getAll('produtoQuantidade').map(String);
  return eans.map((ean, i) => ({ ean, quantidade: quantidades[i] ?? '' })).filter((p) => p.ean.trim() !== '');
}

/** A descrição do produto do cadastro com este EAN (mesma busca da conferência), ou null: "sem cadastro". */
export async function descricaoDoEan(db: DbOuTx, eanBruto: string): Promise<{ ean: string; sku: string; descricao: string } | null> {
  const ean = eanBruto.replace(/\s+/g, '').toUpperCase();
  if (!/^\d+$/.test(ean) || ean.length > TAMANHO_EAN_INFORMADO) return null;
  const [produto] = await db
    .select({ sku: produtos.sku, descricao: produtos.descricao })
    .from(produtos)
    .where(sql`ltrim(${produtos.ean}, '0') = ltrim(${ean}, '0')`)
    .orderBy(produtos.sku)
    .limit(1);
  return produto ? { ean, sku: produto.sku, descricao: produto.descricao } : null;
}
