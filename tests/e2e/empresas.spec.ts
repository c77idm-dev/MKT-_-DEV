import { expect, test, type Locator, type Page } from '@playwright/test';
import { eq } from 'drizzle-orm';
import { devolucoes } from '../../src/db/schema';
import { criarDevolucaoV2 } from '../apoio-e34e/fabricas-v2';
import { criarContestacaoTeste } from '../helpers/fabricas-acabamento';
import { criarDevolucaoTeste, criarEmpresaTeste } from '../helpers/fabricas';
import { aguardarHidratacao, codigoUnico, comBanco, entrarComo, paginaNaoEncontrada, semRolagemLateral, usuarioPorEmail } from './apoio';
import { URL_E2E, USUARIOS_E2E } from './dados';

/**
 * (extra, E34, Frente E) Duas empresas, nada atravessa: Busca, lista da etapa, Apagadas, Volta ao armazém, Contestações e o
 * Corrigir (Mudar de empresa). A empresa ativa vem do cookie `empresa_ativa` (a pílula do cabeçalho, da Frente D, grava o
 * mesmo cookie). Cada teste cria os próprios dados; roda no computador e no celular (390×844).
 */

/**
 * O nome vem DEPOIS de "Empresa Teste" na ordem alfabética: sem cookie, a empresa ativa é a primeira por nome, e os outros
 * specs (que não escolhem empresa) continuam na empresa dos e2e.
 */
const EMPRESA_B = 'Zeta E2E B';

/** A empresa dos e2e (a mesma das fábricas) e a segunda empresa. */
async function empresas(): Promise<{ a: string; b: string }> {
  return comBanco(async (db) => ({ a: await criarEmpresaTeste(db), b: await criarEmpresaTeste(db, { nome: EMPRESA_B }) }));
}

async function ativar(page: Page, empresaId: string) {
  await page.context().addCookies([{ name: 'empresa_ativa', value: empresaId, url: URL_E2E }]);
}

/** Um par de devoluções espelhadas (mesma marca no pedido), uma em cada empresa. */
async function espelhadas(marca: string, a: string, b: string) {
  return comBanco(async (db) => {
    const gestor = await usuarioPorEmail(db, USUARIOS_E2E.gestor.email);
    const devA = await criarDevolucaoTeste(db, gestor, { pedido: `${marca}-A` }, a);
    const devB = await criarDevolucaoTeste(db, gestor, { pedido: `${marca}-B` }, b);
    return { devA, devB };
  });
}

test('Busca e lista da etapa: o Gestor vê só a empresa ativa; trocando a empresa, vê a outra', async ({ page }) => {
  const { a, b } = await empresas();
  const marca = codigoUnico('ESPELHO');
  const { devA, devB } = await espelhadas(marca, a, b);
  await entrarComo(page, USUARIOS_E2E.gestor);
  await ativar(page, a);
  await page.goto(`/fluxo/busca?pedido=${marca}`);
  await expect(page.getByText(devA.codigo)).toBeVisible();
  await expect(page.getByText(devB.codigo)).toHaveCount(0);
  await page.goto('/fluxo/etapa/1');
  await expect(page.getByText(devA.codigo)).toBeVisible();
  await expect(page.getByText(devB.codigo)).toHaveCount(0);
  await semRolagemLateral(page);
  await ativar(page, b);
  await page.goto(`/fluxo/busca?pedido=${marca}`);
  await expect(page.getByText(devB.codigo)).toBeVisible();
  await expect(page.getByText(devA.codigo)).toHaveCount(0);
});

test('Apagadas e Contestações: só as da empresa ativa', async ({ page }) => {
  const { a, b } = await empresas();
  const marca = codigoUnico('APAG');
  const { devA, devB } = await espelhadas(marca, a, b);
  const outras = await espelhadas(codigoUnico('CONT'), a, b);
  await comBanco(async (db) => {
    const gestor = await usuarioPorEmail(db, USUARIOS_E2E.gestor.email);
    for (const d of [devA, devB]) await db.update(devolucoes).set({ apagadaEm: new Date(), apagadaPor: gestor.id }).where(eq(devolucoes.id, d.id));
    for (const d of [outras.devA, outras.devB]) await criarContestacaoTeste(db, d.id, { status: 'AGUARDANDO_GESTOR', prazo: null });
  });
  await entrarComo(page, USUARIOS_E2E.gestor);
  await ativar(page, a);
  await page.goto('/fluxo/apagadas');
  await expect(page.getByText(devA.codigo)).toBeVisible();
  await expect(page.getByText(devB.codigo)).toHaveCount(0);
  await page.goto('/contestacoes');
  await expect(page.getByText(outras.devA.codigo)).toBeVisible();
  await expect(page.getByText(outras.devB.codigo)).toHaveCount(0);
  await semRolagemLateral(page);
});

