/**
 * (extra, E34, Frente C) Chat interno Operador e Gestor, ligado à devolução, no celular e no computador.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { criarDbTeste } from '../helpers/db';
import { criarDevolucaoTeste, criarEmpresaTeste, empresaPadraoTeste } from '../helpers/fabricas';
import { aguardarHidratacao, comBanco, ehCelular, entrarComo, paginaNaoEncontrada, semRolagemLateral, usuarioPorEmail } from './apoio';
import { fotoDeTeste } from './apoio-conferencia';
import { USUARIOS_E2E } from './dados';

/**
 * A devolução de teste (na empresa dos e2e ou numa outra). A outra empresa tem nome que vem DEPOIS de "Empresa Teste" na
 * ordem alfabética: a empresa ativa padrão do Gestor (a primeira por nome) continua a dos e2e nos outros specs.
 */
async function novaDevolucao(empresa?: string): Promise<{ id: string; codigo: string; empresaId: string }> {
  return comBanco(async (db) => {
    const gestor = await usuarioPorEmail(db, USUARIOS_E2E.gestor.email);
    const empresaId = empresa ? await criarEmpresaTeste(db, { nome: empresa }) : await empresaPadraoTeste(db);
    const d = await criarDevolucaoTeste(db, gestor, {}, empresaId);
    return { id: d.id, codigo: d.codigo, empresaId };
  });
}

async function trocarPara(page: Page, usuario: (typeof USUARIOS_E2E)[keyof typeof USUARIOS_E2E]) {
  await page.context().clearCookies();
  await entrarComo(page, usuario);
}

