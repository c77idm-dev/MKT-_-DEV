import { expect, test, type Page } from '@playwright/test';
import { passesBitbrainUsados, usuarios } from '../../src/db/schema';
import { assinarPasse } from './apoio-passe';
import { comBanco } from './apoio';
import { URL_ENTRADA_BITBRAIN_E2E, USUARIOS_E2E } from './dados';

/**
 * (extra, fase 2) Modo "só pelo Bitbrain" (LOGIN_SO_PELO_BITBRAIN=1, npm run test:e2e:sobitbrain). Não há Bitbrain no ar: o teste
 * assina os passes e intercepta https://app.bitbrain.com.br. O /entrar limita 30 pedidos por minuto por IP: cada caso usa o seu.
 */
const BITBRAIN = 'https://app.bitbrain.com.br/**';
const SUB = { gestor: '7101', operador: '7102' } as const;
const caminhoDoPasse = (email: string, sub: string) => `/entrar?passe=${assinarPasse({ sub, email })}`;

/** Intercepta o Bitbrain e guarda os endereços pedidos. */
async function bitbrainFalso(page: Page): Promise<string[]> {
  const pedidos: string[] = [];
  await page.route(BITBRAIN, (rota) => {
    pedidos.push(rota.request().url());
    return rota.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Bitbrain falso</title><h1>Bitbrain</h1>' });
  });
  return pedidos;
}

/**
 * Abre um caminho sem sessão e devolve o primeiro endereço do Bitbrain pedido pelo navegador. O redirecionamento do servidor
 * (307) não passa pela interceptação de rota, então a prova é o evento `request` (sai mesmo sem internet); o `goto` pode falhar
 * ou parar no login real do Bitbrain e isso não importa.
 */
async function primeiroPedidoAoBitbrain(page: Page, caminho: string): Promise<string | undefined> {
  const pedidos: string[] = [];
  page.on('request', (r) => {
    if (r.url().startsWith('https://app.bitbrain.com.br/')) pedidos.push(r.url());
  });
  await page.goto(caminho, { waitUntil: 'commit' }).catch(() => undefined);
  await expect.poll(() => pedidos.length, { timeout: 15_000 }).toBeGreaterThan(0);
  return pedidos[0];
}

test.beforeEach(async () => {
  await comBanco(async (db) => {
    await db.update(usuarios).set({ bitbrainId: null, ultimaEntradaBitbrainEm: null });
    await db.delete(passesBitbrainUsados);
  });
});
test.afterAll(async () => {
  await comBanco((db) => db.update(usuarios).set({ bitbrainId: null, ultimaEntradaBitbrainEm: null }));
});

for (const caminho of ['/', '/fluxo', '/login']) {
  test(`sem sessão, ${caminho} manda para a entrada no Bitbrain`, async ({ page }) => {
    expect(await primeiroPedidoAoBitbrain(page, caminho)).toBe(URL_ENTRADA_BITBRAIN_E2E);
  });
}

test('entra com o passe e cai na página do perfil; Sair leva ao /logout do Bitbrain e encerra a sessão', async ({ page }) => {
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': '198.51.100.21' });
  const pedidos = await bitbrainFalso(page);
  await page.goto(caminhoDoPasse(USUARIOS_E2E.gestor.email, SUB.gestor));
  await expect(page).toHaveURL(/\/fluxo$/);
  await page.getByRole('button', { name: 'Sair' }).click();
  await expect(page).toHaveURL('https://app.bitbrain.com.br/logout');
  expect(pedidos).toEqual(['https://app.bitbrain.com.br/logout']);
  expect(await primeiroPedidoAoBitbrain(page, '/fluxo')).toBe(URL_ENTRADA_BITBRAIN_E2E);
});

test('o Operador entra com o passe e cai na Bancada', async ({ page }) => {
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': '198.51.100.22' });
  await bitbrainFalso(page);
  await page.goto(caminhoDoPasse(USUARIOS_E2E.operador.email, SUB.operador));
  await expect(page).toHaveURL(/\/bancada$/);
});

test('/entrar/falhou só oferece Voltar ao Bitbrain, nunca o login', async ({ page }) => {
  await page.goto('/entrar/falhou');
  await expect(page.getByRole('link', { name: 'Voltar ao Bitbrain' })).toHaveAttribute('href', URL_ENTRADA_BITBRAIN_E2E);
  await expect(page.getByRole('link', { name: 'Ir para o login' })).toHaveCount(0);
});

test('entrada de emergência: o Gestor entra; o painel mostra o alerta de uso', async ({ page }) => {
  await bitbrainFalso(page);
  await page.goto('/entrada-de-emergencia');
  await expect(page.getByRole('heading', { name: 'Entrada de emergência' })).toBeVisible();
  await expect(page.getByText('Use só se o Bitbrain estiver fora do ar. Cada uso fica registrado e avisa os Gestores.')).toBeVisible();
  await page.getByLabel('E-mail').fill(USUARIOS_E2E.gestor.email);
  await page.getByLabel('Senha').fill(USUARIOS_E2E.gestor.senha);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page).toHaveURL(/\/fluxo$/);
  await expect(page.getByRole('region', { name: 'Alertas' }).getByRole('link', { name: /^Entrada de emergência usada nas últimas 24 horas/ })).toBeVisible();
});

test('entrada de emergência: o Operador com a senha certa recebe o erro genérico e não entra', async ({ page }) => {
  await page.goto('/entrada-de-emergencia');
  await page.getByLabel('E-mail').fill(USUARIOS_E2E.operador.email);
  await page.getByLabel('Senha').fill(USUARIOS_E2E.operador.senha);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByText('E-mail ou senha incorretos.')).toBeVisible();
  await expect(page).toHaveURL(/\/entrada-de-emergencia$/);
  expect(await primeiroPedidoAoBitbrain(page, '/bancada')).toBe(URL_ENTRADA_BITBRAIN_E2E);
});
