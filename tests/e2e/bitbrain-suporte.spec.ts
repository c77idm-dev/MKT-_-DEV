/**
 * (extra, E39) Suporte pelo Bitbrain, no celular e no computador. O Bitbrain falso guarda os pedidos em memória no processo do
 * servidor; cada teste usa um `bitbrain_id` novo para começar sem pedidos.
 */
import { randomInt } from 'node:crypto';
import { expect, test, type Locator } from '@playwright/test';
import { eq } from 'drizzle-orm';
import { usuarios } from '../../src/db/schema';
import { esquemaConversa } from '../../src/modules/suporte/contrato';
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

/**
 * (extra, E41) Cola um print na caixa: um PNG feito no navegador, dentro de um `paste` com `DataTransfer` (como o Ctrl+V de
 * um print). Com `faixaDeRuido`, o topo do print é ruído (não comprime), para o PNG passar de 5 MB como um print 4K pesado.
 * Devolve o tamanho do PNG colado.
 */
async function colarPrint(caixa: Locator, o: { largura: number; altura: number; faixaDeRuido?: boolean }): Promise<number> {
  return caixa.evaluate(async (el, o) => {
    const canvas = Object.assign(document.createElement('canvas'), { width: o.largura, height: o.altura });
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#eef2f5';
    ctx.fillRect(0, 0, o.largura, o.altura);
    ctx.fillStyle = '#c97a2e';
    ctx.fillRect(40, o.altura / 2, o.largura / 2, 80);
    ctx.fillStyle = '#222222';
    ctx.font = '32px sans-serif';
    ctx.fillText('A Bancada travou', 60, o.altura / 2 + 140);
    if (o.faixaDeRuido) {
      const faixa = ctx.createImageData(o.largura, Math.round(o.altura * 0.3));
      const px = new Uint32Array(faixa.data.buffer);
      for (let i = 0; i < px.length; i++) px[i] = (Math.random() * 0xffffff) | 0xff000000;
      ctx.putImageData(faixa, 0, 0);
    }
    const png = await new Promise<Blob>((ok, falha) => canvas.toBlob((b) => (b ? ok(b) : falha(new Error('toBlob falhou'))), 'image/png'));
    const dados = new DataTransfer();
    dados.items.add(new File([png], 'image.png', { type: 'image/png' }));
    (el as HTMLElement).focus();
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dados, bubbles: true, cancelable: true }));
    return png.size;
  }, o);
}

test('cola um print com Ctrl+V: vira anexo no novo pedido e na conversa, e o print 4K pesado sai reduzido (extra, E41)', async ({ page }, testInfo) => {
  await gestorComBitbrain();
  await entrarComo(page, USUARIOS_E2E.gestor);

  // Novo pedido: o print colado aparece na prévia, o texto fica e o envio leva a foto.
  await page.goto('/suporte/novo');
  const campo = page.getByLabel('Seu pedido');
  await aguardarHidratacao(campo);
  await expect(campo).toHaveAttribute('placeholder', 'Escreva seu pedido. Pode colar um print aqui (Ctrl+V).');
  await page.getByText('Problema', { exact: true }).click();
  await campo.fill('A Bancada travou na leitura');
  await colarPrint(campo, { largura: 1366, altura: 768 });
  await expect(page.getByRole('img', { name: 'Foto 1' })).toBeVisible({ timeout: 30_000 });
  await expect(campo).toHaveValue('A Bancada travou na leitura');
  if (ehCelular(testInfo)) await semRolagemLateral(page);
  await page.getByRole('button', { name: 'Enviar' }).click();
  await expect(page).toHaveURL(/\/suporte\/\d+$/, { timeout: 60_000 });
  const conversa = page.getByTestId('conversa-suporte');
  await expect(conversa.getByText('Problema · A Bancada travou na leitura')).toBeVisible();
  await expect(conversa.getByTestId('mensagem').first().getByRole('img')).toBeVisible();

  // Na conversa: um print 4K de mais de 5 MB também vira anexo; sai do aparelho reduzido e o suporte aceita.
  const resposta = page.getByLabel('Sua mensagem');
  await aguardarHidratacao(resposta);
  await expect(resposta).toHaveAttribute('placeholder', 'Escreva sua mensagem. Pode colar um print aqui (Ctrl+V).');
  await resposta.fill('Segue o print da tela inteira');
  const tamanhoDoPng = await colarPrint(resposta, { largura: 3840, altura: 2160, faixaDeRuido: true });
  expect(tamanhoDoPng, 'o PNG colado passa de 5 MB').toBeGreaterThan(5 * 1024 * 1024);
  await expect(conversa.getByRole('img', { name: 'Foto 1' })).toBeVisible({ timeout: 30_000 });
  const rotaMensagens = /\/api\/suporte\/pedidos\/\d+\/mensagens$/;
  const envio = page.waitForResponse((r) => rotaMensagens.test(r.url()) && r.request().method() === 'POST');
  // A conversa que a tela recarrega depois do envio (uma consulta a mais daria 429: o limite é de 60 por minuto por pessoa).
  const recarga = page.waitForResponse(async (r) => {
    if (!rotaMensagens.test(r.url()) || r.request().method() !== 'GET' || !r.ok()) return false;
    const c = esquemaConversa.safeParse(await r.json().catch(() => null));
    return c.success && c.data.mensagens.some((m) => m.texto === 'Segue o print da tela inteira');
  });
  await page.getByRole('button', { name: 'Enviar' }).click();
  expect((await envio).status()).toBe(201);
  const balao = conversa.getByTestId('mensagem').filter({ hasText: 'Segue o print da tela inteira' });
  await expect(balao.getByRole('img')).toBeVisible({ timeout: 30_000 });
  await expect(conversa.getByRole('img', { name: 'Foto 1' })).toHaveCount(0);

  // O que chegou ao suporte (o Bitbrain falso guarda o tamanho do anexo): um JPEG bem abaixo de 5 MB.
  const lida = esquemaConversa.parse(await (await recarga).json());
  const [anexo] = lida.mensagens.find((m) => m.texto === 'Segue o print da tela inteira')!.anexos;
  expect(anexo.tipo).toBe('image/jpeg');
  expect(anexo.tamanho, 'o print 4K sai reduzido do aparelho').toBeLessThan(2 * 1024 * 1024);
  testInfo.annotations.push({ type: 'print colado', description: `PNG ${tamanhoDoPng} bytes; chegou ao suporte um JPEG de ${anexo.tamanho} bytes` });
});

test('quem entrou com a senha (sem conta do Bitbrain) vê "Entre pelo Bitbrain para falar com o suporte."', async ({ page }) => {
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto('/suporte');
  await expect(page.getByText('Entre pelo Bitbrain para falar com o suporte.')).toBeVisible();
  await expect(page.getByRole('link', { name: '+ Novo pedido' })).toHaveCount(0);
});
