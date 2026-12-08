import { expect, test, type Page } from '@playwright/test';
import { eq } from 'drizzle-orm';
import { itensRetiradaFull, retiradasFull } from '../../src/db/schema';
import { decidirAnaliseRetirada } from '../../src/modules/analise/retiradas';
import { empresaPadraoTeste } from '../helpers/fabricas';
import { criarRetiradaV2 } from '../helpers/fabricas-retiradas';
import { abrirHistorico, aguardarHidratacao, comBanco, ehCelular, entrarComo, semRolagemLateral, usuarioPorEmail } from './apoio';
import { USUARIOS_E2E } from './dados';

/**
 * (extra, E35, Frente B) A Retirada do Full do fluxo 2 na análise do Gestor (/fluxo/analise): a RF na fila com o selo, o
 * painel com a etiqueta e as 12 fotos de cada item, a decisão (todos e por item), a correção, "Manter a decisão", o Histórico
 * e a visão do Fiscal. Cada teste cria as próprias retiradas direto no banco (fábrica da Frente 0, fluxo 2 sem depender da chave).
 */

type Estado = 'AGUARDANDO_ANALISE' | 'AGUARDANDO_GUARDAR';

async function criar(situacao: Estado, extra: { editada?: boolean } = {}) {
  return comBanco(async (db) => {
    const operador = await usuarioPorEmail(db, USUARIOS_E2E.operador.email);
    const gestor = await usuarioPorEmail(db, USUARIOS_E2E.gestor.email);
    const empresaId = await empresaPadraoTeste(db);
    const r = await criarRetiradaV2(db, operador, { situacao, empresaId, operador, gestor });
    if (extra.editada) await db.update(retiradasFull).set({ editadaAposDecisaoEm: new Date(), dadosVersao: 2 }).where(eq(retiradasFull.id, r.id));
    return { ...r, empresaId };
  });
}

async function linha(id: string) {
  return comBanco(async (db) => {
    const [r] = await db.select().from(retiradasFull).where(eq(retiradasFull.id, id));
    const itens = await db.select().from(itensRetiradaFull).where(eq(itensRetiradaFull.retiradaId, id)).orderBy(itensRetiradaFull.criadoEm, itensRetiradaFull.id);
    return { ...r, itens };
  });
}

/** O link da RF na fila (tabela no computador, cartão no celular: o nome começa pelo código). */
function linkDaFila(page: Page, regiao: RegExp, codigo: string) {
  return page.getByRole('region', { name: regiao }).getByRole('link', { name: new RegExp(`^${codigo}\\b`) }).locator('visible=true').first();
}

async function abrirPainel(page: Page, empresaId: string, codigo: string) {
  await page.goto(`/fluxo/analise?empresa=${empresaId}`);
  await expect(page.getByRole('heading', { level: 1, name: /Análise: Estoque Bom ou Estoque Problema/ })).toBeVisible();
  await page.getByRole('link', { name: new RegExp(`^${codigo}\\b`) }).locator('visible=true').first().click();
  await expect(page).toHaveURL(new RegExp(`codigo=${codigo}`));
  const painel = page.getByRole('complementary', { name: `Decisão da ${codigo}` });
  await expect(painel.getByTestId('secao-analise-retirada')).toBeVisible();
  return painel;
}

test.beforeEach(async ({ page }) => {
  await entrarComo(page, USUARIOS_E2E.gestor);
});

