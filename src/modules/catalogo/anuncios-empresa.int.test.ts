import { and, eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { eanRepetidoCatalogo, produtoAnuncio } from '@/db/schema';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarEmpresaTeste, criarProdutoTeste, criarUsuarioDaEmpresa, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { empresasDoProduto, gravarEanRepetido, gravarLigacoes, listarEanRepetido, marcarAusentes } from './anuncios-empresa';

/** Ligação produto × empresa do catálogo do ML (extra). */
const { db, sql } = criarDbTeste();
const T0 = new Date('2026-12-11T10:00:00Z');
const T1 = new Date('2026-12-11T11:00:00Z');
const T2 = new Date('2026-12-11T12:00:00Z');

beforeEach(async () => {
  await limparTabelas(sql);
});
afterAll(async () => {
  await sql.end();
});

const item = (produtoId: string, mlItemId: string, extra: Partial<{ variacaoId: string | null; statusMl: 'active' | 'paused' }> = {}) => ({
  produtoId,
  mlItemId,
  variacaoId: extra.variacaoId ?? null,
  statusMl: extra.statusMl ?? ('active' as const),
});
const todas = () => db.select().from(produtoAnuncio);

describe('gravarLigacoes', () => {
  it('mesmo SKU em duas empresas: um produto, duas ligações', async () => {
    const p = await criarProdutoTeste(db, { sku: 'A1' });
    const e1 = await criarEmpresaTeste(db, { nome: 'Loja Um' });
    const e2 = await criarEmpresaTeste(db, { nome: 'Loja Dois' });
    await gravarLigacoes(db, e1, [item(p, 'MLB1')], T0);
    await gravarLigacoes(db, e2, [item(p, 'MLB9')], T0);
    expect((await todas()).map((l) => [l.empresaId, l.produtoId])).toEqual(expect.arrayContaining([[e1, p], [e2, p]]));
    expect(await todas()).toHaveLength(2);
  });

  it('mesma empresa, dois anúncios do mesmo SKU: duas ligações; regravar não duplica e renova lido_em', async () => {
    const p = await criarProdutoTeste(db, { sku: 'A2' });
    const e = await criarEmpresaTeste(db);
    expect(await gravarLigacoes(db, e, [item(p, 'MLB1'), item(p, 'MLB2', { variacaoId: '7' })], T0)).toBe(2);
    await gravarLigacoes(db, e, [item(p, 'MLB1', { statusMl: 'paused' })], T1);
    const linhas = await todas();
    expect(linhas).toHaveLength(2);
    expect(linhas.find((l) => l.mlItemId === 'MLB1')).toMatchObject({ statusMl: 'paused', variacaoId: '', lidoEm: T1 });
  });

  it('o SKU do anúncio mudou: a ligação vai para o outro produto', async () => {
    const a = await criarProdutoTeste(db, { sku: 'ANTES' });
    const b = await criarProdutoTeste(db, { sku: 'DEPOIS' });
    const e = await criarEmpresaTeste(db);
    await gravarLigacoes(db, e, [item(a, 'MLB1')], T0);
    await gravarLigacoes(db, e, [item(b, 'MLB1')], T1);
    expect((await todas()).map((l) => l.produtoId)).toEqual([b]);
  });
});

describe('marcarAusentes', () => {
  it('só as não vistas desta leitura e só da empresa pedida; as que reaparecem voltam a nulo', async () => {
    const p = await criarProdutoTeste(db, { sku: 'A3' });
    const e1 = await criarEmpresaTeste(db, { nome: 'Loja Um' });
    const e2 = await criarEmpresaTeste(db, { nome: 'Loja Dois' });
    await gravarLigacoes(db, e1, [item(p, 'MLB1'), item(p, 'MLB2')], T0);
    await gravarLigacoes(db, e2, [item(p, 'MLB3')], T0);
    await gravarLigacoes(db, e1, [item(p, 'MLB1')], T1); // leitura iniciada em T1 só viu o MLB1
    expect(await marcarAusentes(db, e1, T1, T2)).toBe(1);
    const por = Object.fromEntries((await todas()).map((l) => [l.mlItemId, l.ausenteDesde]));
    expect(por).toEqual({ MLB1: null, MLB2: T2, MLB3: null });
    expect(await marcarAusentes(db, e1, T1, T2)).toBe(0);
    await gravarLigacoes(db, e1, [item(p, 'MLB2')], new Date('2026-12-12T00:00:00Z'));
    expect((await todas()).find((l) => l.mlItemId === 'MLB2')?.ausenteDesde).toBeNull();
  });
});

describe('empresasDoProduto', () => {
  it('ignora ausentes e empresa fora do acesso; pausado só quando todos os anúncios da empresa estão pausados', async () => {
    const p = await criarProdutoTeste(db, { sku: 'A4' });
    const e1 = await criarEmpresaTeste(db, { nome: 'Loja Um' });
    const e2 = await criarEmpresaTeste(db, { nome: 'Loja Dois' });
    const e3 = await criarEmpresaTeste(db, { nome: 'Loja Tres' });
    await gravarLigacoes(db, e1, [item(p, 'MLB1', { statusMl: 'paused' }), item(p, 'MLB2', { statusMl: 'active' })], T0);
    await gravarLigacoes(db, e2, [item(p, 'MLB3', { statusMl: 'paused' })], T0);
    await gravarLigacoes(db, e3, [item(p, 'MLB4')], T0);
    await db.update(produtoAnuncio).set({ ausenteDesde: T1 }).where(and(eq(produtoAnuncio.empresaId, e3)));
    const gestor = await criarUsuarioTeste(db, 'GESTOR');
    const mapa = await empresasDoProduto(db, gestor, [p]);
    expect(mapa.get(p)).toEqual([
      { empresaId: e1, nome: 'Loja Um', pausado: false },
      { empresaId: e2, nome: 'Loja Dois', pausado: true },
    ].sort((a, b) => a.nome.localeCompare(b.nome)));
    const operador = await criarUsuarioDaEmpresa(db, 'OPERADOR', e2);
    expect((await empresasDoProduto(db, operador, [p])).get(p)).toEqual([{ empresaId: e2, nome: 'Loja Dois', pausado: true }]);
  });
});

describe('EAN repetido (extra)', () => {
  const par = { sku: 'KIT-3', skuDono: 'UNID-1', ean: '7891234567895', titulo: 'Kit 3', tituloDono: 'Unidade' };
  it('grava o par; reimportar não duplica e renova visto_em; outro dono é outro par', async () => {
    const e = await criarEmpresaTeste(db);
    await gravarEanRepetido(db, e, [par], T0);
    await gravarEanRepetido(db, e, [par, { ...par, skuDono: 'OUTRO' }], T1);
    const linhas = await db.select().from(eanRepetidoCatalogo);
    expect(linhas).toHaveLength(2);
    expect(linhas.find((l) => l.skuDono === 'UNID-1')?.vistoEm).toEqual(T1);
  });

  it('listarEanRepetido: total, teto de linhas e só empresas do usuário', async () => {
    const e1 = await criarEmpresaTeste(db, { nome: 'Loja Um' });
    const e2 = await criarEmpresaTeste(db, { nome: 'Loja Dois' });
    await gravarEanRepetido(db, e1, [par, { ...par, sku: 'KIT-5' }], T0);
    await gravarEanRepetido(db, e2, [{ ...par, sku: 'KIT-7' }], T0);
    const gestor = await criarUsuarioTeste(db, 'GESTOR');
    const r = await listarEanRepetido(db, gestor, { limite: 2 });
    expect(r.total).toBe(3);
    expect(r.linhas).toHaveLength(2);
    expect(r.linhas[0]).toMatchObject({ empresa: expect.any(String), sku: expect.any(String), ean: par.ean });
    const so1 = await listarEanRepetido(db, gestor, { limite: 10, empresaId: e1 });
    expect(so1.total).toBe(2);
  });

  it('listarEanRepetido: o par do mesmo SKU com e sem "V" sai da lista e é contado à parte (extra, 14/12)', async () => {
    const e1 = await criarEmpresaTeste(db, { nome: 'Loja Um' });
    await gravarEanRepetido(
      db,
      e1,
      [
        par,
        { ...par, sku: '101308V', skuDono: '101308' },
        { ...par, sku: '102665', skuDono: '102665V' },
        { ...par, sku: '101308V', skuDono: '101708' },
        { ...par, sku: 'FONE-110V', skuDono: 'FONE-110' },
      ],
      T0,
    );
    const gestor = await criarUsuarioTeste(db, 'GESTOR');
    const r = await listarEanRepetido(db, gestor, { limite: 10 });
    expect(r.mesmoProdutoComV).toBe(2);
    expect(r.total).toBe(3);
    expect(r.linhas.map((l) => `${l.sku}|${l.skuDono}`).sort()).toEqual([`${par.sku}|${par.skuDono}`, '101308V|101708', 'FONE-110V|FONE-110'].sort());
  });
});
