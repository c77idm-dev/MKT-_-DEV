import { sql as sqlDrizzle } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { produtos } from '@/db/schema';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarProdutoTeste } from '../../../tests/helpers/fabricas';
import { eanLidoDeVerdadeSql, resolverCodigoLido } from './codigo-lido';

// (extra) Bipar pelo EAN ou pelo SKU: a função de domínio que resolve o código lido.
const { db, sql } = criarDbTeste();
let foneId: string;
let caboId: string;

const ESPERA_FONE = { tipo: 'item', produtoEsperadoId: '', skuEsperado: 'FONE-01' } as const;
const esperaFone = () => ({ ...ESPERA_FONE, produtoEsperadoId: foneId });

beforeEach(async () => {
  await limparTabelas(sql);
  foneId = await criarProdutoTeste(db, { sku: 'FONE-01', ean: '0036000291452', descricao: 'Fone Bluetooth' });
  caboId = await criarProdutoTeste(db, { sku: 'CABO-02', ean: '7891000000014', descricao: 'Cabo USB-C' });
});
afterAll(async () => {
  await sql.end();
});

describe('resolverCodigoLido', () => {
  it('EAN acha: codigoUsado EAN, como hoje (sem zeros à esquerda, espaços e minúsculas)', async () => {
    const r = await resolverCodigoLido(db, ' 036000291452 ', esperaFone());
    expect(r).toMatchObject({ tipo: 'achou', codigoUsado: 'EAN', esperado: true, produto: { id: foneId, sku: 'FONE-01' } });
    const outro = await resolverCodigoLido(db, '7891000000014', { tipo: 'catalogo' });
    expect(outro).toMatchObject({ tipo: 'achou', codigoUsado: 'EAN', esperado: false, produto: { id: caboId, sku: 'CABO-02', ean: '7891000000014', descricao: 'Cabo USB-C' } });
  });

  it('EAN não acha e o SKU do item esperado acha (maiúsculas trocadas, espaços nas pontas)', async () => {
    const r = await resolverCodigoLido(db, '  fone-01  ', esperaFone());
    expect(r).toMatchObject({ tipo: 'achou', codigoUsado: 'SKU', esperado: true, produto: { id: foneId, sku: 'FONE-01' } });
  });

  it('SKU de um produto que não é o esperado: acha o produto (para o aviso de produto errado), marcado como não esperado', async () => {
    const r = await resolverCodigoLido(db, 'cabo-02', esperaFone());
    expect(r).toMatchObject({ tipo: 'achou', codigoUsado: 'SKU', esperado: false, produto: { id: caboId, sku: 'CABO-02' } });
  });

  it('não acha nem por EAN nem por SKU: nao_achou (a tela faz o que faz hoje com o código desconhecido)', async () => {
    expect(await resolverCodigoLido(db, '7890000000001', esperaFone())).toEqual({ tipo: 'nao_achou' });
    expect(await resolverCodigoLido(db, 'NAO-EXISTE', { tipo: 'catalogo' })).toEqual({ tipo: 'nao_achou' });
  });

  it('texto vazio ou só espaços: nao_achou', async () => {
    expect(await resolverCodigoLido(db, '', esperaFone())).toEqual({ tipo: 'nao_achou' });
    expect(await resolverCodigoLido(db, '   ', { tipo: 'catalogo' })).toEqual({ tipo: 'nao_achou' });
  });

  it('o texto que é o EAN de um produto e o SKU de outro vale como EAN (o SKU nem é consultado)', async () => {
    const ambiguoId = await criarProdutoTeste(db, { sku: '7891000000014', ean: null, descricao: 'SKU igual ao EAN do cabo' });
    const r = await resolverCodigoLido(db, '7891000000014', { tipo: 'catalogo' });
    expect(r).toMatchObject({ tipo: 'achou', codigoUsado: 'EAN', produto: { id: caboId } });
    expect(r).not.toMatchObject({ produto: { id: ambiguoId } });
  });

  it('sem item esperado (retirada, pacote desconhecido): o SKU acha no cadastro', async () => {
    const r = await resolverCodigoLido(db, ' Cabo-02 ', { tipo: 'catalogo' });
    expect(r).toMatchObject({ tipo: 'achou', codigoUsado: 'SKU', esperado: false, produto: { id: caboId } });
  });

  it('o SKU casa com mais de um produto: devolve a lista, nunca escolhe sozinho', async () => {
    const [a, b] = await db
      .insert(produtos)
      .values([
        { sku: 'dup-1', descricao: 'Minúsculo' },
        { sku: 'DUP-1', descricao: 'Maiúsculo' },
      ])
      .returning({ id: produtos.id });
    const r = await resolverCodigoLido(db, ' Dup-1 ', { tipo: 'catalogo' });
    expect(r.tipo).toBe('varios');
    if (r.tipo !== 'varios') return;
    expect(r.codigoUsado).toBe('SKU');
    expect(r.candidatos.map((c) => c.id).sort()).toEqual([a.id, b.id].sort());
    expect(r.candidatos[0]).toEqual(expect.objectContaining({ sku: expect.any(String), ean: null, descricao: expect.any(String) }));
  });

  it('o SKU do item esperado vence a lista: o esperado é achado primeiro', async () => {
    await db.insert(produtos).values({ sku: 'fone-01', descricao: 'Outro com o SKU em minúsculas' });
    const r = await resolverCodigoLido(db, 'fone-01', esperaFone());
    expect(r).toMatchObject({ tipo: 'achou', codigoUsado: 'SKU', esperado: true, produto: { id: foneId } });
  });

  it('item esperado fora do cadastro: o SKU dele confere e o produto é nulo', async () => {
    const r = await resolverCodigoLido(db, 'SEM-CADASTRO-9', { tipo: 'item', produtoEsperadoId: null, skuEsperado: 'SEM-CADASTRO-9' });
    expect(r).toEqual({ tipo: 'achou', codigoUsado: 'SKU', esperado: true, produto: null });
  });

  it('a escolha entre os candidatos é conferida de novo: id fora da lista é recusado', async () => {
    const [a] = await db
      .insert(produtos)
      .values([
        { sku: 'dup-1', descricao: 'Minúsculo' },
        { sku: 'DUP-1', descricao: 'Maiúsculo' },
      ])
      .returning({ id: produtos.id });
    const ok = await resolverCodigoLido(db, 'DUP-1', { tipo: 'catalogo' }, a.id);
    expect(ok).toMatchObject({ tipo: 'achou', codigoUsado: 'SKU', produto: { id: a.id } });
    // Um produto que existe, mas não é candidato deste código, e um id que nem é um UUID.
    expect(await resolverCodigoLido(db, 'DUP-1', { tipo: 'catalogo' }, caboId)).toEqual({ tipo: 'escolha_invalida' });
    expect(await resolverCodigoLido(db, 'DUP-1', { tipo: 'catalogo' }, 'qualquer-coisa')).toEqual({ tipo: 'escolha_invalida' });
    // Escolha mandada para um código que não tem lista: só vale se for o próprio produto achado.
    expect(await resolverCodigoLido(db, 'CABO-02', { tipo: 'catalogo' }, foneId)).toEqual({ tipo: 'escolha_invalida' });
    expect(await resolverCodigoLido(db, 'CABO-02', { tipo: 'catalogo' }, caboId)).toMatchObject({ tipo: 'achou', produto: { id: caboId } });
  });
});

