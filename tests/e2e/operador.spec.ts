import { expect, test, type Page } from '@playwright/test';
import { eq } from 'drizzle-orm';
import { devolucoes } from '../../src/db/schema';
import { devolucaoV2Teste } from '../../src/modules/analise/apoio-testes';
import type { UsuarioSessao } from '../../src/modules/auth/usuarios';
import { criarUsuarioDaEmpresa, empresaPadraoTeste } from '../helpers/fabricas';
import { comBanco, entrarComo, paginaNaoEncontrada, semRolagemLateral, usuarioPorEmail } from './apoio';
import { USUARIOS_E2E } from './dados';

/**
 * (extra) Aba Operador do Gestor (/operador): o que espera a decisão dele, o que o operador está fazendo agora, o que espera
 * ser guardado, o que já foi feito e as conversas sem resposta. Cada teste cria as próprias devoluções no banco.
 */

const TITULOS = ['Hoje', 'Decidir', 'Agora', 'Esperando o operador', 'Feito', 'Conversas sem resposta'];
const DOSSIE = 'Baixar dossiê de provas (PDF)';

type Estado = 'EM_CONFERENCIA' | 'AGUARDANDO_ANALISE' | 'AGUARDANDO_GUARDAR';

/** Devolução do fluxo novo no estado pedido, feita pelo `operador` (Operador Teste se não vier outro). */
async function criar(status: Estado, o: { operador?: UsuarioSessao; editada?: boolean } = {}) {
  return comBanco(async (db) => {
    const operador = o.operador ?? (await usuarioPorEmail(db, USUARIOS_E2E.operador.email));
    const gestor = await usuarioPorEmail(db, USUARIOS_E2E.gestor.email);
    const empresaId = await empresaPadraoTeste(db);
    const d = await devolucaoV2Teste(db, { status, empresaId, criador: operador, operador, gestor, fotos: false });
    if (o.editada) await db.update(devolucoes).set({ editadaAposDecisaoEm: new Date(), dadosVersao: 2 }).where(eq(devolucoes.id, d.id));
    return { ...d, empresaId, operador };
  });
}

function cartao(page: Page, secao: string, codigo: string) {
  return page.getByRole('region', { name: secao, exact: true }).getByRole('listitem').filter({ hasText: codigo });
}

