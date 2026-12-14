import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { itensDevolucao, produtos } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarProdutoTeste, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { criarDevolucaoEmConferencia } from '../../../tests/helpers/fabricas-conferencia';
import { registrarEan, salvarItem } from './itens';
import type { EntradaItem } from './regras';

const { db, sql } = criarDbTeste();
let operador: UsuarioSessao;
let esperadoId: string;
let outroId: string;

const VAZIA: EntradaItem = { serial: '', loteFabricacao: '', validade: '', decisao: null, motivo: null, observacao: '' };

beforeEach(async () => {
  await limparTabelas(sql);
  operador = await criarUsuarioTeste(db, 'OPERADOR');
  esperadoId = await criarProdutoTeste(db, { sku: 'FONE-01', ean: '0036000291452', descricao: 'Fone Bluetooth' });
  outroId = await criarProdutoTeste(db, { sku: 'CABO-02', ean: '7891000000014', descricao: 'Cabo USB-C' });
});
afterAll(async () => {
  await sql.end();
});

async function item(id: string) {
  const [i] = await db
    .select({
      serial: itensDevolucao.serial,
      lote: itensDevolucao.loteFabricacao,
      validade: itensDevolucao.validade,
      destino: itensDevolucao.destino,
      motivo: itensDevolucao.motivo,
      observacao: itensDevolucao.observacao,
      eanLido: itensDevolucao.eanLido,
      codigoLidoTipo: itensDevolucao.codigoLidoTipo,
      produtoRecebidoId: itensDevolucao.produtoRecebidoId,
    })
    .from(itensDevolucao)
    .where(eq(itensDevolucao.id, id));
  return i;
}

describe('salvarItem', () => {
  it('grava S/N, lote, validade, destino, motivo e observação', async () => {
    const d = await criarDevolucaoEmConferencia(db, operador, { itens: [{ sku: 'FONE-01', quantidade: 1 }] });
    await salvarItem(db, d.id, d.itens[0], { serial: 'SN-9', loteFabricacao: 'L1', validade: '12/2027', decisao: 'PROBLEMA', motivo: 'AVARIADO', observacao: 'tela trincada' }, operador);
    expect(await item(d.itens[0])).toMatchObject({ serial: 'SN-9', lote: 'L1', validade: '12/2027', destino: 'PROBLEMA', motivo: 'AVARIADO', observacao: 'tela trincada' });
    await salvarItem(db, d.id, d.itens[0], { ...VAZIA, decisao: 'AUSENTE' }, operador);
    expect(await item(d.itens[0])).toMatchObject({ serial: null, destino: null, motivo: 'AUSENTE' });
  });

  it('recusa o que é inválido, a unidade de outra devolução e quem não está com a trava', async () => {
    const d = await criarDevolucaoEmConferencia(db, operador);
    const outraDevolucao = await criarDevolucaoEmConferencia(db, operador);
    await expect(salvarItem(db, d.id, d.itens[0], { ...VAZIA, decisao: 'PROBLEMA' }, operador)).rejects.toThrow('Escolha o motivo do Estoque Problema.');
    await expect(salvarItem(db, d.id, outraDevolucao.itens[0], VAZIA, operador)).rejects.toThrow('Unidade não encontrada nesta devolução.');
    const outro = await criarUsuarioTeste(db, 'OPERADOR');
    await expect(salvarItem(db, d.id, d.itens[0], VAZIA, outro)).rejects.toThrow('A conferência desta devolução não está aberta por você.');
  });
});

describe('registrarEan', () => {
  it('confere: o produto recebido é o esperado', async () => {
    const d = await criarDevolucaoEmConferencia(db, operador, { itens: [{ sku: 'FONE-01', quantidade: 1 }] });
    expect(await registrarEan(db, d.id, d.itens[0], ' 036000291452 ', operador)).toEqual({
      situacao: 'confere',
      produtoRecebido: { sku: 'FONE-01', descricao: 'Fone Bluetooth' },
      sugerirMotivo: null,
    });
    expect(await item(d.itens[0])).toMatchObject({ eanLido: '036000291452', produtoRecebidoId: esperadoId });
  });

  it('diverge: grava o produto achado pelo EAN e sugere Divergente; EAN desconhecido deixa o produto vazio', async () => {
    const d = await criarDevolucaoEmConferencia(db, operador, { itens: [{ sku: 'FONE-01', quantidade: 1 }] });
    expect(await registrarEan(db, d.id, d.itens[0], '7891000000014', operador)).toEqual({
      situacao: 'diverge',
      produtoRecebido: { sku: 'CABO-02', descricao: 'Cabo USB-C' },
      sugerirMotivo: 'DIVERGENTE',
    });
    expect((await item(d.itens[0])).produtoRecebidoId).toBe(outroId);
    expect((await registrarEan(db, d.id, d.itens[0], '7890000000001', operador)).produtoRecebido).toBeNull();
    expect((await item(d.itens[0])).produtoRecebidoId).toBeNull();
  });

  it('"não dá para ler": confirma o produto esperado sem EAN lido', async () => {
    const d = await criarDevolucaoEmConferencia(db, operador, { itens: [{ sku: 'FONE-01', quantidade: 1 }] });
    await registrarEan(db, d.id, d.itens[0], '7891000000014', operador);
    expect((await registrarEan(db, d.id, d.itens[0], null, operador)).situacao).toBe('confirmado');
    expect(await item(d.itens[0])).toMatchObject({ eanLido: null, produtoRecebidoId: esperadoId });
  });

  it('recusa código vazio', async () => {
    const d = await criarDevolucaoEmConferencia(db, operador);
    await expect(registrarEan(db, d.id, d.itens[0], '   ', operador)).rejects.toThrow('Leia ou digite o código de barras (até 50 caracteres).');
  });
});

