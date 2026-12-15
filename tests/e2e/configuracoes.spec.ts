import { expect, test } from '@playwright/test';
import { entrarComo, paginaNaoEncontrada, semRolagemLateral } from './apoio';
import { USUARIOS_E2E } from './dados';

const CARTOES: [string, string][] = [
  ['Usuários', '/configuracoes/usuarios'],
  ['Conferência e mídias', '/configuracoes/conferencia'],
  ['Mercado Livre', '/configuracoes/mercado-livre'],
  ['Fiscal', '/configuracoes/fiscal'],
  ['Falhas', '/configuracoes/falhas'],
  // (extra, 11/12) Sem o Quadro no computador, o Gestor abre a etapa 4 por aqui.
  ['Destinação Fiscal e Estoque', '/fluxo/etapa/4'],
];

test('o Gestor vê os cartões das Configurações; a área Mercado Livre é a tela real (Fase 3)', async ({ page }) => {
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto('/configuracoes');
  for (const [nome, href] of CARTOES) {
    await expect(page.getByRole('link', { name: new RegExp(`^${nome}`) })).toHaveAttribute('href', href);
  }
  await semRolagemLateral(page);
  await page.getByRole('link', { name: /^Mercado Livre/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Mercado Livre' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Conta' })).toBeVisible();
  await semRolagemLateral(page);
});

test('o Operador não abre as Configurações novas', async ({ page }) => {
  await entrarComo(page, USUARIOS_E2E.operador);
  await paginaNaoEncontrada(page, '/configuracoes/conferencia');
});
