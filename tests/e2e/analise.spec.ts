import { expect, test, type Page } from '@playwright/test';
import { eq } from 'drizzle-orm';
import { devolucoes, itensDevolucao } from '../../src/db/schema';
import { devolucaoV2Teste } from '../../src/modules/analise/apoio-testes';
import { empresaPadraoTeste } from '../helpers/fabricas';
import { abrirHistorico, aguardarHidratacao, comBanco, ehCelular, entrarComo, semRolagemLateral, usuarioPorEmail } from './apoio';
import { USUARIOS_E2E } from './dados';

/**
 * (extra, E34, Frente B) Análise do Gestor em /fluxo/analise: fila por empresa e painel de decisão (computador primeiro; a
 * fila também no celular). Cada teste cria as próprias devoluções no fluxo novo, direto no banco.
 */

type Estado = 'AGUARDANDO_ANALISE' | 'AGUARDANDO_GUARDAR';

async function criar(status: Estado, extra: { editada?: boolean; analisadaEm?: Date } = {}) {
  return comBanco(async (db) => {
    const operador = await usuarioPorEmail(db, USUARIOS_E2E.operador.email);
    const gestor = await usuarioPorEmail(db, USUARIOS_E2E.gestor.email);
    const empresaId = await empresaPadraoTeste(db);
    const d = await devolucaoV2Teste(db, { status, empresaId, criador: operador, operador, gestor });
    if (extra.editada || extra.analisadaEm) {
      await db
        .update(devolucoes)
        .set({ ...(extra.editada ? { editadaAposDecisaoEm: new Date(), dadosVersao: 2 } : {}), ...(extra.analisadaEm ? { analisadaEm: extra.analisadaEm } : {}) })
        .where(eq(devolucoes.id, d.id));
    }
    return { ...d, empresaId };
  });
}

async function linha(id: string) {
  return comBanco(async (db) => {
    const [d] = await db.select().from(devolucoes).where(eq(devolucoes.id, id));
    const unidades = await db.select().from(itensDevolucao).where(eq(itensDevolucao.devolucaoId, id));
    return { ...d, unidades };
  });
}

/** Abre a fila da empresa e o painel da devolução pelo link da fila (tabela no computador, cartão no celular). */
async function abrirPainel(page: Page, empresaId: string, codigo: string) {
  await page.goto(`/fluxo/analise?empresa=${empresaId}`);
  await expect(page.getByRole('heading', { level: 1, name: /Análise: Estoque Bom ou Estoque Problema/ })).toBeVisible();
  // No celular o cartão inteiro é o link (o nome começa pelo código).
  await page.getByRole('link', { name: new RegExp(`^${codigo}\\b`) }).first().click();
  await expect(page).toHaveURL(new RegExp(`codigo=${codigo}`));
  const painel = page.getByRole('complementary', { name: `Decisão da ${codigo}` });
  await expect(painel.getByTestId('secao-analise')).toBeVisible();
  return painel;
}

test.beforeEach(async ({ page }) => {
  await entrarComo(page, USUARIOS_E2E.gestor);
});