test('o Gestor vê as seções, decide pelo cartão, baixa o dossiê e separa Revisar de Esperando', async ({ page }) => {
  const paraDecidir = await criar('AGUARDANDO_ANALISE');
  const revisar = await criar('AGUARDANDO_GUARDAR', { editada: true });
  const esperando = await criar('AGUARDANDO_GUARDAR');
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto(`/operador?empresa=${paraDecidir.empresaId}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Operador' })).toBeVisible();
  for (const titulo of TITULOS) await expect(page.getByRole('heading', { level: 2, name: titulo, exact: true })).toBeVisible();

  const decidir = cartao(page, 'Decidir', paraDecidir.codigo);
  await expect(decidir).toContainText(USUARIOS_E2E.operador.nome);
  const link = decidir.getByRole('link', { name: /^Decidir/ });
  await expect(link).toHaveAttribute('href', `/fluxo/analise?codigo=${paraDecidir.codigo}&empresa=${paraDecidir.empresaId}`);
  expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);

  // O dossiê já sai em AGUARDANDO_ANALISE (o envio para análise libera).
  const dossie = decidir.getByRole('link', { name: DOSSIE });
  const resposta = await page.request.get((await dossie.getAttribute('href'))!);
  expect(resposta.status()).toBe(200);
  expect(resposta.headers()['content-type']).toContain('application/pdf');

  // Decidida e editada depois: Revisar. Decidida sem edição: Esperando o operador.
  await expect(cartao(page, 'Revisar', revisar.codigo)).toBeVisible();
  // A região Decidir contém a sub-lista Revisar: a editada não pode estar na lista "Para decidir" (a primeira).
  const listaParaDecidir = page.getByTestId('lista-para-decidir');
  await expect(listaParaDecidir.getByRole('listitem').filter({ hasText: paraDecidir.codigo })).toBeVisible();
  await expect(listaParaDecidir.getByRole('listitem').filter({ hasText: revisar.codigo })).toHaveCount(0);
  await expect(cartao(page, 'Esperando o operador', revisar.codigo)).toHaveCount(0);
  await expect(cartao(page, 'Esperando o operador', esperando.codigo)).toBeVisible();
  // Quem decidiu aparece no cartão (a fábrica grava a Gestora Teste como quem decidiu).
  await expect(cartao(page, 'Esperando o operador', esperando.codigo)).toContainText(`decidida por ${USUARIOS_E2E.gestor.nome}`);
  await expect(cartao(page, 'Revisar', esperando.codigo)).toHaveCount(0);
  await semRolagemLateral(page);

  await link.click();
  await expect(page).toHaveURL(new RegExp(`/fluxo/analise\\?codigo=${paraDecidir.codigo}`));
});

test('o filtro de operador esconde o trabalho dos outros', async ({ page }) => {
  const outro = await comBanco(async (db) => criarUsuarioDaEmpresa(db, 'OPERADOR', await empresaPadraoTeste(db)));
  const doOperador = await criar('AGUARDANDO_ANALISE');
  const doOutro = await criar('AGUARDANDO_ANALISE', { operador: outro });
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto(`/operador?empresa=${doOperador.empresaId}`);
  await expect(cartao(page, 'Decidir', doOperador.codigo)).toBeVisible();
  await expect(cartao(page, 'Decidir', doOutro.codigo)).toBeVisible();

  // Pelo papel: o link da aba "Operador" do menu também tem esse nome.
  await page.getByRole('combobox', { name: 'Operador', exact: true }).selectOption(outro.id);
  await page.getByRole('button', { name: 'Filtrar' }).click();
  await expect(page).toHaveURL(new RegExp(`operador=${outro.id}`));
  await expect(cartao(page, 'Decidir', doOutro.codigo)).toBeVisible();
  await expect(cartao(page, 'Decidir', doOperador.codigo)).toHaveCount(0);
  await semRolagemLateral(page);
});

test('a tela se atualiza sozinha: a conferência nova aparece em Agora sem recarregar', async ({ page }) => {
  test.slow();
  const empresaId = await comBanco((db) => empresaPadraoTeste(db));
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto(`/operador?empresa=${empresaId}`);
  await expect(page.getByRole('heading', { level: 2, name: 'Agora', exact: true })).toBeVisible();
  // Marca na janela: um recarregamento de verdade a apagaria.
  await page.evaluate(() => Object.assign(window, { __semRecarregar: true }));

  const nova = await criar('EM_CONFERENCIA');
  await expect(cartao(page, 'Agora', nova.codigo)).toBeVisible({ timeout: 30_000 });
  await expect(cartao(page, 'Agora', nova.codigo)).toContainText(USUARIOS_E2E.operador.nome);
  expect(await page.evaluate(() => (window as unknown as { __semRecarregar?: boolean }).__semRecarregar)).toBe(true);
});

test('só o Gestor: a aba aparece no menu dele; o Operador vai à Bancada e o Fiscal recebe 404', async ({ page }) => {
  const menu = page.getByRole('navigation', { name: 'Seções' });
  await entrarComo(page, USUARIOS_E2E.gestor);
  await expect(menu.getByRole('link', { name: 'Operador', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Sair' }).click();
  await expect(page).toHaveURL(/\/login$/);

  await entrarComo(page, USUARIOS_E2E.operador);
  await expect(menu.getByRole('link', { name: 'Operador', exact: true })).toHaveCount(0);
  await page.goto('/operador');
  await expect(page).toHaveURL(/\/bancada$/);
  await page.getByRole('button', { name: 'Sair' }).click();
  await expect(page).toHaveURL(/\/login$/);

  await entrarComo(page, USUARIOS_E2E.fiscal);
  await expect(menu.getByRole('link', { name: 'Operador', exact: true })).toHaveCount(0);
  await paginaNaoEncontrada(page, '/operador');
});
