/**
 * (E32, extra) O Operador recebe sozinho o pacote desconhecido de outro marketplace: escolhe o marketplace, informa os
 * produtos (EAN e quantidade) e já confere, sem o Gestor; o Gestor acompanha e, se quiser, liga o pedido depois.
 * Roda no computador e no celular (390×844); cada teste usa os próprios códigos.
 */
import { eq } from 'drizzle-orm';
import { expect, test, type Page } from '@playwright/test';
import { devolucoes, itensDevolucao, usuarios } from '../../src/db/schema';
import { empresasPorId } from '../../src/modules/empresas/acesso';
import { escopoDe } from '../../src/modules/empresas/escopo';
import { listarVoltaAoArmazem } from '../../src/modules/volta-armazem/consulta';
import { criarProdutoTeste } from '../helpers/fabricas';
import { abrirHistorico, abrirReceberPacote, codigoUnico, comBanco, entrarComo, paginaNaoEncontrada, semRolagemLateral } from './apoio';
import { conferirDevolucao } from './apoio-conferencia';
import { USUARIOS_E2E } from './dados';

const TRAVA_MS = 800; // a trava do toque duplo (0,7 s)

function eanUnico(): string {
  return `78${String(Date.now()).slice(-9)}${Math.floor(Math.random() * 100).toString().padStart(2, '0')}`;
}

/** Lê o código, escolhe "Devolução de cliente" e o marketplace; devolve a lista "Quais produtos vieram?". */
async function abrirProdutos(page: Page, rastreio: string, marketplace: string) {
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
  await grupo.getByRole('button', { name: marketplace, exact: true }).click();
  const lista = page.getByTestId('produtos-do-pacote');
  await expect(lista.getByRole('heading', { name: 'Quais produtos vieram?' })).toBeVisible();
  await page.waitForTimeout(TRAVA_MS);
  return lista;
}

async function somarEan(lista: ReturnType<Page['getByTestId']>, ean: string) {
  await lista.getByLabel('EAN do produto').fill(ean);
  await lista.getByRole('button', { name: 'Adicionar' }).click();
}

async function dados(rastreio: string) {
  return comBanco(async (db) => {
    const [d] = await db
      .select({ id: devolucoes.id, codigo: devolucoes.codigo, canal: devolucoes.canal, naoIdentificada: devolucoes.naoIdentificada, status: devolucoes.status, pedidos: devolucoes.pedidosExternos })
      .from(devolucoes)
      .where(eq(devolucoes.rastreio, rastreio));
    if (!d) return null;
    const unidades = await db.select({ sku: itensDevolucao.sku, status: itensDevolucao.status, destino: itensDevolucao.destino }).from(itensDevolucao).where(eq(itensDevolucao.devolucaoId, d.id)).orderBy(itensDevolucao.unidade);
    return { ...d, unidades };
  });
}