test('Volta ao armazém: as unidades do Estoque Bom só da empresa ativa', async ({ page }) => {
  const { a, b } = await empresas();
  const skuA = codigoUnico('SKUA');
  const skuB = codigoUnico('SKUB');
  await comBanco(async (db) => {
    const gestor = await usuarioPorEmail(db, USUARIOS_E2E.gestor.email);
    await criarDevolucaoV2(db, { status: 'AGUARDANDO_NF', empresaId: a, criador: gestor, gestor, dados: { itens: [{ sku: skuA, quantidade: 1 }] } });
    await criarDevolucaoV2(db, { status: 'AGUARDANDO_NF', empresaId: b, criador: gestor, gestor, dados: { itens: [{ sku: skuB, quantidade: 1 }] } });
  });
  await entrarComo(page, USUARIOS_E2E.gestor);
  await ativar(page, a);
  await page.goto('/fluxo/estoque-bom');
  await expect(page.getByRole('heading', { name: skuA })).toBeVisible();
  await expect(page.getByRole('heading', { name: skuB })).toHaveCount(0);
  // A planilha baixada é da mesma empresa da tela.
  await expect(page.getByRole('link', { name: 'Baixar planilha' })).toHaveAttribute('href', new RegExp(`empresa=${a}`));
});

/** Abre o "Corrigir (Gestor) (extra)" (recolhido) depois da hidratação. */
async function abrirCorrigir(page: Page): Promise<Locator> {
  const bloco = page.locator('details', { hasText: 'Corrigir (Gestor) (extra)' });
  const resumo = bloco.locator('summary');
  await aguardarHidratacao(resumo);
  await resumo.click();
  await expect(bloco).toHaveAttribute('open', '');
  return bloco;
}

test('Corrigir: o Gestor muda a empresa; a tela avisa de quem é e troca a empresa ativa; o Operador da outra empresa não acha', async ({ page, browser }) => {
  const { a } = await empresas();
  const dev = await comBanco(async (db) => criarDevolucaoTeste(db, await usuarioPorEmail(db, USUARIOS_E2E.gestor.email), {}, a));
  await entrarComo(page, USUARIOS_E2E.gestor);
  await ativar(page, a);
  await page.goto(`/fluxo/devolucoes/${dev.codigo}`);
  const bloco = await abrirCorrigir(page);
  // O Corrigir tem outro "Motivo" (o do cancelar): o formulário certo é o do "Mudar de empresa".
  const mudar = bloco.getByRole('form', { name: 'Mudar de empresa (extra)' });
  await mudar.getByLabel('Nova empresa').selectOption({ label: EMPRESA_B });
  await mudar.getByLabel('Motivo').fill('Era da outra conta');
  await mudar.getByRole('button', { name: `Mudar para ${EMPRESA_B}` }).click();
  await expect(page).toHaveURL(`/fluxo/devolucoes/${dev.codigo}?ok=empresa_alterada`);
  const aviso = page.getByTestId('aviso-outra-empresa');
  await expect(aviso).toContainText(`Esta devolução é da empresa ${EMPRESA_B}`);
  await semRolagemLateral(page);
  const trocar = aviso.getByRole('button', { name: `Trocar para ${EMPRESA_B}` });
  expect((await trocar.boundingBox())?.height ?? 0, 'alvo de toque de 44 px').toBeGreaterThanOrEqual(44);
  await trocar.click();
  await expect(page).toHaveURL(`/fluxo/devolucoes/${dev.codigo}`);
  await expect(page.getByTestId('aviso-outra-empresa')).toHaveCount(0);

  // O Operador dos e2e só tem a empresa A: a devolução que foi para B é "não encontrada" para ele.
  const contexto = await browser.newContext();
  const operador = await contexto.newPage();
  await entrarComo(operador, USUARIOS_E2E.operador);
  await paginaNaoEncontrada(operador, `/fluxo/devolucoes/${dev.codigo}`);
  await contexto.close();
});

test('Configurações › Empresas: o Gestor cria uma empresa e libera para o Operador em Usuários', async ({ page }) => {
  // "Loja …" também vem depois de "Empresa Teste" (ver EMPRESA_B).
  const nome = codigoUnico('Loja ').slice(0, 40);
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto('/configuracoes/empresas');
  const nova = page.locator('form').filter({ has: page.getByRole('button', { name: 'Criar empresa' }) });
  await aguardarHidratacao(nova.getByRole('button', { name: 'Criar empresa' }));
  await nova.getByLabel('Nome').fill(nome);
  await nova.getByRole('button', { name: 'Criar empresa' }).click();
  await expect(page.getByText(`Empresa ${nome} criada.`)).toBeVisible();
  await expect(page.getByTestId(`empresa-${nome}`)).toBeVisible();
  await semRolagemLateral(page);

  await page.goto('/configuracoes/usuarios');
  const cartao = page.locator('li', { hasText: USUARIOS_E2E.operador.email });
  const caixa = cartao.getByRole('checkbox', { name: nome });
  await aguardarHidratacao(caixa);
  await caixa.check();
  await cartao.getByRole('button', { name: `Salvar empresas de ${USUARIOS_E2E.operador.nome}` }).click();
  await expect(cartao.getByText(`Empresas de ${USUARIOS_E2E.operador.nome} salvas.`)).toBeVisible();
  // Desfaz, para os outros testes continuarem com o Operador só na empresa dos e2e.
  await cartao.getByRole('checkbox', { name: nome }).uncheck();
  await cartao.getByRole('button', { name: `Salvar empresas de ${USUARIOS_E2E.operador.nome}` }).click();
  await expect(cartao.getByText(`Empresas de ${USUARIOS_E2E.operador.nome} salvas.`)).toBeVisible();
});