test('decidir Estoque Bom e depois mudar para Estoque Problema com motivo, até o Operador guardar', async ({ page }) => {
  const d = await criar('AGUARDANDO_ANALISE');
  const painel = await abrirPainel(page, d.empresaId, d.codigo);
  // As 12 fotos em grupos e os dados do Operador.
  await expect(painel.getByRole('heading', { name: 'Produto (8)' })).toBeVisible();
  await expect(painel.getByRole('heading', { name: 'Etiqueta (3)' })).toBeVisible();
  await expect(painel.getByRole('heading', { name: 'Código de barras (1)' })).toBeVisible();
  await expect(painel.getByText('12/12 fotos prontas.', { exact: false })).toBeVisible();
  await expect(painel.getByRole('link', { name: 'Ampliar a foto Etiq. 1' })).toBeVisible();
  // (extra, 14/12) A foto abre numa janela por cima da tela, sem aba nova; Esc fecha e a pessoa continua onde estava.
  const etiqueta = painel.getByRole('link', { name: 'Ampliar a foto Etiq. 1' });
  await aguardarHidratacao(etiqueta);
  const abas = page.context().pages().length;
  await etiqueta.click();
  const janela = page.getByRole('dialog', { name: 'Etiq. 1' });
  await expect(janela).toBeVisible();
  await expect(janela.getByRole('img', { name: 'Etiq. 1' })).toBeVisible();
  await expect(janela.getByRole('link', { name: 'Abrir em outra aba' })).toBeVisible();
  expect(page.context().pages().length).toBe(abas);
  await semRolagemLateral(page);
  await page.keyboard.press('Escape');
  await expect(janela).toBeHidden();
  await semRolagemLateral(page);

  const bom = painel.getByRole('button', { name: 'Estoque Bom', exact: true });
  await aguardarHidratacao(bom);
  expect((await bom.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await painel.getByLabel('Observação (opcional)').fill('Embalagem original, sem uso.');
  await bom.click();
  await expect(painel.getByRole('status').filter({ hasText: 'Decisão salva' })).toBeVisible();
  await expect(painel.getByTestId('decisao-atual')).toContainText('Estoque Bom');
  await expect(painel.getByTestId('decisao-atual')).toContainText('Embalagem original, sem uso.');
  let banco = await linha(d.id);
  expect(banco).toMatchObject({ status: 'AGUARDANDO_GUARDAR', decisaoVersao: 1, analiseObservacao: 'Embalagem original, sem uso.' });
  expect(banco.unidades.map((u) => u.destino)).toEqual(['BOM']);
  // A devolução saiu de "Para decidir" e está nas decididas.
  await expect(page.getByRole('region', { name: /Decididas, aguardando o Operador guardar/ }).getByRole('link', { name: new RegExp(`^${d.codigo}\\b`) })).toBeVisible();

  // Muda a decisão: Problema pede o motivo.
  await painel.getByRole('button', { name: 'Estoque Problema', exact: true }).click();
  const confirmar = painel.getByRole('button', { name: 'Confirmar Estoque Problema' });
  await confirmar.click();
  await expect(painel.getByRole('alert')).toContainText('Escolha o motivo do problema.');
  await painel.getByLabel('Motivo do problema').selectOption({ label: 'Avariado' });
  await confirmar.click();
  await expect(painel.getByTestId('decisao-atual')).toContainText('Estoque Problema');
  banco = await linha(d.id);
  expect(banco).toMatchObject({ status: 'AGUARDANDO_GUARDAR', decisaoVersao: 2 });
  expect(banco.unidades.map((u) => [u.destino, u.motivo])).toEqual([['PROBLEMA', 'AVARIADO']]);
  // A linha do tempo mostra as duas decisões.
  // (extra, 08/12) O histórico começa recolhido: abre antes de olhar dentro.
  const historico = await abrirHistorico(painel.getByTestId('secao-historico'));
  await expect(historico.getByText('Gestor mudou a decisão')).toBeVisible();
  await expect(historico.getByText('Gestor decidiu o estoque')).toBeVisible();
  await semRolagemLateral(page);
});

test('o Operador editou enquanto o Gestor olhava: a decisão é recusada e pede revisão', async ({ page }) => {
  const d = await criar('AGUARDANDO_ANALISE');
  const painel = await abrirPainel(page, d.empresaId, d.codigo);
  await comBanco((db) => db.update(devolucoes).set({ dadosVersao: 5 }).where(eq(devolucoes.id, d.id)));
  const bom = painel.getByRole('button', { name: 'Estoque Bom', exact: true });
  await aguardarHidratacao(bom);
  await bom.click();
  await expect(painel.getByRole('alert')).toContainText('O Operador editou esta devolução. Revise e decida de novo.');
  expect(await linha(d.id)).toMatchObject({ status: 'AGUARDANDO_ANALISE', decisaoVersao: 0 });
});

test('Revisar: editada depois da decisão, o Gestor mantém a decisão (libera o Guardei)', async ({ page }) => {
  const d = await criar('AGUARDANDO_GUARDAR', { editada: true });
  await page.goto(`/fluxo/analise?empresa=${d.empresaId}`);
  const revisar = page.getByRole('region', { name: /Revisar: o Operador editou depois da decisão/ });
  await expect(revisar.getByRole('link', { name: new RegExp(`^${d.codigo}\\b`) })).toBeVisible();
  const painel = await abrirPainel(page, d.empresaId, d.codigo);
  const manter = painel.getByRole('button', { name: 'Manter a decisão' });
  await aguardarHidratacao(manter);
  await manter.click();
  await expect(painel.getByRole('status').filter({ hasText: 'Decisão mantida' })).toBeVisible();
  expect(await linha(d.id)).toMatchObject({ editadaAposDecisaoEm: null, status: 'AGUARDANDO_GUARDAR' });
});

test('a guarda vencida (decidida ontem) vem primeiro, em vermelho', async ({ page }) => {
  const hoje = await criar('AGUARDANDO_GUARDAR');
  const ontem = await criar('AGUARDANDO_GUARDAR', { analisadaEm: new Date(Date.now() - 2 * 86_400_000) });
  await page.goto(`/fluxo/analise?empresa=${hoje.empresaId}`);
  const decididas = page.getByRole('region', { name: /Decididas, aguardando o Operador guardar/ });
  await expect(decididas.getByRole('link', { name: new RegExp(`^${ontem.codigo}\\b`) })).toBeVisible();
  await expect(decididas.getByRole('link', { name: new RegExp(`^${hoje.codigo}\\b`) })).toBeVisible();
  // O banco do e2e é o mesmo nos dois projetos: outras vencidas podem vir antes; esta vem antes da de hoje.
  const ordem = await decididas
    .getByRole('link', { name: /^DEV-/ })
    .evaluateAll((els) => els.filter((e) => e.checkVisibility()).map((e) => e.textContent ?? ''));
  const posicao = (codigo: string) => ordem.findIndex((t) => t.startsWith(codigo));
  expect(posicao(ontem.codigo)).toBeGreaterThanOrEqual(0);
  expect(posicao(ontem.codigo)).toBeLessThan(posicao(hoje.codigo));
  await expect(decididas.getByText('Guardar vencido').locator('visible=true').first()).toBeVisible();
  await semRolagemLateral(page);
});

test('pedir correção devolve ao Operador com a foto para refazer', async ({ page }, testInfo) => {
  test.skip(ehCelular(testInfo), 'a análise é do computador; o celular cobre a fila');
  const d = await criar('AGUARDANDO_ANALISE');
  const painel = await abrirPainel(page, d.empresaId, d.codigo);
  const resumo = painel.getByText('Pedir correção ao Operador');
  await aguardarHidratacao(resumo);
  await resumo.click();
  await painel.getByLabel('O que o Operador precisa corrigir').fill('A etiqueta 2 está desfocada.');
  await painel.getByRole('checkbox', { name: 'Etiq. 2' }).check();
  await painel.getByRole('button', { name: 'Devolver ao Operador' }).click();
  // O formulário some (não está mais em análise); o painel mostra o pedido.
  await expect(painel.getByText('Correção pedida ao Operador: A etiqueta 2 está desfocada.')).toBeVisible();
  expect(await linha(d.id)).toMatchObject({ status: 'EM_CONFERENCIA', correcaoPedidaMotivo: 'A etiqueta 2 está desfocada.', conferenteId: null });
});

test('o Operador não abre a análise (vai à Bancada); o Fiscal vê sem decidir', async ({ page, browser }) => {
  const d = await criar('AGUARDANDO_ANALISE');
  await page.context().clearCookies();
  await entrarComo(page, USUARIOS_E2E.operador);
  await page.goto('/fluxo/analise');
  await expect(page).toHaveURL(/\/bancada$/);
  const fiscal = await browser.newPage();
  await entrarComo(fiscal, USUARIOS_E2E.fiscal);
  const painel = await abrirPainel(fiscal, d.empresaId, d.codigo);
  await expect(painel.getByRole('button', { name: 'Estoque Bom', exact: true })).toHaveCount(0);
  await expect(painel.getByText('Só o Gestor decide o estoque.')).toBeVisible();
  await fiscal.close();
});
