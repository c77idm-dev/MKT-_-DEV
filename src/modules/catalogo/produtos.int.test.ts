import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { produtoAnuncio, produtos } from '@/db/schema';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { buscarDevolucoes } from '@/modules/devolucoes/busca';
import { obterDetalhe } from '@/modules/devolucoes/detalhe';
import { criarDevolucaoTeste, criarEmpresaTeste, criarFornecedorTeste, criarProdutoTeste, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { gravarLigacoes } from './anuncios-empresa';
import { ErroCadastro } from './erros';
import {
  idsDosProdutos,
  interpretarLinhaProduto,
  listarProdutos,
  obterProduto,
  salvarProduto,
  upsertProdutos,
  type DadosProduto,
} from './produtos';

import { escopoPadraoTeste } from '../../../tests/apoio-e34e/escopo';
const { db, sql } = criarDbTeste();
beforeEach(async () => {
  await limparTabelas(sql);
});
afterAll(async () => {
  await sql.end();
});

const FONE: DadosProduto = {
  sku: 'FONE-01',
  ean: '7891000000014',
  descricao: 'Fone Bluetooth',
  cnpjFornecedor: null,
  ncm: '85183000',
  custo: '89.90',
  unidade: 'UN',
};

describe('interpretarLinhaProduto', () => {
  it('normaliza SKU, EAN, CNPJ do fornecedor, NCM, custo e unidade', () => {
    const { dados, erros } = interpretarLinhaProduto({
      sku: ' fone-01 ',
      ean: '7891000000014',
      descricao: 'Fone Bluetooth',
      cnpj_fornecedor: '11.222.333/0001-81',
      ncm: '8518.30.00',
      custo: '89,90',
      unidade: 'un',
    });
    expect(erros).toEqual([]);
    expect(dados).toEqual({ sku: 'FONE-01', ean: '7891000000014', descricao: 'Fone Bluetooth', cnpjFornecedor: '11222333000181', ncm: '85183000', custo: '89.90', unidade: 'UN' });
  });

  it('recusa custo acima do limite da coluna numeric(12,2)', () => {
    const base = { sku: 'A', descricao: 'Item' };
    expect(interpretarLinhaProduto({ ...base, custo: '9999999999,99' }).erros).toEqual([]);
    expect(interpretarLinhaProduto({ ...base, custo: '10000000000' }).erros).toEqual(['Custo acima do máximo permitido (9.999.999.999,99)']);
  });

  it('junta os erros da linha', () => {
    const { dados, erros } = interpretarLinhaProduto({ sku: '', descricao: '', ean: '7891000000099', cnpj_fornecedor: '1', ncm: '12', custo: 'abc' });
    expect(dados).toBeNull();
    expect(erros).toEqual([
      'Informe o SKU',
      'Informe a descrição',
      'EAN inválido: 7891000000099',
      'CNPJ do fornecedor inválido: 1',
      'NCM inválido (precisa ter 8 dígitos): 12',
      'Custo inválido: abc',
    ]);
  });
});

describe('produtos no banco', () => {
  it('liga o produto ao fornecedor pelo CNPJ e recusa fornecedor não cadastrado', async () => {
    await criarFornecedorTeste(db, { cnpj: '11222333000181', razaoSocial: 'Alfa Ltda' });
    const id = await salvarProduto(db, { ...FONE, cnpjFornecedor: '11222333000181' });
    expect(await obterProduto(db, id)).toMatchObject({ sku: 'FONE-01', cnpjFornecedor: '11222333000181', custo: '89.90' });
    await expect(salvarProduto(db, { ...FONE, sku: 'X-1', cnpjFornecedor: '12345678000195' })).rejects.toThrow(
      new ErroCadastro('Fornecedor não cadastrado (CNPJ 12.345.678/0001-95)'),
    );
  });

  it('recusa SKU repetido', async () => {
    await salvarProduto(db, FONE);
    await expect(salvarProduto(db, { ...FONE, descricao: 'Outro' })).rejects.toThrow(new ErroCadastro('Já existe um produto com o SKU FONE-01'));
  });

  it('upsert pelo SKU conta novos e atualizados e mantém o que veio vazio', async () => {
    await salvarProduto(db, FONE);
    const resultado = await upsertProdutos(db, [
      { ...FONE, descricao: 'Fone Bluetooth Preto', ean: null, custo: null },
      { ...FONE, sku: 'CABO-02', ean: '7891000000021', descricao: 'Cabo USB-C', ncm: null, custo: '12.50' },
    ]);
    expect(resultado).toEqual({ criados: 1, atualizados: 1 });
    const { linhas } = await listarProdutos(db, { busca: 'fone' });
    expect(linhas).toEqual([expect.objectContaining({ sku: 'FONE-01', descricao: 'Fone Bluetooth Preto', ean: '7891000000014', custo: '89.90' })]);
  });

  it('busca por SKU, EAN ou descrição e acha os ids pelo SKU', async () => {
    const id = await salvarProduto(db, FONE);
    await salvarProduto(db, { ...FONE, sku: 'CABO-02', ean: '7891000000021', descricao: 'Cabo USB-C' });
    expect((await listarProdutos(db, { busca: '7891000000021' })).linhas.map((p) => p.sku)).toEqual(['CABO-02']);
    expect((await listarProdutos(db)).linhas.map((p) => p.sku)).toEqual(['CABO-02', 'FONE-01']);
    expect(await idsDosProdutos(db, ['FONE-01', 'NAO-EXISTE'])).toEqual(new Map([['FONE-01', id]]));
    expect(await idsDosProdutos(db, [])).toEqual(new Map());
  });

  it('(extra) produtos do ML: a lista e o detalhe trazem a foto e o anúncio; salvar e importar não apagam os dois', async () => {
    const foto = 'https://http2.mlstatic.com/D_611111-MLB70000000001_072026-O.jpg';
    const id = await salvarProduto(db, FONE);
    await db.update(produtos).set({ fotoUrl: foto, mlItemId: 'MLB3456789012' }).where(eq(produtos.id, id));
    expect((await listarProdutos(db)).linhas[0]).toMatchObject({ sku: 'FONE-01', fotoUrl: foto });
    expect(await obterProduto(db, id)).toMatchObject({ fotoUrl: foto, mlItemId: 'MLB3456789012' });
    await salvarProduto(db, { ...FONE, descricao: 'Fone editado' }, id);
    await upsertProdutos(db, [{ ...FONE, descricao: 'Fone importado' }]);
    expect(await obterProduto(db, id)).toMatchObject({ descricao: 'Fone importado', fotoUrl: foto, mlItemId: 'MLB3456789012' });
  });
});

describe('ligação dos itens já criados aos produtos cadastrados depois', () => {
  async function devolucaoComSkuDesconhecido() {
    const operador = await criarUsuarioTeste(db, 'OPERADOR');
    return criarDevolucaoTeste(db, operador, { itens: [{ sku: 'NOVO-01', quantidade: 2 }, { sku: 'OUTRO-9', quantidade: 1 }] });
  }

  it('upsertProdutos liga os itens sem produto: a busca por fornecedor e o detalhe passam a achar o produto', async () => {
    const d = await devolucaoComSkuDesconhecido();
    await criarFornecedorTeste(db, { razaoSocial: 'Beta Ltda', cnpj: '11222333000181' });
    expect((await buscarDevolucoes(db, await escopoPadraoTeste(db), { fornecedor: 'Beta' })).devolucoes).toHaveLength(0);

    await upsertProdutos(db, [{ ...FONE, sku: 'NOVO-01', cnpjFornecedor: '11222333000181' }]);

    expect((await buscarDevolucoes(db, await escopoPadraoTeste(db), { fornecedor: 'Beta' })).devolucoes.map((x) => x.codigo)).toEqual([d.codigo]);
    const detalhe = await obterDetalhe(db, d.codigo);
    expect(detalhe?.itens.map((i) => [i.sku, i.descricao])).toEqual([
      ['NOVO-01', 'Fone Bluetooth'],
      ['NOVO-01', 'Fone Bluetooth'],
      ['OUTRO-9', null],
    ]);
  });

  it('salvarProduto (criação) também liga os itens sem produto', async () => {
    const d = await devolucaoComSkuDesconhecido();
    await salvarProduto(db, { ...FONE, sku: 'OUTRO-9', descricao: 'Cabo USB' });
    const detalhe = await obterDetalhe(db, d.codigo);
    expect(detalhe?.itens.map((i) => i.descricao)).toEqual([null, null, 'Cabo USB']);
  });
});

describe('listarProdutos por empresa (extra, catálogo do ML)', () => {
  const T = new Date('2026-12-11T10:00:00Z');
  it('com empresaId: só os produtos anunciados na empresa; total e página acompanham; anúncio ausente não conta', async () => {
    const e1 = await criarEmpresaTeste(db, { nome: 'Loja Um' });
    const e2 = await criarEmpresaTeste(db, { nome: 'Loja Dois' });
    const a = await criarProdutoTeste(db, { sku: 'A', descricao: 'Produto A' });
    const b = await criarProdutoTeste(db, { sku: 'B', descricao: 'Produto B' });
    await criarProdutoTeste(db, { sku: 'C', descricao: 'Produto C (sem anúncio)' });
    await gravarLigacoes(db, e1, [{ produtoId: a, mlItemId: 'MLB1', variacaoId: null, statusMl: 'active' }, { produtoId: b, mlItemId: 'MLB2', variacaoId: null, statusMl: 'active' }], T);
    await gravarLigacoes(db, e2, [{ produtoId: a, mlItemId: 'MLB3', variacaoId: null, statusMl: 'paused' }], T);
    await db.update(produtoAnuncio).set({ ausenteDesde: T }).where(eq(produtoAnuncio.mlItemId, 'MLB2'));
    expect((await listarProdutos(db)).total).toBe(3);
    const um = await listarProdutos(db, { empresaId: e1 });
    expect(um.linhas.map((l) => l.sku)).toEqual(['A']);
    expect(um.total).toBe(1);
    expect((await listarProdutos(db, { empresaId: e2, busca: 'produto' })).linhas.map((l) => l.sku)).toEqual(['A']);
    expect((await listarProdutos(db, { empresaId: e2, busca: 'zzz' })).total).toBe(0);
  });
});
