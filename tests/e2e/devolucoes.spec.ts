import { expect, test, type Locator, type Page } from '@playwright/test';
import { eq } from 'drizzle-orm';
import { devolucoes } from '../../src/db/schema';
import { criarDevolucaoTeste, criarEmpresaTeste } from '../helpers/fabricas';
import {
  abrirBusca,
  abrirHistorico,
  aguardarHidratacao,
  codigoUnico,
  comBanco,
  ehCelular,
  entrarComo,
  fluxoV2,
  naFrente,
  paginaNaoEncontrada,
  semRolagemLateral,
  usuarioPorEmail,
} from './apoio';
import { USUARIOS_E2E } from './dados';

/**
 * (E34) Uma segunda empresa ativa, para o Corrigir mostrar o "Mudar de empresa (extra)" (só aparece com outra empresa para
 * onde mudar), como na produção e na bateria inteira. O nome vem depois de "Empresa Teste": a empresa ativa padrão não muda.
 */
const OUTRA_EMPRESA = 'Zeta E2E B';

async function devolucaoPendente(): Promise<string> {
  return comBanco(async (db) => {
    await criarEmpresaTeste(db, { nome: OUTRA_EMPRESA });
    const operador = await usuarioPorEmail(db, USUARIOS_E2E.operador.email);
    return (await criarDevolucaoTeste(db, operador, { rastreio: codigoUnico('PD') })).codigo;
  });
}

