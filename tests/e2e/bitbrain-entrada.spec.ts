import { createHmac, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { passesBitbrainUsados, usuarios } from '../../src/db/schema';
import { comBanco, ehCelular, entrarComo, semRolagemLateral } from './apoio';
import { SEGREDO_PASSE_E2E, URL_E2E, URL_ENTRADA_BITBRAIN_E2E, USUARIOS_E2E } from './dados';

/**
 * (extra) Entrada pelo Bitbrain (modo bitbrain do e2e: BITBRAIN_PASSE_SEGREDO e BITBRAIN_ENTRADA_URL ligados).
 * Não há Bitbrain no ar: o teste assina o passe (JWT HS256) com o segredo de teste, como o Bitbrain faria.
 * Capturas de tela para o dono do produto aprovar o visual: .superpowers/.../capturas (fora do git; são artefato, não asserção).
 */
const CAPTURAS = '.superpowers/sdd/2026-12-09-entrada-pelo-bitbrain/capturas';
const SUB = { gestor: '7001', operador: '7002' } as const; // o mesmo id nos dois projetos: a ligação não pode trocar de id.

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
function passe(o: { sub?: string; email: string; nome?: string; emitidoHa?: number; validade?: number }): string {
  const agora = Math.floor(Date.now() / 1000);
  const iat = agora - (o.emitidoHa ?? 0);
  const corpo = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({
    iss: 'bitbrain',
    aud: 'devolucoes',
    sub: o.sub ?? SUB.gestor,
    email: o.email,
    nome: o.nome ?? 'Pessoa do Bitbrain',
    iat,
    exp: iat + (o.validade ?? 60),
    jti: randomUUID(),
  })}`;
  return `${corpo}.${createHmac('sha256', SEGREDO_PASSE_E2E).update(corpo).digest('base64url')}`;
}
const caminhoDoPasse = (p: string, destino?: string) => `/entrar?passe=${p}${destino ? `&destino=${encodeURIComponent(destino)}` : ''}`;

async function foto(page: Page, nome: string) {
  mkdirSync(CAPTURAS, { recursive: true });
  await page.screenshot({ path: `${CAPTURAS}/${nome}.png`, fullPage: true });
}

// O service worker do PWA atende as navegações e esconde o redirecionamento do `page.route`: sem ele, a interceptação é de verdade.
test.use({ serviceWorkers: 'block' });

test.beforeEach(async () => {
  // Estado conhecido: ninguém ligado ao Bitbrain no começo de cada teste.
  await comBanco(async (db) => {
    await db.update(usuarios).set({ bitbrainId: null, ultimaEntradaBitbrainEm: null });
    await db.delete(passesBitbrainUsados);
  });
});
test.afterAll(async () => {
  await comBanco((db) => db.update(usuarios).set({ bitbrainId: null, ultimaEntradaBitbrainEm: null }));
});

test('entra com o passe: cai no Fluxo e a URL final não tem o passe', async ({ page }) => {
  await page.goto(caminhoDoPasse(passe({ email: USUARIOS_E2E.gestor.email })));
  await expect(page).toHaveURL(/\/fluxo$/);
  expect(page.url()).not.toContain('passe=');
});

test('Operador cai na Bancada', async ({ page }) => {
  await page.goto(caminhoDoPasse(passe({ sub: SUB.operador, email: USUARIOS_E2E.operador.email })));
  await expect(page).toHaveURL(/\/bancada$/);
});

test('destino interno vale; destino de outro site cai na página inicial do perfil', async ({ page, browser }) => {
  await page.goto(caminhoDoPasse(passe({ email: USUARIOS_E2E.gestor.email }), '/configuracoes/usuarios'));
  await expect(page).toHaveURL(/\/configuracoes\/usuarios$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Usuários' })).toBeVisible();

  const outro = await browser.newContext({ baseURL: URL_E2E });
  try {
    const p2 = await outro.newPage();
    await p2.goto(caminhoDoPasse(passe({ email: USUARIOS_E2E.gestor.email }), '//evil.com'));
    await expect(p2).toHaveURL(/\/fluxo$/);
  } finally {
    await outro.close();
  }
});

test('e-mail sem cadastro: Sem acesso às Devoluções, sem rolagem lateral em 360 px', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto(caminhoDoPasse(passe({ sub: '7999', email: 'ninguem@teste.local' })));
  await expect(page).toHaveURL(/\/entrar\/sem-acesso$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Sem acesso às Devoluções' })).toBeVisible();
  await semRolagemLateral(page);
  if (ehCelular(testInfo)) await foto(page, 'sem-acesso-celular');
});

test('passe repetido em outro contexto: Não foi possível entrar, sem rolagem lateral em 360 px', async ({ page, browser }, testInfo) => {
  const usado = passe({ email: USUARIOS_E2E.gestor.email });
  await page.goto(caminhoDoPasse(usado));
  await expect(page).toHaveURL(/\/fluxo$/);

  const outro = await browser.newContext({ baseURL: URL_E2E, viewport: { width: 360, height: 780 } });
  try {
    const p2 = await outro.newPage();
    await p2.goto(caminhoDoPasse(usado));
    await expect(p2).toHaveURL(/\/entrar\/falhou$/);
    await expect(p2.getByRole('heading', { level: 1, name: 'Não foi possível entrar' })).toBeVisible();
    await semRolagemLateral(p2);
    if (ehCelular(testInfo)) await foto(p2, 'falhou-celular');
  } finally {
    await outro.close();
  }
});

test('passe vencido: Não foi possível entrar', async ({ page }) => {
  await page.goto(caminhoDoPasse(passe({ email: USUARIOS_E2E.gestor.email, emitidoHa: 120, validade: 60 })));
  await expect(page).toHaveURL(/\/entrar\/falhou$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Não foi possível entrar' })).toBeVisible();
});

test('em produção (next start) a resposta de /entrar traz Referrer-Policy no-referrer e Cache-Control no-store', async ({ request }) => {
  for (const alvo of [caminhoDoPasse(passe({ email: USUARIOS_E2E.gestor.email })), '/entrar?passe=invalido', '/entrar']) {
    const r = await request.get(alvo, { maxRedirects: 0 });
    expect(r.status(), alvo).toBe(303);
    expect(r.headers()['referrer-policy'], alvo).toBe('no-referrer');
    expect(r.headers()['cache-control'], alvo).toContain('no-store');
    expect(r.headers().location ?? '', alvo).not.toContain('passe=');
  }
});

test('login mostra o emblema do Bitbrain; o login com senha continua funcionando', async ({ page }, testInfo) => {
  await page.setViewportSize(ehCelular(testInfo) ? { width: 360, height: 780 } : { width: 1280, height: 800 });
  await page.goto('/login');
  const link = page.getByRole('link', { name: 'Entrar pelo Bitbrain' });
  await expect(link).toBeVisible();
  expect(await link.getAttribute('href')).toMatch(new RegExp(`^${URL_ENTRADA_BITBRAIN_E2E.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  const caixa = (await link.boundingBox())!;
  expect(caixa.width).toBeGreaterThanOrEqual(44);
  expect(caixa.height).toBeGreaterThanOrEqual(44);
  await semRolagemLateral(page);
  await foto(page, ehCelular(testInfo) ? 'login-celular' : 'login-computador');
  if (ehCelular(testInfo)) {
    await link.focus();
    await expect(link).toBeFocused();
    // Espera a transição acabar por condição: a dica e o emblema chegam a opacidade 1 (sem espera fixa).
    await expect(link.getByText('Entrar pelo Bitbrain', { exact: true })).toHaveCSS('opacity', '1'); // a dica
    await expect(link.locator('span').first()).toHaveCSS('opacity', '1'); // o emblema
    await foto(page, 'login-celular-foco');
  }
  await entrarComo(page, USUARIOS_E2E.gestor);
});