// (extra, 14/12) `101308` e `101308V` são o mesmo produto: o EAN fica com um deles e o outro entra sem EAN.
describe('resolverCodigoLido: SKU com "V" no fim', () => {
  let semVId: string;
  let comVId: string;
  beforeEach(async () => {
    semVId = await criarProdutoTeste(db, { sku: '101308', ean: '0043917008011', descricao: 'Wahl Home Cut 220v' });
    comVId = await criarProdutoTeste(db, { sku: '101308V', ean: null, descricao: 'Wahl Home Cut 220v' });
  });

  it('o item espera o SKU com V e o EAN lido é do SKU sem V: é o esperado', async () => {
    const r = await resolverCodigoLido(db, '0043917008011', { tipo: 'item', produtoEsperadoId: comVId, skuEsperado: '101308V' });
    expect(r).toMatchObject({ tipo: 'achou', codigoUsado: 'EAN', esperado: true, produto: { id: comVId, sku: '101308V' } });
  });

  it('o item espera o SKU sem V e o EAN é do SKU com V: é o esperado', async () => {
    await db.update(produtos).set({ ean: null }).where(sqlDrizzle`${produtos.id} = ${semVId}`);
    await db.update(produtos).set({ ean: '0043917008011' }).where(sqlDrizzle`${produtos.id} = ${comVId}`);
    const r = await resolverCodigoLido(db, '43917008011', { tipo: 'item', produtoEsperadoId: semVId, skuEsperado: '101308' });
    expect(r).toMatchObject({ tipo: 'achou', codigoUsado: 'EAN', esperado: true, produto: { id: semVId } });
  });

  it('o item esperado está fora do cadastro: o EAN do par com V vale como esperado e devolve o produto achado', async () => {
    const r = await resolverCodigoLido(db, '0043917008011', { tipo: 'item', produtoEsperadoId: null, skuEsperado: '101308v' });
    expect(r).toMatchObject({ tipo: 'achou', codigoUsado: 'EAN', esperado: true, produto: { id: semVId } });
  });

  it('o SKU digitado sem V serve para o item do SKU com V, e o contrário', async () => {
    const semV = await resolverCodigoLido(db, '101308', { tipo: 'item', produtoEsperadoId: comVId, skuEsperado: '101308V' });
    expect(semV).toMatchObject({ tipo: 'achou', codigoUsado: 'SKU', esperado: true, produto: { id: comVId } });
    const comV = await resolverCodigoLido(db, '101308v', { tipo: 'item', produtoEsperadoId: semVId, skuEsperado: '101308' });
    expect(comV).toMatchObject({ tipo: 'achou', codigoUsado: 'SKU', esperado: true, produto: { id: semVId } });
  });

  it('EAN de outro produto continua não sendo o esperado; sem item esperado nada muda', async () => {
    const outro = await resolverCodigoLido(db, '7891000000014', { tipo: 'item', produtoEsperadoId: comVId, skuEsperado: '101308V' });
    expect(outro).toMatchObject({ tipo: 'achou', codigoUsado: 'EAN', esperado: false, produto: { id: caboId } });
    const catalogo = await resolverCodigoLido(db, '0043917008011', { tipo: 'catalogo' });
    expect(catalogo).toMatchObject({ tipo: 'achou', codigoUsado: 'EAN', esperado: false, produto: { id: semVId } });
  });
});

describe('eanLidoDeVerdadeSql', () => {
  it('só devolve o texto lido quando a leitura foi um EAN (tipo EAN ou vazio); SKU e desconhecido viram nulo', async () => {
    const valor = async (tipo: string | null) => {
      const linhas = await db.execute(sqlDrizzle`select ${eanLidoDeVerdadeSql(sqlDrizzle`'TEXTO'::text`, sqlDrizzle`${tipo}::text`)} as v`);
      return (linhas as unknown as { v: string | null }[])[0].v;
    };
    expect([await valor('EAN'), await valor(null), await valor('SKU'), await valor('DESCONHECIDO')]).toEqual(['TEXTO', 'TEXTO', null, null]);
  });
});
