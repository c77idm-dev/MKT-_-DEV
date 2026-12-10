import { sql } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { produtos } from '@/db/schema';
import { resolverCodigoLido, type CodigoUsado, type ProdutoCandidato } from '@/modules/catalogo/codigo-lido';
import { MENSAGEM_CODIGO_DESCONHECIDO, pareceEan } from '@/modules/catalogo/leitura-codigo';
import { mensagemLimiteUnidades } from './criar';
import { LIMITE_QUANTIDADE_INFORMADA, LIMITE_UNIDADES_DEVOLUCAO } from './dominio';
import { ErroDevolucao } from './erros';

const TAMANHO_EAN_INFORMADO = 50;

/**
 * O que o Operador informa: o código lido (ou digitado) e a quantidade. (extra) O código é o EAN ou o SKU (o campo aceita os
 * dois); `produtoEscolhidoId` só vem quando o SKU casou com mais de um produto e a pessoa tocou num deles na lista.
 */
export type ProdutoInformado = { ean: string; quantidade: number; produtoEscolhidoId?: string };

/** O produto informado já resolvido: do cadastro (`produtoId`, `sku`) ou "sem cadastro" (`produtoId` nulo, `sku` = "EAN …"). */
export type ProdutoInformadoResolvido = ProdutoInformado & { produtoId: string | null; sku: string; semCadastro: boolean; codigoUsado: CodigoUsado };

/** O SKU de uma unidade sem cadastro: o EAN lido, legível na conferência e na tela do Gestor. */
export function skuSemCadastro(ean: string): string {
  return `EAN ${ean}`;
}

/**
 * (extra, E32) Valida a lista informada: EAN sem espaços (em maiúsculas, como o leitor manda) de 1 a 50 caracteres e
 * quantidade inteira de 1 a 99; o mesmo EAN soma (também de 1 a 99 no total); o total cabe no limite de unidades.
 */
export function validarProdutosInformados(bruto: { ean: unknown; quantidade: unknown; produtoEscolhidoId?: unknown }[]): ProdutoInformado[] {
  if (bruto.length === 0) throw new ErroDevolucao('Informe pelo menos um produto (EAN e quantidade).');
  // (extra) A chave inclui o produto escolhido: o mesmo SKU com escolhas diferentes são produtos diferentes.
  const soma = new Map<string, { ean: string; escolhido: string; quantidade: number }>();
  for (const item of bruto) {
    const ean = String(item.ean ?? '').replace(/\s+/g, '').toUpperCase();
    if (ean.length === 0 || ean.length > TAMANHO_EAN_INFORMADO) throw new ErroDevolucao('Leia ou digite o código de barras (até 50 caracteres).');
    const texto = String(item.quantidade ?? '').trim();
    const quantidade = /^\d+$/.test(texto) ? Number(texto) : NaN;
    if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > LIMITE_QUANTIDADE_INFORMADA) {
      throw new ErroDevolucao(`Quantidade inválida (${ean}): use um número de 1 a ${LIMITE_QUANTIDADE_INFORMADA}.`);
    }
    const escolhido = typeof item.produtoEscolhidoId === 'string' ? item.produtoEscolhidoId.trim() : '';
    const chave = `${ean}|${escolhido}`;
    soma.set(chave, { ean, escolhido, quantidade: (soma.get(chave)?.quantidade ?? 0) + quantidade });
  }
  const itens: ProdutoInformado[] = [...soma.values()].map((l) => ({ ean: l.ean, quantidade: l.quantidade, ...(l.escolhido ? { produtoEscolhidoId: l.escolhido } : {}) }));
  for (const i of itens) {
    if (i.quantidade > LIMITE_QUANTIDADE_INFORMADA) throw new ErroDevolucao(`Quantidade inválida (${i.ean}): use um número de 1 a ${LIMITE_QUANTIDADE_INFORMADA}.`);
  }
  const total = itens.reduce((s, i) => s + i.quantidade, 0);
  if (total > LIMITE_UNIDADES_DEVOLUCAO) throw new ErroDevolucao(mensagemLimiteUnidades(total));
  return itens;
}