async function alturaMinima(locator: Locator, minimo = 44) {
  expect((await locator.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(minimo);
}

async function escrever(page: Page, texto: string) {
  const conversa = page.getByTestId('conversa-devolucao');
  const campo = conversa.getByLabel('Mensagem', { exact: true });
  await aguardarHidratacao(campo);
  await campo.fill(texto);
  await conversa.getByRole('button', { name: 'Enviar' }).click();
}

test('Operador pergunta com foto, Gestor vê na caixa, responde e resolve; "visto"; Operador reabre', async ({ page }, testInfo) => {
  const dev = await novaDevolucao();

  // Operador: "Perguntar ao Gestor", aberto a partir da devolução.
  await entrarComo(page, USUARIOS_E2E.operador);
  await page.goto(`/fluxo/mensagens/${dev.codigo}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Perguntar ao Gestor' })).toBeVisible();
  const conversa = page.getByTestId('conversa-devolucao');
  const suporte = conversa.getByRole('tab', { name: /Suporte do sistema/ });
  await expect(suporte).toBeDisabled();
  await expect(suporte).toContainText('em breve');
  await expect(conversa.getByText('Nenhuma mensagem ainda. Escreva sua dúvida para o Gestor.')).toBeVisible();
  await expect(conversa.getByText('O Gestor da Empresa Teste recebe a sua pergunta com a devolução já ligada.')).toBeVisible();
  await alturaMinima(conversa.getByRole('button', { name: 'Enviar' }));
  await alturaMinima(conversa.getByText('Anexar foto').locator('..'));
  await alturaMinima(suporte);

  await aguardarHidratacao(conversa.getByLabel('Mensagem', { exact: true }));
  await conversa.getByTestId('anexar-foto').setInputFiles(await fotoDeTeste('etiqueta.jpg'));
  await expect(conversa.getByText('Foto pronta para enviar.')).toBeVisible({ timeout: 30_000 });
  await escrever(page, 'A etiqueta veio rasgada. Tiro a foto mesmo assim?');
  const minha = conversa.getByTestId('mensagem').filter({ hasText: 'A etiqueta veio rasgada' });
  await expect(minha).toContainText(/Você · \d{2}:\d{2} · enviada/);
  await expect(conversa.getByLabel('Mensagem', { exact: true })).toHaveValue('');
  await semRolagemLateral(page);

  // Gestor: a caixa, aba Abertas, com a conversa nova.
  await trocarPara(page, USUARIOS_E2E.gestor);
  await page.goto(`/fluxo/mensagens?q=${dev.codigo}&empresa=${dev.empresaId}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Conversas com o Operador' })).toBeVisible();
  const abas = page.getByRole('navigation', { name: 'Abas da caixa' });
  await expect(abas.getByRole('link', { name: /^Abertas · \d+$/ })).toHaveAttribute('aria-current', 'page');
  const linha = page.getByTestId('linha-conversa').filter({ hasText: dev.codigo });
  await expect(linha).toContainText('A etiqueta veio rasgada');
  await expect(linha.getByRole('img', { name: 'Não lida' })).toBeVisible();
  await semRolagemLateral(page);
  await linha.click();
  if (ehCelular(testInfo)) {
    // No celular, a conversa ocupa a tela, com "← Conversas".
    await expect(page.getByRole('region', { name: 'Lista de conversas' })).toBeHidden();
    await expect(page.getByRole('link', { name: '← Conversas' })).toBeVisible();
  } else {
    await expect(page.getByRole('region', { name: 'Lista de conversas' })).toBeVisible();
  }
  const doGestor = page.getByTestId('conversa-devolucao');
  await expect(doGestor.getByTestId('mensagem').filter({ hasText: 'A etiqueta veio rasgada' })).toContainText(/Operador · Operador Teste · \d{2}:\d{2}/);
  // A foto: o worker processa e a conversa recarrega enquanto ela prepara.
  await expect(doGestor.getByRole('img', { name: 'Foto anexada' })).toBeVisible({ timeout: 45_000 });
  await expect(page.getByRole('link', { name: 'Abrir devolução' })).toHaveAttribute('href', `/fluxo/devolucoes/${dev.codigo}`);
  await semRolagemLateral(page);

  await escrever(page, 'Tire 2 fotos da parte rasgada e siga com a conferência.');
  await expect(doGestor.getByTestId('mensagem').filter({ hasText: 'Tire 2 fotos' })).toContainText('enviada');
  await doGestor.getByRole('button', { name: 'Marcar como resolvida' }).click();
  await expect(doGestor.getByTestId('conversa-resolvida')).toContainText(/Conversa resolvida pelo Gestor · \d{2}:\d{2}/);
  await expect(doGestor.getByRole('button', { name: 'Marcar como resolvida' })).toHaveCount(0);

  // As três abas.
  await page.goto(`/fluxo/mensagens?q=${dev.codigo}&empresa=${dev.empresaId}`);
  await expect(page.getByTestId('linha-conversa').filter({ hasText: dev.codigo })).toHaveCount(0);
  await abas.getByRole('link', { name: 'Respondidas' }).click();
  await expect(abas.getByRole('link', { name: 'Respondidas' })).toHaveAttribute('aria-current', 'page');
  const respondida = page.getByTestId('linha-conversa').filter({ hasText: dev.codigo });
  await expect(respondida).toContainText('Você: Tire 2 fotos');
  await expect(respondida).toContainText('Resolvida');
  await abas.getByRole('link', { name: 'Todas' }).click();
  await expect(page.getByTestId('linha-conversa').filter({ hasText: dev.codigo })).toBeVisible();

  // Operador: "visto pelo Gestor", a resposta e a conversa resolvida; uma pergunta nova reabre.
  await trocarPara(page, USUARIOS_E2E.operador);
  await page.goto(`/fluxo/mensagens/${dev.codigo}`);
  await expect(conversa.getByTestId('mensagem').filter({ hasText: 'A etiqueta veio rasgada' })).toContainText('visto pelo Gestor');
  await expect(conversa.getByTestId('mensagem').filter({ hasText: 'Tire 2 fotos' })).toContainText(/Gestor · Gestora Teste · \d{2}:\d{2}/);
  await expect(conversa.getByTestId('conversa-resolvida')).toBeVisible();
  await expect(conversa.getByRole('button', { name: 'Marcar como resolvida' })).toHaveCount(0);
  await escrever(page, 'Feito, já enviei as fotos.');
  await expect(conversa.getByTestId('mensagem').filter({ hasText: 'Feito, já enviei as fotos.' })).toBeVisible();
  await expect(conversa.getByTestId('conversa-resolvida')).toHaveCount(0);

  // O Gestor vê a conversa reaberta em Abertas.
  await trocarPara(page, USUARIOS_E2E.gestor);
  await page.goto(`/fluxo/mensagens?q=${dev.codigo}&empresa=${dev.empresaId}`);
  await expect(page.getByTestId('linha-conversa').filter({ hasText: dev.codigo })).toContainText('Feito, já enviei as fotos.');
});

test('texto com <script> aparece como texto e só link http(s) vira link', async ({ page }) => {
  const dev = await novaDevolucao();
  await entrarComo(page, USUARIOS_E2E.operador);
  let alertou = false;
  page.on('dialog', async (d) => {
    alertou = true;
    await d.dismiss();
  });
  await page.goto(`/fluxo/mensagens/${dev.codigo}`);
  await escrever(page, '<script>alert(1)</script><img src=x onerror=alert(2)> veja https://exemplo.com e javascript:alert(3)');
  const bolha = page.getByTestId('mensagem').first();
  await expect(bolha).toContainText('<script>alert(1)</script><img src=x onerror=alert(2)>');
  await expect(bolha.getByRole('link')).toHaveCount(1);
  await expect(bolha.getByRole('link')).toHaveAttribute('href', 'https://exemplo.com');
  await expect(bolha.locator('script, img')).toHaveCount(0);
  expect(alertou).toBe(false);
});

test('a devolução presa pelo envio ao ML: o envio desiste em 5 s e o texto digitado fica', async ({ page }) => {
  const dev = await novaDevolucao();
  await entrarComo(page, USUARIOS_E2E.operador);
  await page.goto(`/fluxo/mensagens/${dev.codigo}`);
  const { sql } = criarDbTeste();
  let soltar!: () => void;
  const segurar = new Promise<void>((ok) => (soltar = ok));
  let travou!: () => void;
  const jaTravou = new Promise<void>((ok) => (travou = ok));
  const externa = sql.begin(async (tx) => {
    await tx`select id from devolucoes where id = ${dev.id} for update`;
    travou();
    await segurar;
  });
  try {
    await jaTravou;
    await escrever(page, 'Texto que não pode sumir');
    await expect(page.getByTestId('conversa-devolucao').getByRole('alert')).toHaveText('Não consegui enviar agora. Tente de novo.', { timeout: 15_000 });
    await expect(page.getByLabel('Mensagem', { exact: true })).toHaveValue('Texto que não pode sumir');
  } finally {
    soltar();
    await externa;
    await sql.end();
  }
  // Solta a linha: o mesmo texto vai num toque.
  await page.getByTestId('conversa-devolucao').getByRole('button', { name: 'Enviar' }).click();
  await expect(page.getByTestId('mensagem').filter({ hasText: 'Texto que não pode sumir' })).toBeVisible();
});

test('empresa: o Operador de fora recebe "não encontrada"; o Operador não abre a caixa do Gestor; o Fiscal só lê', async ({ page, request }) => {
  const deOutra = await novaDevolucao('Zz Empresa do Chat (outra)');
  const daEmpresa = await novaDevolucao();
  await entrarComo(page, USUARIOS_E2E.operador);
  await paginaNaoEncontrada(page, `/fluxo/mensagens/${deOutra.codigo}`);
  const api = await page.request.get(`/api/conversas/${deOutra.codigo}/mensagens`);
  expect(api.status()).toBe(404);
  const inexistente = await page.request.get('/api/conversas/DEV-999999999/mensagens');
  expect(inexistente.status()).toBe(404);
  expect(await api.json()).toEqual(await inexistente.json());
  expect((await page.request.get(`/api/conversas/${daEmpresa.codigo}/mensagens?depois=ontem`)).status()).toBe(400);
  // Sem sessão: 401.
  expect((await request.get(`/api/conversas/${daEmpresa.codigo}/mensagens`)).status()).toBe(401);

  await page.goto('/fluxo/mensagens');
  await expect(page).toHaveURL(/\/bancada$/);

  await trocarPara(page, USUARIOS_E2E.fiscal);
  await page.goto(`/fluxo/mensagens/${daEmpresa.codigo}`);
  await expect(page.getByTestId('conversa-devolucao').getByText(/Só leitura/)).toBeVisible();
  await expect(page.getByLabel('Mensagem', { exact: true })).toHaveCount(0);
});