test('a RF aparece em "Para decidir" com o selo; o Gestor vê as fotos, decide todos no Bom e ajusta um item para o Problema', async ({ page }) => {
  const r = await criar('AGUARDANDO_ANALISE');
  await page.goto(`/fluxo/analise?empresa=${r.empresaId}`);
  const paraDecidir = page.getByRole('region', { name: /Para decidir/ });
  await expect(linkDaFila(page, /Para decidir/, r.codigo)).toBeVisible();
  await expect(paraDecidir.getByText('Retirada do Full').locator('visible=true').first()).toBeVisible();
  await semRolagemLateral(page);

  const painel = await abrirPainel(page, r.empresaId, r.codigo);
  await expect(painel.getByRole('heading', { name: 'Etiqueta da retirada' })).toBeVisible();
  await expect(painel.getByRole('link', { name: 'Ampliar a foto Etiqueta da retirada' })).toBeVisible();
  await expect(painel.getByRole('heading', { name: 'Item 1 (EAN 7890000000011)' })).toBeVisible();
  await expect(painel.getByRole('heading', { name: 'Item 2 (EAN 7890000000028)' })).toBeVisible();
  await expect(painel.getByText('12/12 fotos prontas.')).toHaveCount(2);
  await expect(painel.getByRole('link', { name: 'Ampliar a foto Etiq. 1' })).toHaveCount(2);
  await semRolagemLateral(page);

  const todosBom = painel.getByRole('button', { name: 'Todos para o Estoque Bom' });
  await aguardarHidratacao(todosBom);
  expect((await todosBom.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await painel.getByLabel('Observação (opcional)').fill('Caixas lacradas.');
  await todosBom.click();
  await expect(painel.getByRole('status').filter({ hasText: 'Decisão salva' })).toBeVisible();
  await expect(painel.getByTestId('decisao-atual')).toContainText('Estoque Bom');
  await expect(painel.getByTestId('decisao-atual')).toContainText('Caixas lacradas.');
  let banco = await linha(r.id);
  expect(banco).toMatchObject({ situacao: 'AGUARDANDO_GUARDAR', decisaoVersao: 1, analiseObservacao: 'Caixas lacradas.' });
  expect(banco.itens.map((i) => i.destino)).toEqual(['BOM', 'BOM']);
  await expect(linkDaFila(page, /Decididas, aguardando o Operador guardar/, r.codigo)).toBeVisible();

  // Mudar a decisão: o item 2 vai para o Problema (mista).
  const ajustar = painel.getByText('Ajustar por item');
  await aguardarHidratacao(ajustar);
  await ajustar.click();
  const item2 = painel.getByRole('group', { name: /^Item 2 \(EAN 7890000000028\)/ });
  await item2.getByLabel('Problema', { exact: true }).check();
  await item2.getByLabel('Motivo (se Problema)').selectOption({ label: 'Usado' });
  await painel.getByRole('button', { name: 'Salvar a decisão por item' }).click();
  await expect(painel.getByTestId('decisao-atual')).toContainText('Mista');
  banco = await linha(r.id);
  expect(banco).toMatchObject({ situacao: 'AGUARDANDO_GUARDAR', decisaoVersao: 2 });
  expect(banco.itens.map((i) => [i.destino, i.motivo])).toEqual([
    ['BOM', null],
    ['PROBLEMA', 'USADO'],
  ]);
  // A linha do tempo da retirada no painel.
  // (extra, 08/12) O histórico começa recolhido: abre antes de olhar dentro.
  const historico = await abrirHistorico(painel.getByTestId('secao-historico-retirada'));
  await expect(historico.getByText('Gestor mudou a decisão da retirada')).toBeVisible();
  await expect(historico.getByText('Gestor decidiu o estoque dos itens da retirada')).toBeVisible();
  await semRolagemLateral(page);
});

test('todos para o Estoque Problema pede o motivo', async ({ page }) => {
  const r = await criar('AGUARDANDO_ANALISE');
  const painel = await abrirPainel(page, r.empresaId, r.codigo);
  const problema = painel.getByRole('button', { name: 'Todos para o Estoque Problema' });
  await aguardarHidratacao(problema);
  await problema.click();
  await painel.getByLabel('Motivo do Estoque Problema').selectOption({ label: 'Avariado' });
  await painel.getByRole('button', { name: 'Confirmar Estoque Problema' }).click();
  await expect(painel.getByTestId('decisao-atual')).toContainText('Estoque Problema');
  const banco = await linha(r.id);
  expect(banco.itens.map((i) => [i.destino, i.motivo])).toEqual([
    ['PROBLEMA', 'AVARIADO'],
    ['PROBLEMA', 'AVARIADO'],
  ]);
});

test('pedir correção devolve a retirada ao Operador com as fotos para refazer', async ({ page }, testInfo) => {
  test.skip(ehCelular(testInfo), 'a análise é do computador; o celular cobre a fila e a decisão');
  const r = await criar('AGUARDANDO_ANALISE');
  const painel = await abrirPainel(page, r.empresaId, r.codigo);
  const resumo = painel.getByText('Pedir correção ao Operador');
  await aguardarHidratacao(resumo);
  await resumo.click();
  await painel.getByLabel('O que o Operador precisa corrigir').fill('A etiqueta está desfocada.');
  await painel.getByRole('checkbox', { name: 'Etiqueta da retirada' }).check();
  await painel.getByRole('checkbox', { name: 'Etiq. 2 do Item 1 (EAN 7890000000011)' }).check();
  await painel.getByRole('button', { name: 'Devolver ao Operador' }).click();
  await expect(painel.getByText('Correção pedida ao Operador: A etiqueta está desfocada.')).toBeVisible();
  const banco = await linha(r.id);
  expect(banco).toMatchObject({ situacao: 'ABERTA', correcaoPedidaMotivo: 'A etiqueta está desfocada.' });
  await expect(linkDaFila(page, /Para decidir/, r.codigo)).toHaveCount(0);
});

test('Revisar: o Operador refez foto depois da decisão e o Gestor mantém a decisão', async ({ page }) => {
  const r = await criar('AGUARDANDO_GUARDAR', { editada: true });
  await page.goto(`/fluxo/analise?empresa=${r.empresaId}`);
  await expect(linkDaFila(page, /Revisar: o Operador editou depois da decisão/, r.codigo)).toBeVisible();
  const painel = await abrirPainel(page, r.empresaId, r.codigo);
  await expect(painel.getByText('Fotos refeitas pelo Operador')).toBeVisible();
  const manter = painel.getByRole('button', { name: 'Manter a decisão' });
  await aguardarHidratacao(manter);
  await manter.click();
  await expect(painel.getByRole('status').filter({ hasText: 'Decisão mantida' })).toBeVisible();
  expect(await linha(r.id)).toMatchObject({ editadaAposDecisaoEm: null, situacao: 'AGUARDANDO_GUARDAR' });
});

test('o Histórico do Gestor mostra a RF decidida com o selo e abre a linha do tempo', async ({ page }) => {
  const r = await criar('AGUARDANDO_ANALISE');
  await comBanco(async (db) => {
    const gestor = await usuarioPorEmail(db, USUARIOS_E2E.gestor.email);
    await decidirAnaliseRetirada(db, { retiradaId: r.id, dadosVersao: 1, geral: { destino: 'PROBLEMA', motivo: 'USADO' }, porItem: [], observacao: `Obs ${r.codigo}` }, gestor);
  });
  await page.goto(`/fluxo/historico?empresa=${r.empresaId}`);
  const link = page.getByRole('link', { name: new RegExp(`^${r.codigo}\\b`) }).locator('visible=true').first();
  await expect(link).toBeVisible();
  await semRolagemLateral(page);
  await link.click();
  await expect(page).toHaveURL(new RegExp(`linha=${r.codigo}`));
  const historico = page.getByTestId('secao-historico-retirada');
  await expect(historico.getByRole('heading', { name: 'Histórico desta retirada' })).toBeVisible();
  // (extra, 08/12) O histórico começa recolhido: abre antes de olhar dentro.
  await abrirHistorico(historico);
  await expect(historico.getByText('Gestor decidiu o estoque dos itens da retirada')).toBeVisible();
  await expect(historico.getByText(/Estoque Problema \(Usado\)/)).toBeVisible();
  await expect(historico.getByText(`Obs.: "Obs ${r.codigo}"`, { exact: false })).toBeVisible();
  await expect(page.getByText('Retirada do Full').locator('visible=true').first()).toBeVisible();
  await semRolagemLateral(page);
});

test('o Fiscal vê o painel da RF sem os botões de decidir', async ({ page }) => {
  const r = await criar('AGUARDANDO_ANALISE');
  await page.context().clearCookies();
  await entrarComo(page, USUARIOS_E2E.fiscal);
  const painel = await abrirPainel(page, r.empresaId, r.codigo);
  await expect(painel.getByText('12/12 fotos prontas.')).toHaveCount(2);
  await expect(painel.getByRole('button', { name: 'Todos para o Estoque Bom' })).toHaveCount(0);
  await expect(painel.getByText('Pedir correção ao Operador')).toHaveCount(0);
  await expect(painel.getByText('Só o Gestor decide o estoque.')).toBeVisible();
});

test('o atalho "para decidir" do Fluxo soma a RF', async ({ page }, testInfo) => {
  test.skip(ehCelular(testInfo), 'o atalho fica na barra da planilha, que é do computador');
  const empresaId = await comBanco((db) => empresaPadraoTeste(db));
  const lerContagem = async () => {
    await page.goto(`/fluxo?empresa=${empresaId}`);
    await expect(page.getByRole('button', { name: 'Buscar' }).first()).toBeVisible();
    const atalho = page.getByText(/\d+ para decidir \(bom ou problema\)/).locator('visible=true');
    if ((await atalho.count()) === 0) return 0;
    return Number(((await atalho.first().textContent()) ?? '').match(/(\d+) para decidir/)?.[1] ?? 0);
  };
  const antes = await lerContagem();
  await criar('AGUARDANDO_ANALISE');
  expect(await lerContagem()).toBe(antes + 1);
});