/**
 * O cadastro pelo EAN sem zeros à esquerda (como na conferência e na Retirada do Full); o primeiro SKU em ordem vence.
 * (extra) Sem achar por EAN, o código é procurado como SKU no cadastro. O SKU que casa com mais de um produto exige a escolha
 * da pessoa (`produtoEscolhidoId`), que é conferida de novo aqui entre os candidatos: nunca escolhemos sozinhos.
 */
export async function resolverProdutosInformados(db: DbOuTx, itens: ProdutoInformado[]): Promise<ProdutoInformadoResolvido[]> {
  const resolvidos: ProdutoInformadoResolvido[] = [];
  for (const item of itens) {
    const r = await resolverCodigoLido(db, item.ean, { tipo: 'catalogo' }, item.produtoEscolhidoId);
    if (r.tipo === 'escolha_invalida') throw new ErroDevolucao('Escolha um dos produtos da lista.');
    if (r.tipo === 'varios') throw new ErroDevolucao(`O SKU ${item.ean} serve para mais de um produto: escolha qual na lista.`);
    // (extra) Só é EAN o texto que é só dígitos: o que não é nem EAN nem SKU de ninguém (um SKU digitado errado) não entra.
    if (r.tipo === 'nao_achou' && !pareceEan(item.ean)) throw new ErroDevolucao(MENSAGEM_CODIGO_DESCONHECIDO);
    const produto = r.tipo === 'achou' ? r.produto : null;
    resolvidos.push({
      ...item,
      produtoId: produto?.id ?? null,
      sku: produto?.sku ?? skuSemCadastro(item.ean),
      semCadastro: !produto,
      codigoUsado: r.tipo === 'achou' ? r.codigoUsado : 'EAN',
    });
  }
  return resolvidos;
}

/**
 * Os itens do formulário (campos `produtoEan`, `produtoQuantidade` e, (extra) `produtoEscolhido`, repetidos na mesma ordem).
 * `produtoEscolhido` vai vazio quando a pessoa não precisou escolher.
 */
export function produtosDoFormulario(dados: FormData): { ean: string; quantidade: string; produtoEscolhidoId: string }[] {
  const eans = dados.getAll('produtoEan').map(String);
  const quantidades = dados.getAll('produtoQuantidade').map(String);
  const escolhidos = dados.getAll('produtoEscolhido').map(String);
  return eans.map((ean, i) => ({ ean, quantidade: quantidades[i] ?? '', produtoEscolhidoId: escolhidos[i] ?? '' })).filter((p) => p.ean.trim() !== '');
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

/** (extra) O que a lista "Quais produtos vieram?" mostra para o código lido: o produto (EAN ou SKU), a lista para escolher ou nada. */
export type DescricaoDoCodigo =
  | { tipo: 'achou'; codigoUsado: CodigoUsado; ean: string; sku: string; descricao: string }
  | { tipo: 'varios'; candidatos: ProdutoCandidato[] }
  | { tipo: 'nao_achou' }
  /** (extra) Não é só dígitos e não é EAN nem SKU de ninguém: a tela avisa e a linha não entra. */
  | { tipo: 'desconhecido' }
  | { tipo: 'escolha_invalida' };

export async function descricaoDoCodigo(db: DbOuTx, bruto: string, escolhidoId?: string): Promise<DescricaoDoCodigo> {
  const ean = bruto.replace(/\s+/g, '').toUpperCase();
  if (ean.length === 0 || ean.length > TAMANHO_EAN_INFORMADO) return { tipo: 'nao_achou' };
  const r = await resolverCodigoLido(db, ean, { tipo: 'catalogo' }, escolhidoId);
  if (r.tipo === 'varios') return { tipo: 'varios', candidatos: r.candidatos };
  if (r.tipo === 'achou' && r.produto) return { tipo: 'achou', codigoUsado: r.codigoUsado, ean, sku: r.produto.sku, descricao: r.produto.descricao };
  if (r.tipo === 'escolha_invalida') return { tipo: 'escolha_invalida' };
  return pareceEan(ean) ? { tipo: 'nao_achou' } : { tipo: 'desconhecido' };
}
