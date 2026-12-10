/**
 * (extra) Bipar pelo EAN ou pelo SKU. A etiqueta EAN às vezes vem estragada e não lê, mas o SKU bate: o mesmo campo aceita os
 * dois, sem trocar de modo. Cobre a conferência da devolução (fluxo antigo e novo), a Retirada do Full (antigo e novo) e os
 * produtos do pacote desconhecido (E32). Roda no computador e no celular (390×844).
 * Com a variável CAPTURAS_ITEM2 (uma pasta) o teste do celular também grava as capturas de tela.
 */
import { and, eq, inArray } from 'drizzle-orm';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { devolucoes, eventosHistorico, itensDevolucao, itensRetiradaFull, produtos, retiradasFull } from '../../src/db/schema';
import { criarProdutoTeste } from '../helpers/fabricas';
import { criarRetiradaTeste, criarRetiradaV2 } from '../helpers/fabricas-retiradas';
import { abrirHistorico, abrirReceberPacote, aguardarHidratacao, codigoUnico, comBanco, ehCelular, entrarComo, semRolagemLateral, usuarioPorEmail } from './apoio';
import { conferirDevolucao, EAN_TESTE, prepararConferencia, prepararDevolucaoV2 } from './apoio-conferencia';
import { USUARIOS_E2E } from './dados';

const DICA = 'Bipe o EAN ou digite o SKU';

async function capturar(page: Page, testInfo: TestInfo, nome: string) {
  const pasta = process.env.CAPTURAS_ITEM2;
  if (pasta && ehCelular(testInfo)) await page.screenshot({ path: `${pasta}/${nome}.png`, fullPage: false });
}

/** Dois produtos cujo SKU só difere nas maiúsculas: o banco aceita os dois (o SKU é único só como texto exato). */
async function criarSkuRepetido(sku: string): Promise<string[]> {
  return comBanco(async (db) => {
    const linhas = await db
      .insert(produtos)
      .values([
        { sku: sku.toLowerCase(), ean: null, descricao: 'Capa de silicone (SKU em minúsculas)' },
        { sku: sku.toUpperCase(), ean: '7891000000021', descricao: 'Capa de couro (SKU em maiúsculas)' },
      ])
      .returning({ id: produtos.id });
    return linhas.map((l) => l.id);
  });
}

async function unidadeNoBanco(devolucaoId: string) {
  return comBanco(async (db) => {
    const [i] = await db
      .select({ eanLido: itensDevolucao.eanLido, tipo: itensDevolucao.codigoLidoTipo, recebido: itensDevolucao.produtoRecebidoId, esperado: itensDevolucao.produtoEsperadoId })
      .from(itensDevolucao)
      .where(eq(itensDevolucao.devolucaoId, devolucaoId));
    return i;
  });
}

test('conferência (fluxo antigo): digitar o SKU em vez do EAN confere a unidade, e o histórico mostra "lido pelo SKU"', async ({ page }, testInfo) => {
  const d = await prepararConferencia({ unidades: 1 });
  await entrarComo(page, USUARIOS_E2E.operador);
  await conferirDevolucao(page, d.codigo, ['BOM'], {
    aoConferirUnidade: async (pagina) => {
      const campo = pagina.getByLabel('EAN lido');
      await expect(campo).toHaveAttribute('placeholder', DICA);
      await semRolagemLateral(pagina);
      await campo.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await capturar(pagina, testInfo, 'item2-campo');
      // Maiúsculas trocadas e espaços nas pontas.
      await campo.fill(`  ${d.sku.toLowerCase()}  `);
      await pagina.getByRole('button', { name: 'Conferir', exact: true }).click();
      await expect(pagina.getByRole('status').filter({ hasText: 'Confere com o esperado (lido pelo SKU).' })).toBeVisible();
    },
  });
  expect(await unidadeNoBanco(d.id)).toMatchObject({ eanLido: d.sku, tipo: 'SKU' });
  await abrirHistorico(page.getByTestId('secao-historico'));
  await expect(page.getByTestId('secao-historico').getByText('(lido pelo SKU)')).toBeVisible();
  const evento = await comBanco(async (db) => {
    const unidades = (await db.select({ id: itensDevolucao.id }).from(itensDevolucao).where(eq(itensDevolucao.devolucaoId, d.id))).map((u) => u.id);
    const [e] = await db
      .select({ dados: eventosHistorico.dados })
      .from(eventosHistorico)
      .where(and(eq(eventosHistorico.acao, 'item_conferido'), eq(eventosHistorico.entidade, 'item'), inArray(eventosHistorico.entidadeId, unidades)));
    return e?.dados;
  });
  expect(evento).toMatchObject({ codigoUsado: 'SKU', codigoLido: d.sku });
});