test('cabeçalho do app com a entrada ligada: em 360 px sem rolagem lateral e sem o link Bitbrain; em computador, com o link', async ({ page }) => {
  await page.goto(caminhoDoPasse(passe({ email: USUARIOS_E2E.gestor.email })));
  await expect(page).toHaveURL(/\/fluxo$/);
  await page.setViewportSize({ width: 360, height: 780 });
  await expect(page.getByRole('button', { name: 'Sair' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Bitbrain', exact: true })).not.toBeVisible();
  await semRolagemLateral(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  const link = page.getByRole('link', { name: 'Bitbrain', exact: true });
  await expect(link).toBeVisible();
  expect(await link.getAttribute('href')).toBe(new URL(URL_ENTRADA_BITBRAIN_E2E).origin);
});

test('Usuários: quem entrou pelo passe mostra "Entra pelo Bitbrain"; Desligar do Bitbrain (dois toques) remove a linha', async ({ page, browser }, testInfo) => {
  // O Operador entra pelo passe, em outro contexto; o Gestor, pelo passe também, e olha a tela de Usuários.
  const ctxOperador = await browser.newContext({ baseURL: URL_E2E });
  try {
    await (await ctxOperador.newPage()).goto(caminhoDoPasse(passe({ sub: SUB.operador, email: USUARIOS_E2E.operador.email })));
  } finally {
    await ctxOperador.close();
  }
  await page.goto(caminhoDoPasse(passe({ email: USUARIOS_E2E.gestor.email }), '/configuracoes/usuarios'));
  await expect(page.getByRole('heading', { level: 1, name: 'Usuários' })).toBeVisible();
  const cartao = page.getByRole('listitem').filter({ hasText: USUARIOS_E2E.operador.email });
  await expect(cartao).toContainText('Entra pelo Bitbrain');
  await semRolagemLateral(page);
  if (!ehCelular(testInfo)) {
    await page.setViewportSize({ width: 1280, height: 900 });
    await foto(page, 'usuarios-computador');
  }

  const desligar = cartao.getByRole('button', { name: `Desligar do Bitbrain: ${USUARIOS_E2E.operador.nome}` });
  await expect(async () => {
    await desligar.click();
    await expect(cartao.getByRole('button', { name: new RegExp(`^Confirmar: desligar .* do Bitbrain$`) })).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await cartao.getByRole('button', { name: /^Confirmar: desligar .* do Bitbrain$/ }).click();
  await expect(cartao).not.toContainText('Entra pelo Bitbrain');
  await expect(cartao.getByRole('button', { name: /Desligar do Bitbrain/ })).toHaveCount(0);
  await semRolagemLateral(page);
});

/** Aborta tudo que não seja o servidor de teste nem o Bitbrain (nada sai para a rede) e devolve a lista do que tentou sair. */
async function fecharARede(alvo: Page | BrowserContext): Promise<string[]> {
  const foraDeCasa: string[] = [];
  await alvo.route(
    (url) => url.hostname !== 'localhost' && url.hostname !== 'app.bitbrain.com.br',
    (rota) => {
      foraDeCasa.push(rota.request().url());
      return rota.abort();
    },
  );
  return foraDeCasa;
}

test('Sair de uma sessão aberta pelo passe leva ao /logout do Bitbrain, encerra a sessão e não viola a CSP (extra)', async ({ page }) => {
  const violacoes: string[] = [];
  page.on('console', (m) => {
    if (/Content Security Policy|form-action/i.test(m.text())) violacoes.push(m.text());
  });
  // O teste não depende da internet: o Bitbrain é interceptado e só se confere o endereço pedido.
  const pedidos: string[] = [];
  const foraDeCasa = await fecharARede(page);
  await page.route('https://app.bitbrain.com.br/**', (rota) => {
    pedidos.push(rota.request().url());
    return rota.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>Bitbrain falso</title><h1>Login do Bitbrain</h1>' });
  });
  // IP próprio: o /entrar limita 30 pedidos por minuto por IP e os outros casos do arquivo já gastam boa parte dessa cota.
  await page.setExtraHTTPHeaders({ 'x-forwarded-for': '198.51.100.7' });
  await page.goto(caminhoDoPasse(passe({ email: USUARIOS_E2E.gestor.email })));
  await expect(page).toHaveURL(/\/fluxo$/);

  await page.getByRole('button', { name: 'Sair' }).click();
  await expect(page).toHaveURL('https://app.bitbrain.com.br/logout');
  await expect(page.getByRole('heading', { name: 'Login do Bitbrain' })).toBeVisible();
  expect(pedidos).toEqual(['https://app.bitbrain.com.br/logout']);

  // A sessão das Devoluções foi encerrada: a página protegida manda para o login daqui, sem aviso.
  await page.goto('/fluxo');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('note')).toHaveCount(0);
  expect(violacoes).toEqual([]);
  // Só as imagens dos falsos (.example) tentam sair; nada de endereço real.
  expect(foraDeCasa.filter((u) => !new URL(u).hostname.endsWith('.example'))).toEqual([]);
});

test('Sair de uma sessão de senha leva ao /login das Devoluções, sem aviso e sem ir ao Bitbrain (extra)', async ({ page }) => {
  const pedidos: string[] = [];
  await page.route('https://app.bitbrain.com.br/**', (rota) => {
    pedidos.push(rota.request().url());
    return rota.abort();
  });
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.getByRole('button', { name: 'Sair' }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('note')).toHaveCount(0);
  await expect(page.getByText('continua logado no Bitbrain')).toHaveCount(0);
  expect(pedidos).toEqual([]);
});

test('Sair sem JavaScript: o envio do formulário segue o 303 ao /logout do Bitbrain e a CSP (form-action) deixa ir (extra)', async ({ browser }) => {
  // Sem JS o navegador envia o formulário e segue o redirecionamento: é aí que o `form-action` da CSP vale (com a origem tirada
  // da CSP este teste falha: o envio é bloqueado e a página fica no Fluxo).
  const contexto = await browser.newContext({ javaScriptEnabled: false, serviceWorkers: 'block', baseURL: URL_E2E, extraHTTPHeaders: { 'x-forwarded-for': '198.51.100.8' } });
  const page = await contexto.newPage();
  const violacoes: string[] = [];
  page.on('console', (m) => {
    if (/Content Security Policy|form-action/i.test(m.text())) violacoes.push(m.text());
  });
  // O redirecionamento nativo do formulário não passa pelo `route`; a prova é o pedido ao /logout sair (evento `request`). O navegador
  // deste modo não resolve app.bitbrain.com.br (playwright.config.ts), então nada chega ao Bitbrain de produção.
  const pedidos: string[] = [];
  page.on('request', (r) => {
    if (r.url().startsWith('https://app.bitbrain.com.br/')) pedidos.push(r.url());
  });
  await page.goto(caminhoDoPasse(passe({ email: USUARIOS_E2E.gestor.email })));
  await expect(page).toHaveURL(/\/fluxo$/);
  await page.getByRole('button', { name: 'Sair' }).click();
  await expect.poll(() => pedidos[0]).toBe('https://app.bitbrain.com.br/logout');
  expect(violacoes).toEqual([]);
  await contexto.close();
});

test('sem a chave "só pelo Bitbrain", a entrada de emergência não existe (404) (extra)', async ({ page }) => {
  const resposta = await page.goto('/entrada-de-emergencia');
  expect(resposta?.status()).toBe(404);
});