test('a tela dos produtos: EAN do cadastro com a descrição, sem cadastro, quantidade 1 a 99, nada rola para o lado', async ({ page }) => {
  const rastreio = codigoUnico('PRDA');
  const ean = eanUnico();
  await comBanco((db) => criarProdutoTeste(db, { sku: codigoUnico('SKUP'), ean, descricao: 'Fone Bluetooth da Shopee' }));
  await entrarComo(page, USUARIOS_E2E.operador);
  const lista = await abrirProdutos(page, rastreio, 'Shopee');
  await expect(lista).toContainText('Marketplace: Shopee');
  await expect(lista.getByRole('button', { name: 'Registrar chegada e conferir' })).toBeDisabled();
  await expect(lista.getByRole('button', { name: 'Ler código de barras' })).toBeVisible();
  await somarEan(lista, ean);
  await somarEan(lista, '7890000000009');
  const linhas = page.getByTestId('produto-informado');
  await expect(linhas.nth(0)).toContainText('Fone Bluetooth da Shopee');
  await expect(linhas.nth(1)).toContainText('Sem cadastro');
  // Quantidade inválida trava o registro (e some o aviso ao corrigir).
  const quantidade = linhas.nth(0).getByRole('textbox');
  await quantidade.fill('0');
  await expect(lista).toContainText('Quantidade inválida: use um número de 1 a 99.');
  await expect(lista.getByRole('button', { name: 'Registrar chegada e conferir' })).toBeDisabled();
  await quantidade.fill('100');
  await expect(lista.getByRole('button', { name: 'Registrar chegada e conferir' })).toBeDisabled();
  await quantidade.fill('2');
  await expect(lista.getByRole('button', { name: 'Registrar chegada e conferir' })).toBeEnabled();
  await expect(lista).toContainText('Total: 3 unidades');
  for (const botao of await lista.getByRole('button').all()) expect((await botao.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await semRolagemLateral(page);
  // Nada foi registrado até o toque no botão.
  expect(await dados(rastreio)).toBeNull();
});

test('Shopee pelo Operador sozinho: recebe com 2 produtos, confere, conclui Bom e Problema; o Gestor acompanha e identifica depois', async ({ page, browser }) => {
  test.setTimeout(180_000);
  const rastreio = codigoUnico('PRDB');
  const ean = eanUnico();
  const sku = codigoUnico('SKUB');
  await comBanco((db) => criarProdutoTeste(db, { sku, ean, descricao: 'Fone Bluetooth da Shopee' }));
  await entrarComo(page, USUARIOS_E2E.operador);
  const lista = await abrirProdutos(page, rastreio, 'Shopee');
  await somarEan(lista, ean);
  await somarEan(lista, '7890000000009');
  await page.getByRole('button', { name: 'Aumentar a quantidade do produto 1' }).click();
  await lista.getByLabel('Número do pedido (opcional, extra)').fill(`SHP-${rastreio}`);
  await lista.getByRole('button', { name: 'Registrar chegada e conferir' }).click();

  const cartao = page.getByTestId('cartao-resultado');
  await expect(cartao).toContainText('Chegada registrada');
  await expect(cartao).toContainText('3 unidades');
  await expect(cartao).toContainText('(marketplace: Shopee)');
  await expect(page.getByRole('heading', { name: 'Fotos do pacote' })).toBeVisible();
  await semRolagemLateral(page);
  const criada = await dados(rastreio);
  expect(criada).toMatchObject({ canal: 'SHOPEE', naoIdentificada: true, status: 'AGUARDANDO_CONFERENCIA', pedidos: [`SHP-${rastreio}`] });
  expect(criada!.unidades.map((u) => u.sku)).toEqual([sku, sku, 'EAN 7890000000009']);

  // "Conferir agora": o Operador segue direto, sem o Gestor (E31 recusava).
  await page.waitForTimeout(TRAVA_MS);
  await cartao.getByRole('button', { name: 'Conferir agora' }).click();
  await expect(page).toHaveURL(new RegExp(`/fluxo/devolucoes/${criada!.codigo}/conferencia$`));
  await conferirDevolucao(page, criada!.codigo, ['BOM', 'BOM', { problema: 'USADO' }]);

  const concluida = await dados(rastreio);
  expect(concluida).toMatchObject({ canal: 'SHOPEE', naoIdentificada: true, status: 'AGUARDANDO_NF' });
  expect(concluida!.unidades.map((u) => [u.status, u.destino])).toEqual([
    ['AGUARDANDO_NF', 'BOM'],
    ['AGUARDANDO_NF', 'BOM'],
    ['AGUARDANDO_NF', 'PROBLEMA'],
  ]);
  // Só as duas unidades Bom entram na planilha "Volta ao armazém".
  // (E34) Da empresa em que a devolução foi criada, vista pela Gestora (que acessa todas).
  const volta = await comBanco(async (db) => {
    const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const [dev] = await db.select({ empresaId: devolucoes.empresaId }).from(devolucoes).where(eq(devolucoes.codigo, criada!.codigo));
    const [empresa] = await empresasPorId(db, [dev!.empresaId!]);
    const [gestora] = await db
      .select({ id: usuarios.id, nome: usuarios.nome, email: usuarios.email, perfil: usuarios.perfil })
      .from(usuarios)
      .where(eq(usuarios.email, USUARIOS_E2E.gestor.email));
    return listarVoltaAoArmazem(db, escopoDe(empresa!, gestora!), { de: hoje, ate: hoje });
  });
  expect(volta.filter((l) => l.origem === criada!.codigo)).toHaveLength(2);

  // O Gestor acompanha: "Não identificada", o aviso com quem informou, as unidades e o histórico.
  const contexto = await browser.newContext();
  const gestor = await contexto.newPage();
  await entrarComo(gestor, USUARIOS_E2E.gestor);
  await gestor.goto(`/fluxo/devolucoes/${criada!.codigo}`);
  await expect(gestor.getByText('Não identificada').first()).toBeVisible();
  const aviso = gestor.getByTestId('produtos-informados-operador');
  await expect(aviso).toContainText('Operador Teste informou 3 unidades');
  await expect(aviso).toContainText('Shopee');
  // (extra, 08/12) O histórico começa recolhido: abre antes de olhar dentro.
  await abrirHistorico(gestor.getByTestId('secao-historico'));
  await expect(gestor.getByText('Pacote desconhecido recebido, com os produtos informados pelo Operador (extra)')).toBeVisible();
  await semRolagemLateral(gestor);

  // Identificar (Gestor): liga o pedido, sem recriar as unidades e sem campos de item.
  const formulario = gestor.getByRole('form', { name: 'Identificar devolução' });
  await expect(formulario.getByTestId('identificar-unidades-informadas')).toContainText('3 unidades');
  await expect(formulario.getByLabel('Número do pedido (obrigatório)')).toHaveValue(`SHP-${rastreio}`);
  await expect(formulario.getByRole('button', { name: 'Adicionar item' })).toHaveCount(0);
  await formulario.getByRole('button', { name: 'Salvar identificação' }).click();
  await expect(gestor).toHaveURL(/ok=identificada/);
  await contexto.close();
  const depois = await dados(rastreio);
  expect(depois).toMatchObject({ naoIdentificada: false, canal: 'SHOPEE', status: 'AGUARDANDO_NF' });
  expect(depois!.unidades).toHaveLength(3);
});

test('produto sem cadastro e "Não sei": o pacote é registrado e conferível, sem marketplace', async ({ page }) => {
  const rastreio = codigoUnico('PRDC');
  await entrarComo(page, USUARIOS_E2E.operador);
  const lista = await abrirProdutos(page, rastreio, 'Não sei');
  await expect(lista).toContainText('Marketplace: marketplace não informado');
  await somarEan(lista, '7890000000016');
  await lista.getByRole('button', { name: 'Registrar chegada e conferir' }).click();
  const cartao = page.getByTestId('cartao-resultado');
  await expect(cartao).toContainText('Chegada registrada');
  await expect(cartao).toContainText('1 unidade');
  await expect(cartao.getByRole('button', { name: 'Conferir agora' })).toBeVisible();
  const criada = await dados(rastreio);
  expect(criada).toMatchObject({ canal: null, naoIdentificada: true, status: 'AGUARDANDO_CONFERENCIA' });
  expect(criada!.unidades.map((u) => u.sku)).toEqual(['EAN 7890000000016']);
});

test('duplo envio: o toque duplo e o mesmo rastreio de novo não criam duas devoluções', async ({ page }) => {
  const rastreio = codigoUnico('PRDD');
  await entrarComo(page, USUARIOS_E2E.operador);
  const lista = await abrirProdutos(page, rastreio, 'Amazon');
  await somarEan(lista, '7890000000023');
  await lista.getByRole('button', { name: 'Registrar chegada e conferir' }).dblclick();
  await expect(page.getByTestId('cartao-resultado')).toContainText('Chegada registrada');
  expect(await comBanco((db) => db.select({ id: devolucoes.id }).from(devolucoes).where(eq(devolucoes.rastreio, rastreio)))).toHaveLength(1);
  // O mesmo rastreio de novo cai na devolução que já existe (já chegou), não em outra.
  await page.getByRole('button', { name: 'Próximo pacote' }).click();
  await page.getByLabel('Código de Rastreamento').fill(rastreio);
  await page.getByRole('button', { name: 'Registrar chegada' }).click();
  await expect(page.getByTestId('cartao-resultado')).toContainText('Este pacote já chegou');
  expect(await comBanco((db) => db.select({ id: devolucoes.id }).from(devolucoes).where(eq(devolucoes.rastreio, rastreio)))).toHaveLength(1);
});

test('o Fiscal não registra o pacote (a tela do Recebimento é 404 para ele)', async ({ page }) => {
  await entrarComo(page, USUARIOS_E2E.fiscal);
  await paginaNaoEncontrada(page, '/fluxo/recebimento');
});
