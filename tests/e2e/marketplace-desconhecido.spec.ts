/**
 * (E31, extra) Pacote desconhecido na Bancada: "Devolução de cliente" abre a escolha do marketplace; o canal vai para a
 * devolução criada e os passos seguintes são os de qualquer devolução (só o Mercado Livre tem conexão automática).
 * Roda no computador e no celular (390×844); cada teste usa os próprios códigos.
 */
import { asc, eq } from 'drizzle-orm';
import { expect, test, type Page } from '@playwright/test';
import { devolucoes, eventosHistorico, itensDevolucao } from '../../src/db/schema';
import { CANAIS, ROTULO_CANAL } from '../../src/modules/devolucoes/dominio';
import { identificarDevolucao } from '../../src/modules/devolucoes/excecoes';
import { criarNaoIdentificada } from '../../src/modules/devolucoes/recebimento';
import { criarProdutoTeste, empresaPadraoTeste } from '../helpers/fabricas';
import { abrirHistorico, abrirReceberPacote, aguardarHidratacao, codigoUnico, comBanco, entrarComo, semRolagemLateral, usuarioPorEmail } from './apoio';
import { conferirDevolucao } from './apoio-conferencia';
import { USUARIOS_E2E } from './dados';

const TRAVA_MS = 800; // a trava do toque duplo (0,7 s)

/** Lê o código, escolhe "Devolução de cliente" e o marketplace; devolve o cartão verde. */
async function receberComoDeCliente(page: Page, rastreio: string, escolha: string) {
  await abrirReceberPacote(page);
  await page.getByLabel('Código de Rastreamento').fill(rastreio);
  await page.getByRole('button', { name: 'Registrar chegada' }).click();
  const pergunta = page.getByRole('region', { name: 'De onde veio este pacote?' });
  await expect(pergunta).toContainText(rastreio);
  await page.waitForTimeout(TRAVA_MS);
  await pergunta.getByRole('button', { name: 'Devolução de cliente' }).click();
  const grupo = page.getByRole('group', { name: 'De qual marketplace?' });
  await expect(grupo).toBeVisible();
  await page.waitForTimeout(TRAVA_MS);
  await grupo.getByRole('button', { name: escolha, exact: true }).click();
  // (E32) "Quais produtos vieram?": nestes testes da E31, sem informar produtos (o Gestor liga depois).
  await expect(page.getByTestId('produtos-do-pacote')).toBeVisible();
  await page.waitForTimeout(TRAVA_MS);
  await page.getByRole('button', { name: 'Registrar sem informar produtos (o Gestor liga depois)' }).click();
  const cartao = page.getByTestId('cartao-resultado');
  await expect(cartao).toContainText('Pacote não identificado registrado');
  return cartao;
}

async function canalDe(rastreio: string) {
  return comBanco(async (db) => {
    const [d] = await db
      .select({ canal: devolucoes.canal, naoIdentificada: devolucoes.naoIdentificada, status: devolucoes.status })
      .from(devolucoes)
      .where(eq(devolucoes.rastreio, rastreio));
    return d;
  });
}

