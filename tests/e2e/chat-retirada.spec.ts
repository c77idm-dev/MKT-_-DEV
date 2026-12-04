/**
 * (extra, E35, Frente C) O chat Operador e Gestor da Retirada do Full (plano D13, §7, §12.4), no celular e no computador:
 * o Operador escreve com foto, o Gestor responde pela caixa (selo "Retirada do Full") e resolve, "visto", o Fiscal só lê.
 * A conversa abre em `/fluxo/mensagens/RF-…` (a página da retirada a monta também, pela Frente A).
 */
import { expect, test, type Page } from '@playwright/test';
import { criarEmpresaTeste, empresaPadraoTeste } from '../helpers/fabricas';
import { criarRetiradaV2 } from '../helpers/fabricas-retiradas';
import { aguardarHidratacao, comBanco, ehCelular, entrarComo, paginaNaoEncontrada, semRolagemLateral, usuarioPorEmail } from './apoio';
import { fotoDeTeste } from './apoio-conferencia';
import { USUARIOS_E2E } from './dados';

/** Uma retirada aguardando o Gestor, na empresa dos e2e ou numa outra (nome depois de "Empresa Teste", como no chat.spec). */
async function novaRetirada(empresa?: string): Promise<{ id: string; codigo: string; empresaId: string }> {
  return comBanco(async (db) => {
    const gestor = await usuarioPorEmail(db, USUARIOS_E2E.gestor.email);
    const empresaId = empresa ? await criarEmpresaTeste(db, { nome: empresa }) : await empresaPadraoTeste(db);
    const r = await criarRetiradaV2(db, gestor, {
      empresaId,
      situacao: 'AGUARDANDO_ANALISE',
      itens: [{ descricao: 'Garrafa térmica azul', quantidade: 3 }],
    });
    return { id: r.id, codigo: r.codigo, empresaId };
  });
}

async function trocarPara(page: Page, usuario: (typeof USUARIOS_E2E)[keyof typeof USUARIOS_E2E]) {
  await page.context().clearCookies();
  await entrarComo(page, usuario);
}

async function escrever(page: Page, texto: string) {
  const conversa = page.getByTestId('conversa-retirada');
  const campo = conversa.getByLabel('Mensagem', { exact: true });
  await aguardarHidratacao(campo);
  await campo.fill(texto);
  await conversa.getByRole('button', { name: 'Enviar' }).click();
}

