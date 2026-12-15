import { expect, test, type Page } from '@playwright/test';
import { passesBitbrainUsados, usuarios } from '../../src/db/schema';
import { assinarPasse } from './apoio-passe';
import { aguardarHidratacao, comBanco } from './apoio';
import { URL_ENTRADA_BITBRAIN_E2E, USUARIOS_E2E } from './dados';

/**
 * (extra, fase 2) Modo "só pelo Bitbrain" (LOGIN_SO_PELO_BITBRAIN=1, npm run test:e2e:sobitbrain). Não há Bitbrain no ar: o teste
 * assina os passes e intercepta https://app.bitbrain.com.br. O /entrar limita 30 pedidos por minuto por IP: cada caso usa o seu.
 */
const BITBRAIN = 'https://app.bitbrain.com.br/**';
const SUB = { gestor: '7101', operador: '7102' } as const;
const caminhoDoPasse = (email: string, sub: string) => `/entrar?passe=${assinarPasse({ sub, email })}`;

// O service worker do PWA atende as navegações e esconde o redirecionamento do `page.route`: sem ele, a interceptação é de verdade.
test.use({ serviceWorkers: 'block' });

type Pedidos = { bitbrain: string[]; foraDeCasa: string[] };

/**
 * Abre um caminho e devolve os endereços do Bitbrain pedidos pelo navegador. O redirecionamento de servidor (307) não passa pelo
 * `page.route`; a prova é o evento `request`. O navegador do modo não resolve app.bitbrain.com.br (playwright.config.ts), então
 * nada chega ao Bitbrain de produção: o `goto` termina em erro de rede e isso não importa.
 */
async function pedidosAoBitbrain(page: Page, caminho: string): Promise<string[]> {
  const pedidos: string[] = [];
  page.on('request', (r) => {
    if (r.url().startsWith('https://app.bitbrain.com.br/')) pedidos.push(r.url());
  });
  await page.goto(caminho).catch(() => undefined);
  await expect.poll(() => pedidos.length, { timeout: 15_000 }).toBeGreaterThan(0);
  return pedidos;
}

/**
 * Intercepta o Bitbrain (responde uma página local e guarda os endereços pedidos) e aborta qualquer outro endereço que não seja
 * o do servidor de teste: nada sai para a rede nem chega ao Bitbrain de produção.
 */
async function bitbrainFalso(page: Page): Promise<Pedidos> {
  const pedidos: Pedidos = { bitbrain: [], foraDeCasa: [] };
  await page.route(
    (url) => url.hostname !== 'localhost' && url.hostname !== 'app.bitbrain.com.br',
    (rota) => {
      pedidos.foraDeCasa.push(rota.request().url());
      return rota.abort();
    },
  );
  await page.route(BITBRAIN, (rota) => {
    pedidos.bitbrain.push(rota.request().url());
    return rota.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Bitbrain falso</title><h1>Bitbrain falso</h1>' });
  });
  return pedidos;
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
    expect((await pedidosAoBitbrain(page, caminho))[0]).toBe(URL_ENTRADA_BITBRAIN_E2E);
  });
}

test('entra com o passe e cai na página do perfil; Sair leva ao /logout do Bitbrain e encerra a sessão', async ({ page }) => {
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': '198.51.100.21' });
  const pedidos = await bitbrainFalso(page);
  await page.goto(caminhoDoPasse(USUARIOS_E2E.gestor.email, SUB.gestor));
  await expect(page).toHaveURL(/\/fluxo$/);
  await page.getByRole('button', { name: 'Sair' }).click();
  await expect(page).toHaveURL('https://app.bitbrain.com.br/logout');
  expect(pedidos.bitbrain).toEqual(['https://app.bitbrain.com.br/logout']);
  expect((await pedidosAoBitbrain(page, '/fluxo'))[0]).toBe(URL_ENTRADA_BITBRAIN_E2E);
  expect(pedidos.foraDeCasa).toEqual([]);
});

test('o Operador entra com o passe e cai na Bancada', async ({ page }) => {
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': '198.51.100.22' });
  const pedidos = await bitbrainFalso(page);
  await page.goto(caminhoDoPasse(USUARIOS_E2E.operador.email, SUB.operador));
  await expect(page).toHaveURL(/\/bancada$/);
  expect(pedidos).toEqual({ bitbrain: [], foraDeCasa: [] });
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
  // (extra, item 3) Os alertas saíram do topo do Fluxo para o botão "Alertas" da barra de cima.
  const botao = page.getByRole('banner').getByRole('button', { name: /^Alertas: \d+/ });
  await expect(botao).toBeVisible();
  await aguardarHidratacao(botao);
  await botao.click();
  await expect(page.getByRole('dialog', { name: 'Lista de alertas' }).getByRole('link', { name: /^Entrada de emergência usada nas últimas 24 horas/ })).toBeVisible();
});

test('entrada de emergência: o Operador com a senha certa recebe o erro genérico e não entra', async ({ page }) => {
  await bitbrainFalso(page);
  await page.goto('/entrada-de-emergencia');
  await page.getByLabel('E-mail').fill(USUARIOS_E2E.operador.email);
  await page.getByLabel('Senha').fill(USUARIOS_E2E.operador.senha);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page.getByText('E-mail ou senha incorretos.')).toBeVisible();
  await expect(page).toHaveURL(/\/entrada-de-emergencia$/);
  expect((await pedidosAoBitbrain(page, '/bancada'))[0]).toBe(URL_ENTRADA_BITBRAIN_E2E);
});
