import { and, eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { itensDevolucao, produtos } from '@/db/schema';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarDevolucaoTeste, criarFornecedorTeste, criarProdutoTeste, criarUsuarioTeste, empresaPadraoTeste } from '../../../tests/helpers/fabricas';
import { obterDetalhe } from './detalhe';
import { criarNaoIdentificada, receberPorRastreio } from './recebimento';

const { db, sql } = criarDbTeste();
beforeEach(async () => {
  await limparTabelas(sql);
});
afterAll(async () => {
  await sql.end();
});

describe('obterDetalhe', () => {
  it('traz os dados, os itens com produto e fornecedor e o histórico com o nome de quem fez', async () => {
    const operador = await criarUsuarioTeste(db, 'OPERADOR');
    await criarFornecedorTeste(db, { cnpj: '11222333000181', razaoSocial: 'Alfa Ltda' });
    await criarProdutoTeste(db, { sku: 'FONE-01', descricao: 'Fone Bluetooth', ean: '7891000000014', cnpjFornecedor: '11222333000181' });
    const d = await criarDevolucaoTeste(db, operador, {
      pedido: 'SHP-55',
      rastreio: 'BR555',
      itens: [
        { sku: 'FONE-01', quantidade: 1 },
        { sku: 'SEM-CADASTRO', quantidade: 1 },
      ],
    });
    await db.update(itensDevolucao).set({ serial: 'SN-1' }).where(and(eq(itensDevolucao.devolucaoId, d.id), eq(itensDevolucao.unidade, 1)));
    await receberPorRastreio(db, 'BR555', operador);

    const detalhe = await obterDetalhe(db, d.codigo.toLowerCase());
    expect(detalhe).toMatchObject({
      codigo: d.codigo,
      canal: 'SHOPEE',
      status: 'AGUARDANDO_CONFERENCIA',
      pedidos: ['SHP-55'],
      rastreio: 'BR555',
      criadoPorNome: operador.nome,
      recebidaPorNome: operador.nome,
    });
    expect(detalhe?.itens).toEqual([
      expect.objectContaining({ unidade: 1, sku: 'FONE-01', descricao: 'Fone Bluetooth', ean: '7891000000014', fornecedor: 'Alfa Ltda', serial: 'SN-1', status: 'PENDENTE' }),
      expect.objectContaining({ unidade: 2, sku: 'SEM-CADASTRO', descricao: null, ean: null, fornecedor: null }),
    ]);
    expect(detalhe?.eventos.map((e) => e.acao)).toEqual(['criada', 'recebida']);
  });

  it('(extra) produtos do ML: cada item traz a foto do anúncio do produto; fora do cadastro, null', async () => {
    const operador = await criarUsuarioTeste(db, 'OPERADOR');
    const foto = 'https://http2.mlstatic.com/D_611111-MLB70000000001_072026-O.jpg';
    await criarProdutoTeste(db, { sku: 'FONE-01' });
    await db.update(produtos).set({ fotoUrl: foto }).where(eq(produtos.sku, 'FONE-01'));
    const d = await criarDevolucaoTeste(db, operador, { itens: [{ sku: 'FONE-01', quantidade: 1 }, { sku: 'SEM-CADASTRO', quantidade: 1 }] });
    expect((await obterDetalhe(db, d.codigo))?.itens.map((i) => i.fotoUrl)).toEqual([foto, null]);
  });

  it('pacote não identificado: sem canal, sem itens, com a marca e quem criou', async () => {
    const operador = await criarUsuarioTeste(db, 'OPERADOR');
    const criada = await criarNaoIdentificada(db, 'NN-9', operador, await empresaPadraoTeste(db));
    const detalhe = await obterDetalhe(db, criada.codigo);
    expect(detalhe).toMatchObject({ canal: null, itens: [], naoIdentificada: true, criadoPorNome: operador.nome });
  });

  it('devolve null para código desconhecido', async () => {
    expect(await obterDetalhe(db, 'DEV-999999')).toBeNull();
  });
});
