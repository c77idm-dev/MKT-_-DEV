/**
 * Catálogo do ML por empresa (extra): Cadastros › Produtos com o filtro "Empresa" e, em cada produto, as empresas onde ele é
 * anunciado. Banco semeado direto (sem ML): a importação em si tem o seu e2e (catalogo-ml.spec.ts).
 */
import { expect, test } from '@playwright/test';
import { inArray } from 'drizzle-orm';
import { empresas, produtos } from '../../src/db/schema';
import { gravarLigacoes } from '../../src/modules/catalogo/anuncios-empresa';
import { comBanco, ehCelular, entrarComo, semRolagemLateral } from './apoio';
import { USUARIOS_E2E } from './dados';

test('o Fiscal filtra por empresa e vê, em cada produto, onde ele é anunciado', async ({ page }, testInfo) => {
  const s = ehCelular(testInfo) ? 'C' : 'D';
  const n = s === 'C' ? 1 : 2;
  const nomeA = `Loja Alfa ${s}`;
  const nomeB = `Loja Beta ${s}`;
  const skuComum = `PE-COMUM-${s}`;
  const skuSoA = `PE-SOA-${s}`;
  const skuSoB = `PE-SOB-${s}`;
  const agora = new Date();
  const ids = await comBanco(async (db) => {
    await db.insert(empresas).values([{ nome: nomeA }, { nome: nomeB }]).onConflictDoNothing();
    const [a] = await db.select().from(empresas).where(inArray(empresas.nome, [nomeA]));
    const [b] = await db.select().from(empresas).where(inArray(empresas.nome, [nomeB]));
    await db
      .insert(produtos)
      .values([
        { sku: skuComum, descricao: 'Fone nas duas lojas' },
        { sku: skuSoA, descricao: 'Caneca só da Alfa' },
        { sku: skuSoB, descricao: 'Camiseta só da Beta (pausada)' },
      ])
      .onConflictDoNothing();
    const ps = await db.select().from(produtos).where(inArray(produtos.sku, [skuComum, skuSoA, skuSoB]));
    const id = (sku: string) => ps.find((p) => p.sku === sku)!.id;
    const item = (sku: string, anuncio: number, statusMl: 'active' | 'paused') => ({ produtoId: id(sku), mlItemId: `MLB7${n}0${anuncio}`, variacaoId: null, statusMl });
    await gravarLigacoes(db, a.id, [item(skuComum, 1, 'active'), item(skuSoA, 2, 'active')], agora);
    await gravarLigacoes(db, b.id, [item(skuComum, 3, 'active'), item(skuSoB, 4, 'paused')], agora);
    return { a: a.id, b: b.id };
  });

  await entrarComo(page, USUARIOS_E2E.fiscal);
  await page.goto('/cadastros/produtos?busca=PE-');
  const filtro = page.getByRole('navigation', { name: 'Empresa' });
  await expect(filtro.getByRole('link', { name: 'Todas' })).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('link', { name: new RegExp(`^Editar ${skuComum}`) })).toContainText(nomeA);
  await expect(page.getByRole('link', { name: new RegExp(`^Editar ${skuComum}`) })).toContainText(nomeB);
  await expect(page.getByRole('link', { name: new RegExp(`^Editar ${skuSoB}`) })).toContainText(`${nomeB} · pausado`);
  await semRolagemLateral(page);
  const alvo = await filtro.getByRole('link', { name: nomeA }).boundingBox();
  expect(alvo!.height).toBeGreaterThanOrEqual(44);

  await filtro.getByRole('link', { name: nomeA }).click();
  await expect(page).toHaveURL(new RegExp(`empresa=${ids.a}`));
  await expect(page).toHaveURL(/busca=PE-/);
  await expect(filtro.getByRole('link', { name: nomeA })).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('link', { name: new RegExp(`^Editar ${skuComum}`) })).toBeVisible();
  await expect(page.getByRole('link', { name: new RegExp(`^Editar ${skuSoA}`) })).toBeVisible();
  await expect(page.getByRole('link', { name: new RegExp(`^Editar ${skuSoB}`) })).toHaveCount(0);
  await semRolagemLateral(page);

  // Empresa que não está no filtro volta a "Todas".
  await page.goto('/cadastros/produtos?busca=PE-&empresa=00000000-0000-0000-0000-000000000000');
  await expect(filtro.getByRole('link', { name: 'Todas' })).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('link', { name: new RegExp(`^Editar ${skuSoB}`) })).toBeVisible();
});
