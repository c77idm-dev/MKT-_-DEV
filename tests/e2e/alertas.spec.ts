import { expect, test, type Page } from '@playwright/test';
import { aguardarHidratacao, ehCelular, entrarComo, semRolagemLateral } from './apoio';
import { prepararFalha, prepararNotaRejeitada, prepararPrazoVencendo } from './apoio-acabamento';
import { prepararSemFornecedor } from './apoio-lotes';
import { USUARIOS_E2E } from './dados';

/** (extra, item 3) O botão "Alertas" da barra de cima; abre a lista e devolve o painel. */
async function abrirAlertasDoCabecalho(page: Page, nome: RegExp | string) {
  const botao = page.getByRole('banner').getByRole('button', { name: nome });
  await expect(botao).toBeVisible();
  await aguardarHidratacao(botao);
  await botao.click();
  return page.getByRole('dialog', { name: 'Lista de alertas' });
}

test('Gestor vê "Prazo do ML vencendo" no botão Alertas da barra de cima, não mais no Fluxo; o Operador não tem o botão (E29)', async ({ page }) => {
  const { codigo } = await prepararPrazoVencendo();
  // (E29) Os alertas são de quem acompanha o Fluxo; o Operador vai para a Bancada e não tem o botão.
  await entrarComo(page, USUARIOS_E2E.operador);
  await expect(page.getByRole('banner').getByRole('button', { name: /^Alertas/ })).toHaveCount(0);
  await page.goto('/fluxo/alertas');
  await expect(page).toHaveURL(/\/bancada$/);
  await page.context().clearCookies();

  await entrarComo(page, USUARIOS_E2E.gestor);
  await expect(page.getByRole('region', { name: 'Alertas' })).toHaveCount(0);
  const painel = await abrirAlertasDoCabecalho(page, /^Alertas: \d+/);
  await semRolagemLateral(page);
  await painel.getByRole('link', { name: /^Prazo do ML vencendo/ }).click();
  await expect(page).toHaveURL(/\/fluxo\/alertas#prazo_ml$/);
  const secao = page.getByRole('region', { name: /^Prazo do ML vencendo/ });
  await expect(secao.getByRole('link', { name: new RegExp(`^${codigo}`) })).toBeVisible();
  await semRolagemLateral(page);
});

test('(extra, item 3) botão Alertas: o número, a lista, o destino e, em 360 px, sem rolamento horizontal; Esc devolve o foco', async ({ page }, testInfo) => {
  await prepararFalha();
  await prepararPrazoVencendo();
  await page.setViewportSize({ width: 360, height: 740 });
  await entrarComo(page, USUARIOS_E2E.gestor);
  const botao = page.getByRole('banner').getByRole('button', { name: /^Alertas: \d+, \d+ urgentes?$/ });
  await expect(botao).toBeVisible();
  await expect(botao).toContainText(/\d/);
  const painel = await abrirAlertasDoCabecalho(page, /^Alertas: \d+/);
  await expect(painel.getByRole('link', { name: /^Tarefas em Falhas/ })).toBeVisible();
  const itens = painel.getByRole('link');
  for (const item of await itens.all()) expect((await item.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
  const caixa = (await painel.boundingBox())!;
  expect(caixa.x).toBeGreaterThanOrEqual(0);
  expect(caixa.x + caixa.width).toBeLessThanOrEqual(360);
  await semRolagemLateral(page);
  await page.keyboard.press('Escape');
  await expect(painel).toHaveCount(0);
  await expect(botao).toBeFocused();
  await botao.click();
  await page.getByRole('dialog', { name: 'Lista de alertas' }).getByRole('link', { name: /^Prazo do ML vencendo/ }).click();
  await expect(page).toHaveURL(/\/fluxo\/alertas#prazo_ml$/);
  await semRolagemLateral(page);
  if (ehCelular(testInfo)) await expect(page.getByRole('banner').getByRole('link', { name: 'Bitbrain' })).toBeHidden();
});

test('Fiscal vê "NF rejeitada" e "Itens sem fornecedor" na lista do botão Alertas', async ({ page }) => {
  const { codigo } = await prepararNotaRejeitada();
  await prepararSemFornecedor();
  await entrarComo(page, USUARIOS_E2E.fiscal);
  const painel = await abrirAlertasDoCabecalho(page, /^Alertas: \d+/);
  await expect(painel.getByRole('link', { name: /^Itens sem fornecedor/ })).toHaveAttribute('href', '/lotes/sem-fornecedor');
  await painel.getByRole('link', { name: /^NF rejeitada/ }).click();
  await expect(page.getByRole('region', { name: /^NF rejeitada/ }).getByRole('link', { name: new RegExp(`^${codigo}`) })).toBeVisible();
});

test('Gestor: a lista do botão mostra todos os alertas (não só 3) e leva a "Tarefas em Falhas"', async ({ page }) => {
  await prepararFalha();
  await prepararPrazoVencendo();
  await prepararNotaRejeitada();
  await prepararSemFornecedor();
  await entrarComo(page, USUARIOS_E2E.gestor);
  const painel = await abrirAlertasDoCabecalho(page, /^Alertas: \d+/);
  expect(await painel.getByRole('listitem').count()).toBeGreaterThan(3);
  await painel.getByRole('link', { name: /^Tarefas em Falhas/ }).click();
  await expect(page.getByRole('heading', { name: 'Falhas', level: 1 })).toBeVisible();
  // "Ver todos os alertas" continua levando à tela de hoje.
  const outra = await abrirAlertasDoCabecalho(page, /^Alertas: \d+/);
  await outra.getByRole('link', { name: 'Ver todos os alertas' }).click();
  await expect(page).toHaveURL(/\/fluxo\/alertas$/);
  await semRolagemLateral(page);
});