test('conferência: o EAN continua valendo como sempre (e o histórico não diz "lido pelo SKU")', async ({ page }) => {
  const d = await prepararConferencia({ unidades: 1 });
  await entrarComo(page, USUARIOS_E2E.operador);
  await conferirDevolucao(page, d.codigo, ['BOM'], {
    aoConferirUnidade: async (pagina) => {
      await pagina.getByLabel('EAN lido').fill(EAN_TESTE);
      await pagina.getByRole('button', { name: 'Conferir', exact: true }).click();
      await expect(pagina.getByRole('status')).toHaveText(/^✓ Confere com o esperado\.$/);
    },
  });
  expect(await unidadeNoBanco(d.id)).toMatchObject({ eanLido: EAN_TESTE, tipo: 'EAN' });
  await abrirHistorico(page.getByTestId('secao-historico'));
  await expect(page.getByTestId('secao-historico').getByText('Unidade conferida')).toBeVisible();
  await expect(page.getByTestId('secao-historico').getByText('(lido pelo SKU)')).toHaveCount(0);
});

test('conferência: o SKU de outro produto dá o aviso de produto errado e nada fica como esperado', async ({ page }) => {
  const d = await prepararConferencia({ unidades: 1, emConferenciaCom: 'operador' });
  const outroSku = codigoUnico('OUTRO');
  await comBanco((db) => criarProdutoTeste(db, { sku: outroSku, ean: '7891000000021', descricao: 'Capa de silicone' }));
  await entrarComo(page, USUARIOS_E2E.operador);
  await page.goto(`/fluxo/devolucoes/${d.codigo}/conferencia?passo=1`);
  await page.waitForLoadState('networkidle');
  await page.getByLabel('EAN lido').fill(outroSku.toLowerCase());
  await page.getByRole('button', { name: 'Conferir', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: `Diferente do esperado: ${outroSku} · Capa de silicone` })).toBeVisible();
  const i = await unidadeNoBanco(d.id);
  expect(i.tipo).toBe('SKU');
  expect(i.recebido).not.toBe(i.esperado);
  // O texto que não é EAN nem SKU de ninguém (um SKU digitado errado): não é gravado como EAN.
  await page.getByLabel('EAN lido').fill('NAO-EXISTE-123');
  await page.getByRole('button', { name: 'Conferir', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Não achamos este código como EAN nem como SKU.' })).toBeVisible();
  expect(await unidadeNoBanco(d.id)).toMatchObject({ recebido: null, tipo: 'DESCONHECIDO' });
  // O EAN só de dígitos que ninguém tem: o aviso de sempre.
  await page.getByLabel('EAN lido').fill('7890000000001');
  await page.getByRole('button', { name: 'Conferir', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Diferente do esperado: produto fora do cadastro' })).toBeVisible();
  expect(await unidadeNoBanco(d.id)).toMatchObject({ recebido: null, tipo: 'EAN' });
});

test('conferência: o SKU que casa com mais de um produto mostra a lista; cancelar volta ao campo; escolher confere de novo no servidor', async ({ page }, testInfo) => {
  const d = await prepararConferencia({ unidades: 1, emConferenciaCom: 'operador' });
  const skuRepetido = codigoUnico('DUPLO');
  const [minusculo, maiusculo] = await criarSkuRepetido(skuRepetido);
  await entrarComo(page, USUARIOS_E2E.operador);
  await page.goto(`/fluxo/devolucoes/${d.codigo}/conferencia?passo=1`);
  await page.waitForLoadState('networkidle');
  await page.getByLabel('EAN lido').fill(skuRepetido);
  await page.getByRole('button', { name: 'Conferir', exact: true }).click();
  const lista = page.getByTestId('escolha-do-produto');
  await expect(lista).toBeVisible();
  await expect(lista).toContainText('Capa de silicone (SKU em minúsculas)');
  await expect(lista).toContainText(`SKU ${skuRepetido.toUpperCase()} · EAN 7891000000021`);
  await expect(lista).toContainText('· sem EAN');
  // Alvos de 44 px e cabe na tela (360 px).
  for (const botao of await lista.getByRole('button').all()) expect((await botao.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await semRolagemLateral(page);
  await page.setViewportSize({ width: 360, height: 800 });
  await semRolagemLateral(page);
  await page.setViewportSize(testInfo.project.use.viewport ?? { width: 1280, height: 720 });
  await capturar(page, testInfo, 'item2-lista');
  // Nada foi conferido antes da escolha.
  expect(await unidadeNoBanco(d.id)).toMatchObject({ eanLido: null, tipo: null, recebido: null });
  await expect(page.getByRole('status')).toHaveCount(0);

  await lista.getByRole('button', { name: 'Cancelar' }).click();
  await expect(lista).toHaveCount(0);
  expect(await unidadeNoBanco(d.id)).toMatchObject({ eanLido: null });

  await page.getByRole('button', { name: 'Conferir', exact: true }).click();
  await page.getByTestId('escolha-do-produto').getByRole('button', { name: /Capa de couro/ }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Diferente do esperado' })).toBeVisible();
  expect(await unidadeNoBanco(d.id)).toMatchObject({ tipo: 'SKU', recebido: maiusculo });
  expect(minusculo).not.toBe(maiusculo);
});

test('conferência (fluxo novo, 12 fotos): digitar o SKU confere a unidade e traz a dica no campo', async ({ page }) => {
  const d = await prepararDevolucaoV2({ status: 'EM_CONFERENCIA', unidades: 1 });
  await entrarComo(page, USUARIOS_E2E.operador);
  await page.goto(`/fluxo/devolucoes/${d.codigo}/conferencia`);
  await page.waitForLoadState('networkidle');
  const campo = page.getByLabel('EAN lido');
  await expect(campo).toHaveAttribute('placeholder', DICA);
  await campo.fill(` ${d.sku.toLowerCase()} `);
  await page.getByRole('button', { name: 'Conferir', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Confere com o esperado (lido pelo SKU).' })).toBeVisible();
  await semRolagemLateral(page);
  expect(await unidadeNoBanco(d.id)).toMatchObject({ eanLido: d.sku, tipo: 'SKU' });
  // O SKU de outro produto: o aviso de produto errado.
  const outroSku = codigoUnico('OUTRO');
  await comBanco((db) => criarProdutoTeste(db, { sku: outroSku, ean: '7891000000021', descricao: 'Capa de silicone' }));
  await campo.fill(outroSku);
  await page.getByRole('button', { name: 'Conferir', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: `Diferente do esperado: ${outroSku} · Capa de silicone` })).toBeVisible();
});

async function criarRetiradaDoOperador(fluxo: 1 | 2) {
  return comBanco(async (db) => {
    const operador = await usuarioPorEmail(db, USUARIOS_E2E.operador.email);
    if (fluxo === 1) return criarRetiradaTeste(db, operador, { itens: [], etiqueta: codigoUnico('FULLSKU') });
    return criarRetiradaV2(db, operador, { itens: [], etiqueta: codigoUnico('FULLSKU') });
  });
}

for (const fluxo of [1, 2] as const) {
  test(`Retirada do Full (fluxo ${fluxo === 1 ? 'antigo' : 'novo'}): bipar o SKU soma o produto e o histórico diz "lido pelo SKU"; o EAN soma no mesmo item`, async ({ page }) => {
    const sku = codigoUnico('SKUR');
    const ean = `781${Date.now()}`;
    await comBanco((db) => criarProdutoTeste(db, { sku, ean, descricao: 'Carregador turbo de teste' }));
    const r = await criarRetiradaDoOperador(fluxo);
    await entrarComo(page, USUARIOS_E2E.operador);
    await page.goto(`/fluxo/retiradas-full/${r.codigo}`);
    await page.waitForLoadState('networkidle');
    const campo = page.getByLabel('EAN do produto');
    await expect(campo).toHaveAttribute('placeholder', DICA);
    await campo.fill(`  ${sku.toLowerCase()} `);
    await page.getByRole('button', { name: 'Somar', exact: true }).click();
    await expect(page.getByText('Somado: Carregador turbo de teste (1).')).toBeVisible();
    await campo.fill(ean);
    await page.getByRole('button', { name: 'Somar', exact: true }).click();
    await expect(page.getByText('Somado: Carregador turbo de teste (2).')).toBeVisible();
    await campo.fill('PRODUTO-QUE-NAO-EXISTE');
    await page.getByRole('button', { name: 'Somar', exact: true }).click();
    // Nem EAN nem SKU de ninguém (não é só dígitos): recusado, não vira item sem cadastro.
    await expect(page.getByRole('alert').filter({ hasText: 'Não achamos este código como EAN nem como SKU.' })).toBeVisible();
    await expect(page.getByText('não está no cadastro. Escreva uma descrição curta do produto.')).toHaveCount(0);
    await campo.fill('7890000000009');
    await page.getByRole('button', { name: 'Somar', exact: true }).click();
    // EAN só de dígitos sem cadastro: o de sempre, pede a descrição.
    await expect(page.getByText('não está no cadastro. Escreva uma descrição curta do produto.')).toBeVisible();
    await semRolagemLateral(page);
    const itens = await comBanco((db) => db.select({ produtoId: itensRetiradaFull.produtoId, quantidade: itensRetiradaFull.quantidade }).from(itensRetiradaFull).where(eq(itensRetiradaFull.retiradaId, r.id)));
    expect(itens).toHaveLength(1);
    expect(itens[0].quantidade).toBe(2);
    // O histórico da retirada aberta é do Gestor (o Operador só o vê depois de enviar/concluir).
    await page.context().clearCookies();
    await entrarComo(page, USUARIOS_E2E.gestor);
    await page.goto(`/fluxo/retiradas-full/${r.codigo}`);
    const historico = page.getByRole('region', { name: /^Histórico/ }).first();
    await abrirHistorico(historico);
    await expect(historico).toContainText('Carregador turbo de teste (lido pelo SKU)');
    await expect(historico.getByText('Quantidade do item alterada')).toHaveCount(1);
  });
}

test('Retirada do Full: o SKU que casa com dois produtos mostra a lista; escolher soma o produto escolhido', async ({ page }) => {
  const skuRepetido = codigoUnico('DUPR');
  const [, maiusculo] = await criarSkuRepetido(skuRepetido);
  const r = await criarRetiradaDoOperador(2);
  await entrarComo(page, USUARIOS_E2E.operador);
  await page.goto(`/fluxo/retiradas-full/${r.codigo}`);
  await page.waitForLoadState('networkidle');
  await page.getByLabel('EAN do produto').fill(skuRepetido);
  await page.getByRole('button', { name: 'Somar', exact: true }).click();
  const lista = page.getByTestId('escolha-do-produto');
  await expect(lista).toBeVisible();
  await semRolagemLateral(page);
  expect(await comBanco((db) => db.select().from(itensRetiradaFull).where(eq(itensRetiradaFull.retiradaId, r.id)))).toHaveLength(0);
  await lista.getByRole('button', { name: 'Cancelar' }).click();
  await expect(lista).toHaveCount(0);
  await page.getByRole('button', { name: 'Somar', exact: true }).click();
  await page.getByTestId('escolha-do-produto').getByRole('button', { name: /Capa de couro/ }).click();
  await expect(page.getByTestId('escolha-do-produto')).toHaveCount(0);
  await expect.poll(async () => (await comBanco((db) => db.select({ produtoId: itensRetiradaFull.produtoId }).from(itensRetiradaFull).where(eq(itensRetiradaFull.retiradaId, r.id)))).map((i) => i.produtoId)).toEqual([maiusculo]);
  expect(await comBanco((db) => db.select({ f: retiradasFull.fluxoVersao }).from(retiradasFull).where(eq(retiradasFull.id, r.id)))).toHaveLength(1);
});

test('pacote desconhecido (E32): o SKU acha o produto no cadastro; com dois produtos mostra a lista; o EAN sem cadastro continua valendo', async ({ page }) => {
  const sku = codigoUnico('SKUP');
  const eanDoFone = `78${String(Date.now()).slice(-9)}01`;
  await comBanco((db) => criarProdutoTeste(db, { sku, ean: eanDoFone, descricao: 'Fone da Shopee por SKU' }));
  const skuRepetido = codigoUnico('DUPP');
  await criarSkuRepetido(skuRepetido);
  const rastreio = codigoUnico('PRDS');
  await entrarComo(page, USUARIOS_E2E.operador);
  await abrirReceberPacote(page);
  await page.getByLabel('Código de Rastreamento').fill(rastreio);
  await page.getByRole('button', { name: 'Registrar chegada' }).click();
  const pergunta = page.getByRole('region', { name: 'De onde veio este pacote?' });
  await expect(pergunta).toContainText(rastreio);
  await page.waitForTimeout(800);
  await pergunta.getByRole('button', { name: 'Devolução de cliente' }).click();
  const grupo = page.getByRole('group', { name: 'De qual marketplace?' });
  await expect(grupo).toBeVisible();
  await page.waitForTimeout(800);
  await grupo.getByRole('button', { name: 'Shopee', exact: true }).click();
  const lista = page.getByTestId('produtos-do-pacote');
  await expect(lista.getByRole('heading', { name: 'Quais produtos vieram?' })).toBeVisible();
  await page.waitForTimeout(800);
  await aguardarHidratacao(lista);

  const campo = lista.getByLabel('EAN do produto');
  await expect(campo).toHaveAttribute('placeholder', DICA);
  await campo.fill(` ${sku.toLowerCase()} `);
  await lista.getByRole('button', { name: 'Adicionar' }).click();
  const linhas = page.getByTestId('produto-informado');
  await expect(linhas.nth(0)).toContainText('Fone da Shopee por SKU');
  await expect(linhas.nth(0)).toContainText(`SKU ${sku}`);
  // O mesmo produto lido agora pelo EAN soma na mesma linha (não vira duas).
  await campo.fill(eanDoFone);
  await lista.getByRole('button', { name: 'Adicionar' }).click();
  await expect(linhas).toHaveCount(1);
  await expect(linhas.nth(0).getByRole('textbox')).toHaveValue('2');
  // Texto que não é EAN nem SKU de ninguém não entra.
  await campo.fill('SKU-QUE-NAO-EXISTE');
  await lista.getByRole('button', { name: 'Adicionar' }).click();
  await expect(lista.getByRole('alert').filter({ hasText: 'Não achamos este código como EAN nem como SKU.' })).toBeVisible();
  await expect(linhas).toHaveCount(1);

  await campo.fill(skuRepetido);
  await lista.getByRole('button', { name: 'Adicionar' }).click();
  const escolha = page.getByTestId('escolha-do-produto');
  await expect(escolha).toBeVisible();
  await expect(linhas).toHaveCount(1); // nada entrou antes da escolha
  await semRolagemLateral(page);
  await escolha.getByRole('button', { name: /Capa de couro/ }).click();
  await expect(linhas).toHaveCount(2);
  await expect(linhas.nth(1)).toContainText('Capa de couro (SKU em maiúsculas)');

  await campo.fill('7890000000009');
  await lista.getByRole('button', { name: 'Adicionar' }).click();
  await expect(linhas.nth(2)).toContainText('Sem cadastro');

  await lista.getByRole('button', { name: 'Registrar chegada e conferir' }).click();
  await expect(page.getByRole('status').or(page.getByRole('alert')).first()).toBeVisible({ timeout: 15_000 });
  await expect
    .poll(async () => comBanco(async (db) => (await db.select({ sku: itensDevolucao.sku }).from(itensDevolucao).innerJoin(devolucoes, eq(devolucoes.id, itensDevolucao.devolucaoId)).where(eq(devolucoes.rastreio, rastreio))).map((u) => u.sku).sort()))
    .toEqual([sku, sku, skuRepetido.toUpperCase(), 'EAN 7890000000009'].sort());
  const evento = await comBanco(async (db) => {
    const [d] = await db.select({ id: devolucoes.id }).from(devolucoes).where(eq(devolucoes.rastreio, rastreio));
    const [e] = await db.select({ dados: eventosHistorico.dados }).from(eventosHistorico).where(eq(eventosHistorico.entidadeId, d.id));
    return e.dados as { produtos: { codigoUsado: string }[] };
  });
  expect(evento.produtos.map((p) => p.codigoUsado)).toEqual(['SKU', 'SKU', 'EAN']);
  // O produto lido por SKU e depois por EAN virou uma linha de 2 unidades.
  expect((await comBanco((db) => db.select({ sku: itensDevolucao.sku }).from(itensDevolucao).innerJoin(devolucoes, eq(devolucoes.id, itensDevolucao.devolucaoId)).where(eq(devolucoes.rastreio, rastreio)))).filter((u) => u.sku === sku)).toHaveLength(2);
});
