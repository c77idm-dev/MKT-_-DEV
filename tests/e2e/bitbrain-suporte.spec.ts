/**
 * (extra, E39) Suporte pelo Bitbrain, no celular e no computador. O Bitbrain falso guarda os pedidos em memória no processo do
 * servidor; cada teste usa um `bitbrain_id` novo para começar sem pedidos.
 */
import { randomInt } from 'node:crypto';
import { expect, test, type Locator } from '@playwright/test';
import { eq } from 'drizzle-orm';
import { usuarios } from '../../src/db/schema';
import { criarDevolucaoTeste, criarEmpresaTeste, empresaPadraoTeste } from '../helpers/fabricas';
import { aguardarHidratacao, comBanco, ehCelular, entrarComo, semRolagemLateral, usuarioPorEmail } from './apoio';
import { fotoDeTeste } from './apoio-conferencia';
import { USUARIOS_E2E } from './dados';

async function alturaMinima(locator: Locator, minimo = 44) {
  expect((await locator.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(minimo);
}

/** Liga o Gestor a um id do Bitbrain novo (como se tivesse entrado pelo passe). */
async function gestorComBitbrain(): Promise<string> {
  const id = String(randomInt(100_000_000, 999_999_999));
  await comBanco((db) => db.update(usuarios).set({ bitbrainId: id }).where(eq(usuarios.email, USUARIOS_E2E.gestor.email)));
  return id;
}

async function novaDevolucao(): Promise<string> {
  return comBanco(async (db) => {
    const gestor = await usuarioPorEmail(db, USUARIOS_E2E.gestor.email);
    const d = await criarDevolucaoTeste(db, gestor, {}, await empresaPadraoTeste(db));
    return d.codigo;
  });
}

// Percorre seis telas e comprime uma foto no navegador: o prazo padrão de 30 s é curto, ainda mais no modo dev (E2E_DEV=1).
test.beforeEach(() => test.slow());

test.afterEach(async () => {
  await comBanco((db) => db.update(usuarios).set({ bitbrainId: null }));
});

test('Gestor pede ao suporte, vê a resposta no cabeçalho e abre um pedido pela aba do registro', async ({ page }, testInfo) => {
  await gestorComBitbrain();
  const codigo = await novaDevolucao();
  await entrarComo(page, USUARIOS_E2E.gestor);

  // Um pedido já respondido pelo suporte (o falso responde ao gatilho), sem abrir a conversa: conta como 1 resposta nova.
  const criado = await page.request.post('/api/suporte/pedidos', { multipart: { tipo: 'duvida', texto: 'Como exporto? #responder', de: '/suporte' } });
  expect(criado.status()).toBe(201);

  await page.goto('/suporte');
  await expect(page.getByRole('heading', { level: 1, name: 'Suporte' })).toBeVisible();
  const botaoCabecalho = page.getByRole('link', { name: 'Suporte, 1 resposta nova' });
  await expect(botaoCabecalho).toBeVisible();
  await alturaMinima(botaoCabecalho);
  await expect(page.getByText('1 nova', { exact: true })).toBeVisible();
  const novo = page.getByRole('link', { name: '+ Novo pedido' });
  await alturaMinima(novo);
  if (ehCelular(testInfo)) await semRolagemLateral(page);

  // Novo pedido: Melhoria, texto e uma foto; chega à conversa.
  await novo.click();
  await expect(page).toHaveURL(/\/suporte\/novo/);
  await expect(page.getByText('Não mande dados de cliente (nome, CPF, endereço, telefone). Se mandar print, corte essas partes.')).toBeVisible();
  const campo = page.getByLabel('Seu pedido');
  await aguardarHidratacao(campo);
  await page.getByText('Melhoria', { exact: true }).click();
  await campo.fill('Filtrar a lista por data de chegada');
  await page.locator('input[type=file]').setInputFiles(await fotoDeTeste('tela.jpg'));
  await expect(page.getByRole('img', { name: 'Foto 1' })).toBeVisible({ timeout: 30_000 });
  const enviar = page.getByRole('button', { name: 'Enviar' });
  await alturaMinima(enviar);
  await enviar.click();
  await expect(page).toHaveURL(/\/suporte\/\d+$/, { timeout: 60_000 });
  const conversa = page.getByTestId('conversa-suporte');
  await expect(conversa.getByText('Melhoria · Filtrar a lista por data de chegada')).toBeVisible();
  await expect(conversa.getByTestId('mensagem').first().getByRole('img')).toBeVisible();
  if (ehCelular(testInfo)) await semRolagemLateral(page);

  // Pela aba "Suporte do sistema" da conversa da devolução: vazio, depois o pedido sobre o código.
  await page.goto(`/fluxo/mensagens/${codigo}`);
  const aba = page.getByRole('tab', { name: 'Suporte do sistema' });
  await aguardarHidratacao(aba);
  await alturaMinima(aba);
  await aba.click();
  await expect(page.getByText(`Nenhum pedido sobre ${codigo} ainda.`)).toBeVisible();
  await page.getByRole('link', { name: `Novo pedido sobre ${codigo}` }).click();
  await expect(page).toHaveURL(/\/suporte\/novo\?referencia=/);
  await expect(page.getByText(`Sobre ${codigo}`, { exact: true })).toBeVisible();
  await aguardarHidratacao(page.getByLabel('Seu pedido'));
  await page.getByText('Problema', { exact: true }).click();
  await page.getByLabel('Seu pedido').fill('A nota desta devolução não sai');
  await page.getByRole('button', { name: 'Enviar' }).click();
  await expect(page).toHaveURL(/\/suporte\/\d+$/, { timeout: 60_000 });
  await expect(page.getByTestId('conversa-suporte').getByText(`Aberto · ${codigo}`, { exact: true })).toBeVisible();

  await page.goto(`/fluxo/mensagens/${codigo}`);
  await aguardarHidratacao(page.getByRole('tab', { name: 'Suporte do sistema' }));
  await page.getByRole('tab', { name: 'Suporte do sistema' }).click();
  await expect(page.getByRole('link', { name: /Problema · A nota desta devolução não sai/ })).toBeVisible();
});

test('cabeçalho do Gestor em 320 e 360 px com Suporte (com número), Alertas e empresa: sem rolagem lateral e o "Sair" inteiro, sem nada por cima', async ({ page }) => {
  await gestorComBitbrain();
  // Com mais de uma empresa, a pílula vira o botão "Trocar de empresa" (como em produção).
  await comBanco(async (db) => {
    await empresaPadraoTeste(db);
    await criarEmpresaTeste(db, { nome: 'BIOCICLO E2E' });
  });
  await entrarComo(page, USUARIOS_E2E.gestor);
  const criado = await page.request.post('/api/suporte/pedidos', { multipart: { tipo: 'duvida', texto: 'Cabeçalho #responder', de: '/fluxo' } });
  expect(criado.status()).toBe(201);
  for (const largura of [320, 360]) {
    await page.setViewportSize({ width: largura, height: 780 });
    await page.goto('/fluxo');
    await expect(page.getByRole('link', { name: 'Suporte, 1 resposta nova' })).toBeVisible();
    const pilula = page.getByRole('button', { name: /Trocar de empresa/ });
    await expect(pilula).toBeVisible();
    const sair = page.getByRole('button', { name: 'Sair' });
    await aguardarHidratacao(sair);
    await semRolagemLateral(page);
    // O que a pílula mostra cabe nela (em 320 px a seta saía da borda e ficava embaixo do "Sair").
    const p = await pilula.evaluate((b) => ({ conteudo: b.scrollWidth, caixa: b.clientWidth }));
    expect(p.conteudo, `${largura} px: o conteúdo da pílula da empresa cabe nela`).toBeLessThanOrEqual(p.caixa);
    const caixa = (await sair.boundingBox())!;
    expect(caixa.x + caixa.width, `${largura} px: o "Sair" cabe na tela`).toBeLessThanOrEqual(largura);
    // As duas pontas do "Sair" recebem o toque dele (nada por cima, como a pílula da empresa).
    for (const x of [caixa.x + 3, caixa.x + caixa.width - 3]) {
      const noPonto = await page.evaluate((q) => { const el = document.elementFromPoint(q.x, q.y); const b = el ? el.closest('button') : null; return b ? (b.textContent || '').trim() : null; }, { x, y: caixa.y + caixa.height / 2 });
      expect(noPonto, `${largura} px: o toque na ponta do "Sair"`).toBe('Sair');
    }
    // A barra de baixo (fixa, fora da conta de rolagem da página): as 6 abas do Gestor cabem na tela.
    const abas = page.getByRole('navigation', { name: 'Seções' }).getByRole('link');
    await expect(abas).toHaveCount(6);
    for (const aba of await abas.all()) {
      const c = (await aba.boundingBox())!;
      const nome = await aba.getAttribute('aria-label');
      expect(c.x + c.width, `${largura} px: a aba "${nome}" cabe na tela`).toBeLessThanOrEqual(largura);
      // O rótulo curto não vaza da aba (com a fonte do celular, o vazamento alargava a barra para 374 px).
      const r = await aba.evaluate((a) => ({ conteudo: a.scrollWidth, caixa: a.clientWidth }));
      expect(r.conteudo, `${largura} px: o rótulo da aba "${nome}" cabe nela`).toBeLessThanOrEqual(r.caixa);
    }
  }
});

test('quem entrou com a senha (sem conta do Bitbrain) vê "Entre pelo Bitbrain para falar com o suporte."', async ({ page }) => {
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto('/suporte');
  await expect(page.getByText('Entre pelo Bitbrain para falar com o suporte.')).toBeVisible();
  await expect(page.getByRole('link', { name: '+ Novo pedido' })).toHaveCount(0);
});