// (E29) Criar devolução e a Busca Avançada são do Gestor; o Operador só recebe e confere (bancada.spec.ts).
test('Gestor cadastra uma devolução à mão e acha pela Busca Avançada', async ({ page }) => {
  const pedido = codigoUnico('PED');
  const rastreio = codigoUnico('BR');
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto('/fluxo/etapa/1');
  await expect(page.getByRole('heading', { level: 1, name: 'Pedidos Pendentes de Chegada' })).toBeVisible();
  await semRolagemLateral(page);

  await page.getByRole('link', { name: 'Nova devolução' }).click();
  await page.getByLabel('Canal (obrigatório)').selectOption('SHOPEE');
  await page.getByLabel('Número do pedido (obrigatório)').fill(pedido);
  await page.getByLabel('Código de rastreamento').fill(rastreio.toLowerCase());
  await page.getByLabel('Transportadora').fill('Correios');
  await page.getByLabel('SKU do item 1').fill('fone-01');
  await page.getByLabel('quantidade do item 1').fill('2');
  await page.getByRole('button', { name: 'Adicionar item' }).click();
  await page.getByLabel('SKU do item 2').fill('CABO-02');
  await semRolagemLateral(page);
  await page.getByRole('button', { name: 'Cadastrar devolução' }).click();

  await expect(page).toHaveURL(/\/fluxo\/devolucoes\/DEV-\d{6}$/);
  const codigo = page.url().split('/').pop() ?? '';
  await expect(page.getByRole('heading', { level: 1, name: codigo })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Itens (3 unidades)' })).toBeVisible();
  // (extra, 08/12) O histórico começa recolhido: abre antes de olhar dentro.
  await abrirHistorico(page.getByTestId('secao-historico'));
  await expect(page.getByText('Devolução cadastrada')).toBeVisible();
  await expect(page.getByText(rastreio, { exact: true })).toBeVisible();
  await semRolagemLateral(page);
  // (E34) A devolução nasce no fluxo da chave FLUXO_DAS_NOVAS do servidor (sem a chave, 1; `npm run test:e2e:v2`, 2).
  const [{ fluxo }] = await comBanco((db) => db.select({ fluxo: devolucoes.fluxoVersao }).from(devolucoes).where(eq(devolucoes.codigo, codigo)));
  expect(fluxo).toBe(fluxoV2() ? 2 : 1);

  await page.goto('/fluxo/etapa/1');
  await abrirBusca(page);
  await page.getByRole('textbox', { name: 'Código de Rastreamento' }).fill(rastreio.slice(2).toLowerCase());
  await page.getByRole('button', { name: 'Buscar' }).click();
  await expect(page.getByRole('link', { name: new RegExp(codigo) })).toBeVisible();
  await expect(page.getByRole('link', { name: /^Remover filtro: Rastreio/ })).toBeVisible();

  await abrirBusca(page);
  await page.getByRole('textbox', { name: 'Código de Rastreamento' }).fill('');
  await page.getByRole('textbox', { name: 'Número do Pedido' }).fill(pedido);
  await page.getByRole('combobox', { name: 'Marketplace de Origem' }).selectOption('AMAZON');
  await page.getByRole('button', { name: 'Buscar' }).click();
  await expect(page.getByText('Nenhuma devolução encontrada.')).toBeVisible();
});

async function statusNoBanco(codigo: string): Promise<string | undefined> {
  return comBanco(async (db) => {
    const [linha] = await db.select({ status: devolucoes.status }).from(devolucoes).where(eq(devolucoes.codigo, codigo));
    return linha?.status;
  });
}

/**
 * Emenda E24: o cancelamento fica recolhido, fechado por padrão. (extra, E29) O bloco passou a ser o "Corrigir (Gestor)
 * (extra)", com o cancelamento por último.
 */
const NOME_BLOCO = 'Corrigir (Gestor) (extra)';
function blocoMaisAcoes(page: Page): Locator {
  return page.locator('details', { hasText: NOME_BLOCO });
}

/**
 * O "Motivo" do cancelamento. (E34) O Corrigir ganhou o "Mudar de empresa (extra)", que tem outro "Motivo": o campo certo
 * é o do formulário "Cancelar ou marcar como extraviada".
 */
function motivoDoCancelamento(page: Page): Locator {
  return page.getByRole('form', { name: 'Cancelar ou marcar como extraviada' }).getByLabel('Motivo');
}

function pergunta(codigo: string): string {
  return `Tem certeza? A ${codigo} sai da espera de chegada e isso não se desfaz pela tela.`;
}

/** E24: o "Sim" só envia depois de a pergunta ficar 0,7 s na tela (TRAVA_CONFIRMACAO_MS, em AcoesGestor.tsx). */
const TRAVA_CONFIRMACAO_MS = 700;

/** Quem lê a pergunta leva mais tempo que a trava do toque duplo; antes do "Sim", o teste espera esse tempo. */
async function lerPergunta(page: Page) {
  await page.waitForTimeout(TRAVA_CONFIRMACAO_MS + 100);
}

/** Conta os envios de Server Action (POST com o cabeçalho Next-Action) que a página faz daqui em diante. */
function contarEnvios(page: Page): () => number {
  let envios = 0;
  page.on('request', (pedido) => {
    if (pedido.method() === 'POST' && pedido.headers()['next-action']) envios += 1;
  });
  return () => envios;
}

/** Gestor no detalhe, com o "Corrigir (Gestor) (extra)" aberto, "Cancelada" escolhida e o motivo escrito. */
async function prepararCancelamento(page: Page, codigo: string): Promise<Locator> {
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto(`/fluxo/devolucoes/${codigo}`);
  const bloco = blocoMaisAcoes(page);
  await bloco.getByText(NOME_BLOCO).click();
  await aguardarHidratacao(bloco.getByRole('button', { name: 'Escolha uma opção' }));
  await page.getByRole('radio', { name: 'Cancelada' }).check();
  await motivoDoCancelamento(page).fill('Toque sem querer');
  return bloco;
}

/** Nada saiu: a pergunta segue na tela, nenhum envio partiu e a devolução continua pendente de chegada. */
async function nadaEnviado(page: Page, bloco: Locator, codigo: string, envios: () => number) {
  // Um envio indevido parte logo depois do toque; meio segundo basta para ele aparecer.
  await page.waitForTimeout(500);
  expect(envios(), 'nenhuma Server Action enviada').toBe(0);
  await expect(bloco.getByText(pergunta(codigo))).toBeVisible();
  await expect(bloco.getByRole('button', { name: 'Sim, cancelar devolução' })).toBeEnabled();
  expect(await statusNoBanco(codigo)).toBe('PENDENTE_CHEGADA');
}

/** O ponto (x, y) da tela cai dentro do elemento. */
async function cobre(elemento: Locator, x: number, y: number): Promise<boolean> {
  return elemento.evaluate((el, [px, py]) => el.contains(document.elementFromPoint(px, py)), [x, y] as const);
}

test('gestor cancela uma devolução pendente no "Corrigir (Gestor) (extra)", confirma, e o histórico mostra o motivo', async ({ page }) => {
  const codigo = await devolucaoPendente();
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto(`/fluxo/devolucoes/${codigo}`);
  const bloco = blocoMaisAcoes(page);
  const resumo = bloco.getByText(NOME_BLOCO);

  // Fechado por padrão: nada do cancelamento à vista, e o resumo é um alvo de toque de 44 px ou mais.
  await expect(resumo).toBeVisible();
  await expect(bloco).not.toHaveAttribute('open');
  await expect(page.getByRole('radio', { name: 'Cancelada' })).toBeHidden();
  await expect(page.getByRole('button', { name: /^(Escolha uma opção|Cancelar devolução|Registrar)$/ })).toBeHidden();
  expect((await resumo.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await semRolagemLateral(page);

  await resumo.click();
  await expect(bloco).toHaveAttribute('open', '');
  await expect(bloco.getByRole('heading', { name: 'Cancelar ou marcar como extraviada' })).toBeVisible();
  await expect(bloco.getByText(/Quem registra a chegada é o Operador, ao receber o pacote na Bancada\. \(extra\)/)).toBeVisible();
  // (E36) A tela do Gestor é só gestão: o aviso não leva mais à Bancada.
  await expect(bloco.locator('a[href="/bancada"]')).toHaveCount(0);
  // Nenhuma opção marcada; o botão é neutro até a escolha e, sem ela, avisa em português.
  await expect(page.getByRole('radio', { name: 'Cancelada' })).not.toBeChecked();
  await expect(page.getByRole('radio', { name: 'Extraviada' })).not.toBeChecked();
  const escolha = bloco.getByRole('button', { name: 'Escolha uma opção' });
  await aguardarHidratacao(escolha);
  await motivoDoCancelamento(page).fill('Cliente desistiu da devolução');
  await escolha.click();
  await expect(bloco.getByRole('alert')).toHaveText('Escolha se a devolução foi cancelada ou extraviada.');
  await expect(page.getByRole('radio', { name: 'Cancelada' })).toBeFocused();

  await page.getByRole('radio', { name: 'Cancelada' }).check();
  await expect(bloco.getByRole('alert')).toHaveCount(0);
  await bloco.getByRole('button', { name: 'Cancelar devolução' }).click();
  // O 1º toque só pergunta (com o foco na pergunta); nada mudou ainda.
  await expect(bloco.getByText(pergunta(codigo))).toBeFocused();
  const sim = bloco.getByRole('button', { name: 'Sim, cancelar devolução' });
  await naFrente(sim);
  await semRolagemLateral(page);
  const alturas = await bloco
    .locator(':is(summary, label:has(input[type="radio"]), a, button):visible')
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
  for (const altura of alturas) expect(altura, 'alvo de toque de 44 px ou mais').toBeGreaterThanOrEqual(44);
  expect(await statusNoBanco(codigo)).toBe('PENDENTE_CHEGADA');

  await lerPergunta(page);
  await sim.click();
  await expect(page.getByRole('status')).toHaveText('Devolução cancelada.');
  await expect(page.getByRole('status')).toBeFocused();
  await expect(page.getByRole('link', { name: '← Fluxo' })).toBeVisible();
  // (extra, 08/12) O histórico começa recolhido: abre antes de olhar dentro.
  await abrirHistorico(page.getByTestId('secao-historico'));
  await expect(page.getByText('Pendente de chegada → Cancelada')).toBeVisible();
  await expect(page.getByText('Motivo: Cliente desistiu da devolução')).toBeVisible();
  // Cancelada, o bloco do cancelamento some (o Corrigir continua, com o que vale para a cancelada).
  await expect(page.getByRole('heading', { name: 'Cancelar ou marcar como extraviada' })).toHaveCount(0);
  expect(await statusNoBanco(codigo)).toBe('CANCELADA');
});

test('gestor marca como extraviada: "Voltar" não envia, e só o "Sim" muda o status', async ({ page }) => {
  const codigo = await devolucaoPendente();
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto(`/fluxo/devolucoes/${codigo}`);
  const bloco = blocoMaisAcoes(page);
  await bloco.getByText(NOME_BLOCO).click();
  await aguardarHidratacao(bloco.getByRole('button', { name: 'Escolha uma opção' }));
  await page.getByRole('radio', { name: 'Extraviada' }).check();
  await motivoDoCancelamento(page).fill('Correios confirmaram o extravio');
  const marcar = bloco.getByRole('button', { name: 'Marcar como extraviada' });
  await marcar.click();
  await expect(bloco.getByText(pergunta(codigo))).toBeFocused();

  await bloco.getByRole('button', { name: 'Voltar' }).click();
  await expect(bloco.getByRole('button', { name: 'Sim, marcar como extraviada' })).toHaveCount(0);
  await expect(marcar).toBeFocused();
  expect(await statusNoBanco(codigo)).toBe('PENDENTE_CHEGADA');

  await marcar.click();
  await lerPergunta(page);
  await bloco.getByRole('button', { name: 'Sim, marcar como extraviada' }).click();
  await expect(page.getByRole('status')).toHaveText('Devolução marcada como extraviada.');
  // (extra, 08/12) O histórico começa recolhido: abre antes de olhar dentro.
  await abrirHistorico(page.getByTestId('secao-historico'));
  await expect(page.getByText('Pendente de chegada → Extraviada')).toBeVisible();
  await expect(page.getByText('Motivo: Correios confirmaram o extravio')).toBeVisible();
  await semRolagemLateral(page);
  expect(await statusNoBanco(codigo)).toBe('EXTRAVIADA');
});

test('celular: um toque duplo no "Cancelar devolução" só abre a pergunta, e o 2º toque, no "Sim", não cancela (E24)', async ({
  page,
}, testInfo) => {
  test.skip(!ehCelular(testInfo), 'toque na tela; o computador tem o teste do clique duplo');
  const codigo = await devolucaoPendente();
  const bloco = await prepararCancelamento(page, codigo);
  // O bloco é o último da página. Rolada até o fim, o rodapé preso cresce para cima quando a pergunta abre,
  // e o "Sim" passa a cobrir o alto do botão do 1º passo.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const caixa = await bloco.getByRole('button', { name: 'Cancelar devolução' }).boundingBox();
  if (!caixa) throw new Error('o botão "Cancelar devolução" não está na tela');
  const x = caixa.x + caixa.width / 2;
  const y = caixa.y + 4;
  const envios = contarEnvios(page);

  await page.touchscreen.tap(x, y);
  const sim = bloco.getByRole('button', { name: 'Sim, cancelar devolução' });
  await expect(sim).toBeVisible();
  // O caso de 23/11: o 2º toque, no mesmo ponto, cai no "Sim".
  expect(await cobre(sim, x, y), 'o 2º toque cai no "Sim"').toBe(true);
  await page.touchscreen.tap(x, y);
  await nadaEnviado(page, bloco, codigo, envios);
});

test('computador: um clique duplo no "Cancelar devolução" só abre a pergunta, e o 2º clique, no "Sim", não cancela (E24)', async ({
  page,
}, testInfo) => {
  test.skip(ehCelular(testInfo), 'mouse; o celular tem o teste do toque duplo');
  const codigo = await devolucaoPendente();
  const bloco = await prepararCancelamento(page, codigo);
  const botao = bloco.getByRole('button', { name: 'Cancelar devolução' });
  await botao.scrollIntoViewIfNeeded();
  const caixa = await botao.boundingBox();
  if (!caixa) throw new Error('o botão "Cancelar devolução" não está na tela');
  // No computador, o "Sim" aparece cobrindo a parte de baixo do botão do 1º passo.
  const x = caixa.x + caixa.width / 2;
  const y = caixa.y + caixa.height - 3;
  const envios = contarEnvios(page);

  await page.mouse.dblclick(x, y);
  await nadaEnviado(page, bloco, codigo, envios);
  expect(await cobre(bloco.getByRole('button', { name: 'Sim, cancelar devolução' }), x, y), 'o 2º clique caiu no "Sim"').toBe(
    true,
  );
});

test('computador: Enter numa opção, com a pergunta aberta, não cancela (o "Sim" é o botão padrão do formulário) (E24)', async ({
  page,
}, testInfo) => {
  test.skip(ehCelular(testInfo), 'teclado do computador');
  const codigo = await devolucaoPendente();
  const bloco = await prepararCancelamento(page, codigo);
  await bloco.getByRole('button', { name: 'Cancelar devolução' }).click();
  await expect(bloco.getByText(pergunta(codigo))).toBeFocused();
  // Passada a trava do toque duplo, só a regra do Enter segura o envio.
  await lerPergunta(page);
  const envios = contarEnvios(page);

  const cancelada = page.getByRole('radio', { name: 'Cancelada' });
  await cancelada.focus();
  await expect(cancelada).toBeChecked();
  await page.keyboard.press('Enter');
  await nadaEnviado(page, bloco, codigo, envios);
});

test('o Operador vê o detalhe da pendente sem o "Corrigir (Gestor) (extra)"', async ({ page }) => {
  const codigo = await devolucaoPendente();
  await entrarComo(page, USUARIOS_E2E.operador);
  await page.goto(`/fluxo/devolucoes/${codigo}`);
  await expect(page.getByRole('heading', { level: 1, name: codigo })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Histórico' })).toBeVisible();
  await expect(page.getByText(NOME_BLOCO)).toHaveCount(0);
  await expect(page.getByRole('radio', { name: 'Cancelada' })).toHaveCount(0);
});

test('o Fiscal vê o detalhe, sem as ações do Gestor, e não cadastra devolução (HTTP 404)', async ({ page }) => {
  const codigo = await devolucaoPendente();
  await entrarComo(page, USUARIOS_E2E.fiscal);
  await page.goto(`/fluxo/devolucoes/${codigo}`);
  await expect(page.getByRole('heading', { level: 1, name: codigo })).toBeVisible();
  await expect(page.getByText(NOME_BLOCO)).toHaveCount(0);
  await expect(page.getByRole('radio', { name: 'Cancelada' })).toHaveCount(0);
  await paginaNaoEncontrada(page, '/fluxo/devolucoes/nova');
});

test.describe('mobile-first (celular)', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(!ehCelular(testInfo), 'só vale no celular (390×844)');
  });

  test('lista da etapa: Filtros recolhe a busca, a etiqueta remove o filtro e o resultado é em cartões', async ({ page }) => {
    const rastreio = codigoUnico('MB');
    await comBanco(async (db) => {
      const operador = await usuarioPorEmail(db, USUARIOS_E2E.operador.email);
      await criarDevolucaoTeste(db, operador, { rastreio });
    });
    await entrarComo(page, USUARIOS_E2E.gestor);
    await page.goto('/fluxo/etapa/1');

    const filtros = page.getByRole('button', { name: /^Filtros/ });
    const campo = page.getByRole('textbox', { name: 'Código de Rastreamento' });
    await expect(filtros).toBeVisible();
    await expect(filtros).toHaveAttribute('aria-expanded', 'false');
    await expect(campo).toBeHidden();
    await filtros.click();
    await expect(filtros).toHaveAttribute('aria-expanded', 'true');
    await expect(campo).toBeVisible();

    await campo.fill(rastreio.toLowerCase());
    await page.getByRole('button', { name: 'Buscar' }).click();
    const etiqueta = page.getByRole('link', { name: /^Remover filtro: Rastreio/ });
    await expect(etiqueta).toBeVisible();
    await expect(page.getByRole('list').getByRole('link').first()).toBeVisible();
    await expect(page.getByRole('list').getByRole('link', { name: /DEV-\d{6}/ }).first()).toBeVisible();
    await semRolagemLateral(page);

    await etiqueta.click();
    await expect(page).not.toHaveURL(/rastreio=/);
    await expect(page.getByRole('link', { name: /^Remover filtro:/ })).toHaveCount(0);
    await semRolagemLateral(page);
  });

  test('nova devolução: uma coluna, botão no rodapé fixo à vista e erro com foco', async ({ page }) => {
    await entrarComo(page, USUARIOS_E2E.gestor);
    await page.goto('/fluxo/devolucoes/nova');
    const enviar = page.getByRole('button', { name: 'Cadastrar devolução' });
    await naFrente(enviar);
    await semRolagemLateral(page);

    const esquerdas = await page
      .locator('form input[name="pedido"], form input[name="rastreio"], form select[name="canal"]')
      .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().left)));
    expect(new Set(esquerdas).size, 'os campos ficam na mesma coluna').toBe(1);
    const alturas = await page
      .locator('form:has(button:text-is("Cadastrar devolução")) :is(input, select, button):visible')
      .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
    for (const altura of alturas) expect(altura).toBeGreaterThanOrEqual(44);

    // Itens sem SKU: o servidor recusa e a caixa de erros recebe o foco.
    await page.getByLabel('Canal (obrigatório)').selectOption('SHOPEE');
    await page.getByLabel('Número do pedido (obrigatório)').fill(codigoUnico('ERR'));
    await enviar.click();
    const erro = page.locator('#erros-formulario');
    await expect(erro).toContainText('Informe pelo menos um item');
    await expect(erro).toBeFocused();
    await naFrente(enviar);
  });
});

test('a etapa 6 não existe (HTTP 404) e a etapa 5 mostra a lista de lotes', async ({ page }) => {
  await entrarComo(page, USUARIOS_E2E.gestor);
  await paginaNaoEncontrada(page, '/fluxo/etapa/6');
  await page.goto('/fluxo/etapa/5');
  await expect(page.getByRole('heading', { name: 'Agrupamento por Fornecedor (Remessas)', level: 1 })).toBeVisible();
  await semRolagemLateral(page);
});