// (extra, 14/12) `101308` e `101308V` são o mesmo produto: o EAN está no cadastro de um só.
describe('registrarEan: SKU com "V" no fim', () => {
  it('o item é do SKU com V (sem EAN) e o EAN lido é do SKU sem V: confere e o recebido é o esperado', async () => {
    await criarProdutoTeste(db, { sku: '101308', ean: '0043917008011', descricao: 'Wahl Home Cut 220v' });
    const comVId = await criarProdutoTeste(db, { sku: '101308V', ean: null, descricao: 'Wahl Home Cut Cinza 220v' });
    const d = await criarDevolucaoEmConferencia(db, operador, { itens: [{ sku: '101308V', quantidade: 1 }] });
    expect(await registrarEan(db, d.id, d.itens[0], '0043917008011', operador)).toEqual({
      situacao: 'confere',
      produtoRecebido: { sku: '101308V', descricao: 'Wahl Home Cut Cinza 220v' },
      sugerirMotivo: null,
    });
    expect(await item(d.itens[0])).toMatchObject({ eanLido: '0043917008011', codigoLidoTipo: 'EAN', produtoRecebidoId: comVId });
  });

  it('o SKU digitado sem V confere no item do SKU com V; o EAN de outro produto continua divergente', async () => {
    const comVId = await criarProdutoTeste(db, { sku: '101308V', ean: null, descricao: 'Wahl Home Cut Cinza 220v' });
    const d = await criarDevolucaoEmConferencia(db, operador, { itens: [{ sku: '101308V', quantidade: 1 }] });
    expect(await registrarEan(db, d.id, d.itens[0], '101308', operador)).toMatchObject({ situacao: 'confere', codigoUsado: 'SKU' });
    expect(await item(d.itens[0])).toMatchObject({ eanLido: '101308', codigoLidoTipo: 'SKU', produtoRecebidoId: comVId });
    expect(await registrarEan(db, d.id, d.itens[0], '7891000000014', operador)).toMatchObject({ situacao: 'diverge', sugerirMotivo: 'DIVERGENTE' });
    expect(await item(d.itens[0])).toMatchObject({ produtoRecebidoId: outroId });
  });
});