test('a escolha do marketplace: sete botões grandes, nenhum rola para o lado, e o "Voltar" devolve os dois botões de origem', async ({ page }) => {
  const rastreio = codigoUnico('MKTA');
  await entrarComo(page, USUARIOS_E2E.operador);
  await abrirReceberPacote(page);
  await page.getByLabel('Código de Rastreamento').fill(rastreio);
  await page.getByRole('button', { name: 'Registrar chegada' }).click();
  const pergunta = page.getByRole('region', { name: 'De onde veio este pacote?' });
  await page.waitForTimeout(TRAVA_MS);
  await pergunta.getByRole('button', { name: 'Devolução de cliente' }).click();
  const grupo = page.getByRole('group', { name: 'De qual marketplace?' });
  await expect(grupo).toBeVisible();
  await expect(grupo).toContainText('Só o Mercado Livre tem conexão automática');
  const botoes = grupo.getByRole('button');
  await expect(botoes).toHaveText([...CANAIS.map((c) => ROTULO_CANAL[c]), 'Não seifica sem marketplace; o Gestor identifica', 'Voltar']);
  for (const botao of await botoes.all()) expect((await botao.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await expect(grupo.getByRole('button', { name: 'Não sei' })).toHaveAccessibleDescription('fica sem marketplace; o Gestor identifica');
  await semRolagemLateral(page);
  // Nada foi registrado ainda.
  expect(await canalDe(rastreio)).toBeUndefined();
  await page.waitForTimeout(TRAVA_MS);
  await grupo.getByRole('button', { name: 'Voltar' }).click();
  await expect(grupo).toHaveCount(0);
  await expect(pergunta.getByRole('button', { name: 'Do armazém do ML (Full)' })).toBeVisible();
  await expect(pergunta.getByRole('button', { name: 'Devolução de cliente' })).toBeVisible();
  expect(await canalDe(rastreio)).toBeUndefined();
});

for (const canal of CANAIS) {
  test(`escolher ${ROTULO_CANAL[canal]}: a devolução criada leva o canal, aparece na tela, e segue não identificada`, async ({ page }) => {
    const rastreio = codigoUnico(`MK${canal.slice(0, 3)}`);
    await entrarComo(page, USUARIOS_E2E.operador);
    const cartao = await receberComoDeCliente(page, rastreio, ROTULO_CANAL[canal]);
    await expect(cartao).toContainText(`(marketplace: ${ROTULO_CANAL[canal]})`);
    await expect(cartao.getByRole('button', { name: /^Conferir/ })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Fotos do pacote' })).toBeVisible();
    await semRolagemLateral(page);
    expect(await canalDe(rastreio)).toEqual({ canal, naoIdentificada: true, status: 'AGUARDANDO_CONFERENCIA' });
    await cartao.getByRole('link').click();
    await expect(page.getByText('Não identificada').first()).toBeVisible();
    await expect(page.getByText(ROTULO_CANAL[canal], { exact: true }).first()).toBeVisible();
  });
}

test('"Não sei" mantém o comportamento de antes: sem marketplace, "A identificar"', async ({ page }) => {
  const rastreio = codigoUnico('MKNS');
  await entrarComo(page, USUARIOS_E2E.operador);
  const cartao = await receberComoDeCliente(page, rastreio, 'Não sei');
  await expect(cartao).not.toContainText('marketplace:');
  expect(await canalDe(rastreio)).toEqual({ canal: null, naoIdentificada: true, status: 'AGUARDANDO_CONFERENCIA' });
  await cartao.getByRole('link').click();
  await expect(page.getByText('A identificar').first()).toBeVisible();
});

test('Shopee: o Gestor liga o pedido (o canal já vem marcado), o Operador confere e conclui, sem nenhum passo do Mercado Livre', async ({ page, browser }) => {
  const rastreio = codigoUnico('MKSH');
  const sku = codigoUnico('SKUSH');
  await comBanco((db) => criarProdutoTeste(db, { sku, descricao: 'Fone da Shopee' }));
  await entrarComo(page, USUARIOS_E2E.operador);
  const cartao = await receberComoDeCliente(page, rastreio, 'Shopee');
  const codigo = (await cartao.getByRole('link').first().textContent())!.trim();

  // O Gestor abre a devolução: o formulário de identificar já traz a Shopee.
  const contextoGestor = await browser.newContext();
  const paginaGestor = await contextoGestor.newPage();
  await entrarComo(paginaGestor, USUARIOS_E2E.gestor);
  await paginaGestor.goto(`/fluxo/devolucoes/${codigo}`);
  await expect(paginaGestor.getByLabel('Canal (obrigatório)')).toHaveValue('SHOPEE');
  await contextoGestor.close();

  // A identificação (pedido e unidades) é a do Gestor; aqui pelo serviço, o resto é pela tela.
  const id = await comBanco(async (db) => {
    const gestor = await usuarioPorEmail(db, USUARIOS_E2E.gestor.email);
    const [d] = await db.select({ id: devolucoes.id }).from(devolucoes).where(eq(devolucoes.codigo, codigo));
    await identificarDevolucao(db, d.id, { canal: 'SHOPEE', pedido: codigoUnico('SHP'), reclamacaoId: '', transportadora: '', itens: [{ sku, quantidade: 1 }] }, gestor);
    return d.id;
  });
  await conferirDevolucao(page, codigo, ['BOM']);

  const depois = await comBanco(async (db) => {
    const [d] = await db.select({ canal: devolucoes.canal, status: devolucoes.status, naoIdentificada: devolucoes.naoIdentificada }).from(devolucoes).where(eq(devolucoes.id, id));
    const itens = await db.select({ status: itensDevolucao.status, destino: itensDevolucao.destino }).from(itensDevolucao).where(eq(itensDevolucao.devolucaoId, id)).orderBy(asc(itensDevolucao.unidade));
    const eventos = await db.select({ acao: eventosHistorico.acao }).from(eventosHistorico).where(eq(eventosHistorico.entidadeId, id));
    return { d, itens, acoesML: eventos.map((e) => e.acao).filter((a) => a.startsWith('ml_')) };
  });
  expect(depois.d).toEqual({ canal: 'SHOPEE', status: 'AGUARDANDO_NF', naoIdentificada: false });
  expect(depois.itens).toEqual([{ status: 'AGUARDANDO_NF', destino: 'BOM' }]);
  expect(depois.acoesML).toEqual([]);
});

test('o Gestor corrige o marketplace em Corrigir (Gestor), com o histórico', async ({ page }) => {
  const rastreio = codigoUnico('MKCO');
  const codigo = await comBanco(async (db) => {
    const operador = await usuarioPorEmail(db, USUARIOS_E2E.operador.email);
    return (await criarNaoIdentificada(db, rastreio, operador, await empresaPadraoTeste(db))).codigo; // "Não sei": sem canal
  });
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto(`/fluxo/devolucoes/${codigo}`);
  const bloco = page.locator('details', { hasText: 'Corrigir (Gestor) (extra)' });
  const resumo = bloco.locator('summary');
  await aguardarHidratacao(resumo);
  await resumo.click();
  const campo = bloco.getByLabel('Marketplace');
  await expect(campo).toHaveValue('');
  await campo.selectOption('MAGALU');
  await semRolagemLateral(page);
  await bloco.getByRole('button', { name: 'Salvar correções' }).click();
  await expect(page).toHaveURL(new RegExp(`/fluxo/devolucoes/${codigo}\\?ok=dados_corrigidos`));
  expect(await canalDe(rastreio)).toEqual({ canal: 'MAGALU', naoIdentificada: true, status: 'AGUARDANDO_CONFERENCIA' });
  // (extra, 08/12) O histórico começa recolhido: abre antes de olhar dentro.
  await abrirHistorico(page.getByTestId('secao-historico'));
  await expect(page.getByText('Dados corrigidos (Gestor)')).toBeVisible();
  await expect(page.getByText('Magalu', { exact: true }).first()).toBeVisible();
  // O formulário de identificar passa a trazer o canal corrigido.
  await expect(page.getByLabel('Canal (obrigatório)')).toHaveValue('MAGALU');
});