test('Operador pergunta na retirada com foto; Gestor vê na caixa com o selo, responde e resolve; "visto"', async ({ page }, testInfo) => {
  const ret = await novaRetirada();

  // Operador: "Perguntar ao Gestor" da retirada.
  await entrarComo(page, USUARIOS_E2E.operador);
  await page.goto(`/fluxo/mensagens/${ret.codigo}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Perguntar ao Gestor' })).toBeVisible();
  await expect(page.getByText('Retirada do Full', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: `← ${ret.codigo}` })).toHaveAttribute('href', `/fluxo/retiradas-full/${ret.codigo}`);
  const conversa = page.getByTestId('conversa-retirada');
  await expect(conversa.getByRole('tab', { name: 'Sobre a retirada' })).toHaveAttribute('aria-selected', 'true');
  await expect(conversa.getByText('Nenhuma mensagem ainda. Escreva sua dúvida para o Gestor.')).toBeVisible();
  await expect(conversa.getByText('O Gestor da Empresa Teste recebe a sua pergunta com a retirada já ligada.')).toBeVisible();
  expect((await conversa.getByRole('button', { name: 'Enviar' }).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);

  await aguardarHidratacao(conversa.getByLabel('Mensagem', { exact: true }));
  await conversa.getByTestId('anexar-foto').setInputFiles(await fotoDeTeste('etiqueta.jpg'));
  await expect(conversa.getByText('Foto pronta para enviar.')).toBeVisible({ timeout: 30_000 });
  await escrever(page, 'Veio uma garrafa a mais no saco. Separo?');
  const minha = conversa.getByTestId('mensagem').filter({ hasText: 'Veio uma garrafa a mais' });
  await expect(minha).toContainText(/Você · \d{2}:\d{2} · enviada/);
  await expect(conversa.getByLabel('Mensagem', { exact: true })).toHaveValue('');
  await semRolagemLateral(page);

  // Gestor: a caixa junta devoluções e retiradas; a linha da retirada leva o selo.
  await trocarPara(page, USUARIOS_E2E.gestor);
  await page.goto(`/fluxo/mensagens?q=${ret.codigo}&empresa=${ret.empresaId}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Conversas com o Operador' })).toBeVisible();
  const linha = page.getByTestId('linha-conversa').filter({ hasText: ret.codigo });
  await expect(linha).toContainText('Retirada do Full');
  await expect(linha).toContainText('Veio uma garrafa a mais');
  await expect(linha.getByRole('img', { name: 'Não lida' })).toBeVisible();
  await semRolagemLateral(page);
  await linha.click();
  if (ehCelular(testInfo)) {
    await expect(page.getByRole('region', { name: 'Lista de conversas' })).toBeHidden();
    await expect(page.getByRole('link', { name: '← Conversas' })).toBeVisible();
  }
  const doGestor = page.getByTestId('conversa-retirada');
  await expect(doGestor.getByTestId('mensagem').filter({ hasText: 'Veio uma garrafa a mais' })).toContainText(/Operador · Operador Teste · \d{2}:\d{2}/);
  await expect(doGestor.getByRole('img', { name: 'Foto anexada' })).toBeVisible({ timeout: 45_000 });
  await expect(page.getByRole('link', { name: 'Abrir retirada' })).toHaveAttribute('href', `/fluxo/retiradas-full/${ret.codigo}`);
  await semRolagemLateral(page);

  await escrever(page, 'Separe a garrafa a mais e fotografe as 12 dela.');
  await expect(doGestor.getByTestId('mensagem').filter({ hasText: 'Separe a garrafa' })).toContainText('enviada');
  await doGestor.getByRole('button', { name: 'Marcar como resolvida' }).click();
  await expect(doGestor.getByTestId('conversa-resolvida')).toContainText(/Conversa resolvida pelo Gestor · \d{2}:\d{2}/);

  // Respondidas: a retirada com "Resolvida".
  await page.goto(`/fluxo/mensagens?aba=RESPONDIDAS&q=${ret.codigo}&empresa=${ret.empresaId}`);
  const respondida = page.getByTestId('linha-conversa').filter({ hasText: ret.codigo });
  await expect(respondida).toContainText('Você: Separe a garrafa');
  await expect(respondida).toContainText('Resolvida');

  // Operador: "visto pelo Gestor" e a resposta.
  await trocarPara(page, USUARIOS_E2E.operador);
  await page.goto(`/fluxo/mensagens/${ret.codigo}`);
  await expect(conversa.getByTestId('mensagem').filter({ hasText: 'Veio uma garrafa a mais' })).toContainText('visto pelo Gestor');
  await expect(conversa.getByTestId('mensagem').filter({ hasText: 'Separe a garrafa' })).toContainText(/Gestor · Gestora Teste · \d{2}:\d{2}/);
  await expect(conversa.getByTestId('conversa-resolvida')).toBeVisible();
});

test('retirada: o Operador de fora recebe "não encontrada" (página e polling); o Fiscal só lê', async ({ page }) => {
  const deOutra = await novaRetirada('Zz Empresa do Chat da Retirada (outra)');
  const daEmpresa = await novaRetirada();
  await entrarComo(page, USUARIOS_E2E.operador);
  await paginaNaoEncontrada(page, `/fluxo/mensagens/${deOutra.codigo}`);
  const api = await page.request.get(`/api/conversas/${deOutra.codigo}/mensagens`);
  expect(api.status()).toBe(404);
  const inexistente = await page.request.get('/api/conversas/RF-999999999/mensagens');
  expect(inexistente.status()).toBe(404);
  expect(await api.json()).toEqual(await inexistente.json());
  expect(await api.json()).toEqual({ erro: 'Retirada não encontrada.' });

  await page.goto(`/fluxo/mensagens/${daEmpresa.codigo}`);
  await escrever(page, 'Pergunta do Operador');
  await expect(page.getByTestId('mensagem').filter({ hasText: 'Pergunta do Operador' })).toBeVisible();

  await trocarPara(page, USUARIOS_E2E.fiscal);
  await page.goto(`/fluxo/mensagens/${daEmpresa.codigo}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Conversa da retirada' })).toBeVisible();
  const doFiscal = page.getByTestId('conversa-retirada');
  await expect(doFiscal.getByTestId('mensagem').filter({ hasText: 'Pergunta do Operador' })).toBeVisible();
  await expect(doFiscal.getByText(/Só leitura/)).toBeVisible();
  await expect(page.getByLabel('Mensagem', { exact: true })).toHaveCount(0);
  await semRolagemLateral(page);
});