// (extra) Bipar pelo EAN ou pelo SKU: o mesmo campo aceita os dois; a conferência continua igual.
describe('registrarEan pelo SKU', () => {
  it('SKU do item esperado confere (maiúsculas trocadas, espaços nas pontas) e guarda que foi lido pelo SKU', async () => {
    const d = await criarDevolucaoEmConferencia(db, operador, { itens: [{ sku: 'FONE-01', quantidade: 1 }] });
    expect(await registrarEan(db, d.id, d.itens[0], '  fone-01 ', operador)).toEqual({
      situacao: 'confere',
      produtoRecebido: { sku: 'FONE-01', descricao: 'Fone Bluetooth' },
      sugerirMotivo: null,
      codigoUsado: 'SKU',
    });
    expect(await item(d.itens[0])).toMatchObject({ eanLido: 'FONE-01', codigoLidoTipo: 'SKU', produtoRecebidoId: esperadoId });
  });

  it('leitura por EAN guarda o tipo EAN e o resultado continua sem o campo novo; "não dá para ler" zera o tipo', async () => {
    const d = await criarDevolucaoEmConferencia(db, operador, { itens: [{ sku: 'FONE-01', quantidade: 1 }] });
    const r = await registrarEan(db, d.id, d.itens[0], '036000291452', operador);
    expect(r).not.toHaveProperty('codigoUsado');
    expect(await item(d.itens[0])).toMatchObject({ codigoLidoTipo: 'EAN' });
    await registrarEan(db, d.id, d.itens[0], null, operador);
    expect(await item(d.itens[0])).toMatchObject({ eanLido: null, codigoLidoTipo: null });
  });

  it('SKU de um produto que não é o esperado: mesmo aviso de produto errado', async () => {
    const d = await criarDevolucaoEmConferencia(db, operador, { itens: [{ sku: 'FONE-01', quantidade: 1 }] });
    expect(await registrarEan(db, d.id, d.itens[0], 'cabo-02', operador)).toEqual({
      situacao: 'diverge',
      produtoRecebido: { sku: 'CABO-02', descricao: 'Cabo USB-C' },
      sugerirMotivo: 'DIVERGENTE',
      codigoUsado: 'SKU',
    });
    expect(await item(d.itens[0])).toMatchObject({ produtoRecebidoId: outroId, codigoLidoTipo: 'SKU' });
  });

  it('EAN desconhecido (só dígitos): igual a hoje (diverge, produto fora do cadastro), gravado como EAN, sem o campo novo', async () => {
    const d = await criarDevolucaoEmConferencia(db, operador, { itens: [{ sku: 'FONE-01', quantidade: 1 }] });
    const r = await registrarEan(db, d.id, d.itens[0], '7890000000001', operador);
    expect(r).toEqual({ situacao: 'diverge', produtoRecebido: null, sugerirMotivo: 'DIVERGENTE' });
    expect(await item(d.itens[0])).toMatchObject({ eanLido: '7890000000001', codigoLidoTipo: 'EAN', produtoRecebidoId: null });
  });

  it('SKU digitado errado (não é só dígitos, não existe): não é um EAN, não confirma o esperado, tipo DESCONHECIDO', async () => {
    const d = await criarDevolucaoEmConferencia(db, operador, { itens: [{ sku: 'FONE-01', quantidade: 1 }] });
    const r = await registrarEan(db, d.id, d.itens[0], 'cabo-99', operador);
    expect(r).toEqual({ situacao: 'diverge', produtoRecebido: null, sugerirMotivo: 'DIVERGENTE', codigoUsado: 'DESCONHECIDO' });
    expect(await item(d.itens[0])).toMatchObject({ eanLido: 'CABO-99', codigoLidoTipo: 'DESCONHECIDO', produtoRecebidoId: null });
  });

  it('o texto que é EAN de um produto e SKU de outro vale como EAN', async () => {
    await criarProdutoTeste(db, { sku: '7891000000014', ean: null, descricao: 'SKU igual ao EAN do cabo' });
    const d = await criarDevolucaoEmConferencia(db, operador, { itens: [{ sku: 'FONE-01', quantidade: 1 }] });
    const r = await registrarEan(db, d.id, d.itens[0], '7891000000014', operador);
    expect(r.produtoRecebido).toEqual({ sku: 'CABO-02', descricao: 'Cabo USB-C' });
    expect(r).not.toHaveProperty('codigoUsado');
    expect((await item(d.itens[0])).codigoLidoTipo).toBe('EAN');
  });

  it('o SKU casa com dois produtos: devolve a lista e nada é conferido; a escolha é conferida de novo no servidor', async () => {
    const [a, b] = await db
      .insert(produtos)
      .values([
        { sku: 'dup-1', descricao: 'Minúsculo' },
        { sku: 'DUP-1', descricao: 'Maiúsculo' },
      ])
      .returning({ id: produtos.id });
    const d = await criarDevolucaoEmConferencia(db, operador, { itens: [{ sku: 'FONE-01', quantidade: 1 }] });
    const lista = await registrarEan(db, d.id, d.itens[0], 'Dup-1', operador);
    expect(lista.situacao).toBe('escolher');
    expect(lista.candidatos?.map((c) => c.id).sort()).toEqual([a.id, b.id].sort());
    expect(await item(d.itens[0])).toMatchObject({ eanLido: null, codigoLidoTipo: null, produtoRecebidoId: null });

    // Id que não é candidato deste código: recusado, nada gravado.
    await expect(registrarEan(db, d.id, d.itens[0], 'Dup-1', operador, outroId)).rejects.toThrow('Escolha um dos produtos da lista.');
    expect(await item(d.itens[0])).toMatchObject({ eanLido: null, produtoRecebidoId: null });

    const feita = await registrarEan(db, d.id, d.itens[0], 'Dup-1', operador, b.id);
    expect(feita).toMatchObject({ situacao: 'diverge', codigoUsado: 'SKU', sugerirMotivo: 'DIVERGENTE', produtoRecebido: { sku: 'DUP-1' } });
    expect(await item(d.itens[0])).toMatchObject({ eanLido: 'DUP-1', codigoLidoTipo: 'SKU', produtoRecebidoId: b.id });
  });

  it('texto vazio ou só espaços: recusado como hoje', async () => {
    const d = await criarDevolucaoEmConferencia(db, operador);
    await expect(registrarEan(db, d.id, d.itens[0], '  ', operador)).rejects.toThrow('Leia ou digite o código de barras (até 50 caracteres).');
  });
});
