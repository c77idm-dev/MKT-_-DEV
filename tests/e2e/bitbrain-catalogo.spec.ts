/**
 * Catálogo do ML por empresa (extra), modo Bitbrain com o Bitbrain falso: o Gestor importa as duas lojas, vê o andamento e o
 * resumo (com os códigos repetidos) e depois filtra Cadastros › Produtos por empresa. O Fiscal não vê nem abre a página.
 */
import { expect, test } from '@playwright/test';
import { alvosDeToque44 } from './apoio-ml';
import { entrarComo, paginaNaoEncontrada, semRolagemLateral } from './apoio';
import { marcarContaFalsa } from './apoio-bitbrain';
import { capturar, semCatalogoImportado } from './apoio-catalogo';
import { comBanco } from './apoio';
import { contasFalsasTeste } from '../helpers/fabricas-bitbrain';
import { USUARIOS_E2E } from './dados';

// Não deixa produtos CAT-* no banco do e2e: eles levam EAN que outros specs esperam para si.
test.afterAll(semCatalogoImportado);

test('o Gestor importa o catálogo das duas lojas, vê o resumo e filtra os produtos por empresa', async ({ page }) => {
  test.setTimeout(240_000);
  await marcarContaFalsa('loja-falsa-1');
  await comBanco((db) => contasFalsasTeste(db, { recebe: ['loja-falsa-1', 'loja-falsa-2'] }));
  await semCatalogoImportado();

  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto('/cadastros/produtos');
  await page.getByRole('link', { name: /Catálogo do Mercado Livre/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Catálogo do Mercado Livre' })).toBeVisible();
  const botao = page.getByRole('button', { name: 'Importar catálogo do ML' });
  expect((await botao.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await semRolagemLateral(page);
  await botao.click();
  await expect(page.getByRole('status').filter({ hasText: 'Importação pedida para 2 contas.' })).toBeVisible();

  const loja1 = page.getByRole('article', { name: 'Loja Falsa 1' });
  const loja2 = page.getByRole('article', { name: 'Loja Falsa 2' });
  await expect(loja1).toContainText('Concluída em', { timeout: 120_000 });
  await expect(loja2).toContainText('Concluída em', { timeout: 120_000 });
  await expect(loja1).toContainText(/\d+ novos · \d+ atualizados? · 1 sem SKU · 1 erro/);
  await expect(loja1).toContainText('4 anúncios ligados à empresa');
  await expect(loja2).toContainText(/0 sem SKU · 0 erros/);
  await expect(loja2).toContainText('3 anúncios ligados à empresa');
  await semRolagemLateral(page);

  // Os códigos repetidos: o kit com o mesmo GTIN do fone entra sem EAN, e a lista mostra o par (recolhida até tocar).
  await expect(page.getByText(/produtos? sem EAN por código repetido/).first()).toBeVisible();
  const resumo = page.getByText('Ver os códigos repetidos');
  await expect(page.getByText('CAT-KIT-2')).toBeHidden();
  await resumo.click();
  await expect(page.getByText('CAT-KIT-2').first()).toBeVisible();
  await expect(page.getByText('7895555000116').first()).toBeVisible();
  await alvosDeToque44(page.locator('summary'));
  await semRolagemLateral(page);
  await capturar(page, 'catalogo-importar');

  // Produtos: o fone está nas duas lojas; o filtro por empresa.
  await page.goto('/cadastros/produtos?busca=CAT-');
  const fone = page.getByRole('link', { name: /^Editar CAT-FONE-01/ });
  await expect(fone).toContainText('Loja Falsa 1');
  await expect(fone).toContainText('Loja Falsa 2');
  await expect(page.getByRole('link', { name: /^Editar CAT-PAUSA-01/ })).toContainText('Loja Falsa 1 · pausado');
  const filtro = page.getByRole('navigation', { name: 'Empresa' });
  await filtro.getByRole('link', { name: 'Loja Falsa 2' }).click();
  await expect(page.getByRole('link', { name: /^Editar CAT-SO-LOJA2/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Editar CAT-CAM-AZ/ })).toHaveCount(0);
  await semRolagemLateral(page);
  await capturar(page, 'catalogo-produtos');
});

test('o Fiscal não vê o cartão-link nem abre a página do catálogo', async ({ page }) => {
  await entrarComo(page, USUARIOS_E2E.fiscal);
  await page.goto('/cadastros/produtos');
  await expect(page.getByRole('heading', { level: 1, name: 'Produtos e Fornecedores' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Catálogo do Mercado Livre/ })).toHaveCount(0);
  await paginaNaoEncontrada(page, '/cadastros/produtos/catalogo-ml');
});
