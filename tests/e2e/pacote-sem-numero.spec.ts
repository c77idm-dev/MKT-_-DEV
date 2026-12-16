/**
 * (extra, E40, Suporte nº 132) "as vezes chega devolução aqui no armazen que nao tem nenhum numero de identificação, seria
 * bom se tivesse como nos darmos entrada - conferir eles - fazer todo o procedimento de fotos e videos e depois o gestor
 * ligar eles com venda certa e empresa." O Operador toca em "Pacote sem nenhum número" na Bancada (sem ler código), escolhe
 * o marketplace, informa os produtos e confere; o Gestor liga à venda (Identificar devolução) e à empresa (Mudar de
 * empresa). Roda no computador e no celular (390×844); cada teste usa os próprios EANs.
 */
import { randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { devolucoes, itensDevolucao } from '../../src/db/schema';
import { criarSemNumero } from '../../src/modules/devolucoes/recebimento';
import { validarProdutosInformados } from '../../src/modules/devolucoes/produtos-informados';
import { criarEmpresaTeste } from '../helpers/fabricas';
import { abrirHistorico, abrirReceberPacote, aguardarHidratacao, comBanco, entrarComo, semRolagemLateral, usuarioPorEmail } from './apoio';
import { conferirDevolucao } from './apoio-conferencia';
import { USUARIOS_E2E } from './dados';

const TRAVA_MS = 800; // a trava do toque duplo (0,7 s)
const SEM_NUMERO = 'Pacote sem nenhum número';
/** A segunda empresa (a mesma do empresas.spec): vem depois de "Empresa Teste" na ordem alfabética. */
const EMPRESA_B = 'Zeta E2E B';

function eanUnico(): string {
  return `79${String(Date.now()).slice(-9)}${Math.floor(Math.random() * 100).toString().padStart(2, '0')}`;
}

/** As devoluções que têm a unidade do EAN (sem cadastro, o SKU é "EAN …"): o pacote sem número não tem rastreio. */
async function peloEan(ean: string) {
  return comBanco(async (db) => {
    const ids = await db.selectDistinct({ id: itensDevolucao.devolucaoId }).from(itensDevolucao).where(eq(itensDevolucao.sku, `EAN ${ean}`));
    if (ids.length === 0) return [];
    return db
      .select({
        id: devolucoes.id,
        codigo: devolucoes.codigo,
        rastreio: devolucoes.rastreio,
        canal: devolucoes.canal,
        naoIdentificada: devolucoes.naoIdentificada,
        status: devolucoes.status,
        empresaId: devolucoes.empresaId,
        pedidos: devolucoes.pedidosExternos,
      })
      .from(devolucoes)
      .where(inArray(devolucoes.id, ids.map((i) => i.id)));
  });
}

/** Abre o Recebimento e toca em "Pacote sem nenhum número"; devolve a seção do pacote. */
async function abrirSemNumero(page: Page): Promise<Locator> {
  await abrirReceberPacote(page);
  const botao = page.getByRole('button', { name: SEM_NUMERO });
  await expect(botao).toBeVisible();
  expect((await botao.boundingBox())?.height ?? 0, 'alvo de toque de 44 px').toBeGreaterThanOrEqual(44);
  await page.waitForTimeout(TRAVA_MS);
  await botao.click();
  const secao = page.getByRole('region', { name: SEM_NUMERO });
  await expect(secao).toBeVisible();
  return secao;
}

test('o Operador dá entrada no pacote sem nenhum número, informa os produtos e confere; o toque duplo cria uma devolução só', async ({ page }) => {
  test.setTimeout(180_000);
  const ean = eanUnico();
  await entrarComo(page, USUARIOS_E2E.operador);
  const secao = await abrirSemNumero(page);
  // Sem código para ler: o campo do rastreio e a câmera saem da tela.
  await expect(page.getByLabel('Código de Rastreamento')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Ler com a câmera' })).toHaveCount(0);
  const grupo = secao.getByRole('group', { name: 'De qual marketplace?' });
  await expect(grupo).toBeVisible();
  await semRolagemLateral(page);
  await page.waitForTimeout(TRAVA_MS);
  await grupo.getByRole('button', { name: 'Shopee', exact: true }).click();
  const lista = secao.getByTestId('produtos-do-pacote');
  await expect(lista.getByRole('heading', { name: 'Quais produtos vieram?' })).toBeVisible();
  await page.waitForTimeout(TRAVA_MS);
  await lista.getByLabel('EAN do produto').fill(ean);
  await lista.getByRole('button', { name: 'Adicionar' }).click();
  await expect(page.getByTestId('produto-informado')).toContainText('Sem cadastro');
  for (const botao of await lista.getByRole('button').all()) expect((await botao.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await semRolagemLateral(page);
  expect(await peloEan(ean)).toHaveLength(0);

  await lista.getByRole('button', { name: 'Registrar chegada e conferir' }).dblclick();
  const cartao = page.getByTestId('cartao-resultado');
  await expect(cartao).toContainText('Chegada registrada');
  await expect(cartao).toContainText('(pacote sem nenhum número)');
  await expect(cartao).toContainText('(marketplace: Shopee)');
  await expect(cartao).toContainText(/Escreva DEV-\d+ no pacote/);
  await expect(page.getByRole('heading', { name: 'Fotos do pacote' })).toBeVisible();
  // O campo e o botão voltam para o próximo pacote.
  await expect(page.getByLabel('Código de Rastreamento')).toBeVisible();
  await expect(page.getByRole('button', { name: SEM_NUMERO })).toBeVisible();
  await semRolagemLateral(page);
  const criadas = await peloEan(ean);
  expect(criadas).toHaveLength(1);
  expect(criadas[0]).toMatchObject({ rastreio: null, canal: 'SHOPEE', naoIdentificada: true, status: 'AGUARDANDO_CONFERENCIA' });

  // "Conferir agora": o Operador segue direto, como no pacote de código desconhecido (E32).
  await page.waitForTimeout(TRAVA_MS);
  await cartao.getByRole('button', { name: 'Conferir agora' }).click();
  await expect(page).toHaveURL(new RegExp(`/fluxo/devolucoes/${criadas[0].codigo}/conferencia$`));
  await conferirDevolucao(page, criadas[0].codigo, ['BOM']);
  const [conferida] = await peloEan(ean);
  expect(conferida).toMatchObject({ naoIdentificada: true, status: 'AGUARDANDO_NF' });
});

test('"Voltar" sai do pacote sem número sem registrar nada; "Registrar sem informar produtos" deixa para o Gestor', async ({ page }) => {
  await entrarComo(page, USUARIOS_E2E.operador);
  let secao = await abrirSemNumero(page);
  await page.waitForTimeout(TRAVA_MS);
  await secao.getByRole('button', { name: 'Voltar' }).click();
  await expect(page.getByRole('region', { name: SEM_NUMERO })).toHaveCount(0);
  await expect(page.getByLabel('Código de Rastreamento')).toBeVisible();

  await page.waitForTimeout(TRAVA_MS);
  await page.getByRole('button', { name: SEM_NUMERO }).click();
  secao = page.getByRole('region', { name: SEM_NUMERO });
  await page.waitForTimeout(TRAVA_MS);
  await secao.getByRole('button', { name: 'Não sei', exact: true }).click();
  await page.waitForTimeout(TRAVA_MS);
  await secao.getByRole('button', { name: 'Registrar sem informar produtos (o Gestor liga depois)' }).click();
  const cartao = page.getByTestId('cartao-resultado');
  await expect(cartao).toContainText('Pacote sem número registrado');
  await expect(cartao).toContainText('o Gestor liga à venda e à empresa certas depois');
  // Sem unidades, não há "Conferir agora" (o Gestor liga antes); as fotos do pacote, sim.
  await expect(cartao.getByRole('button', { name: 'Conferir agora' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Fotos do pacote' })).toBeVisible();
  await semRolagemLateral(page);
});

test('o Gestor liga o pacote sem número à venda certa (Identificar) e à empresa certa (Mudar de empresa)', async ({ page }) => {
  test.setTimeout(120_000);
  const ean = eanUnico();
  const pedido = `SHP-${ean}`;
  const { b, criada } = await comBanco(async (db) => {
    const a = await criarEmpresaTeste(db);
    const b = await criarEmpresaTeste(db, { nome: EMPRESA_B });
    const operador = await usuarioPorEmail(db, USUARIOS_E2E.operador.email);
    const criada = await criarSemNumero(db, randomUUID(), operador, a, new Date(), 'SHOPEE', { itens: validarProdutosInformados([{ ean, quantidade: 2 }]) });
    return { b, criada };
  });
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto(`/fluxo/devolucoes/${criada.codigo}`);
  await expect(page.getByText('Não identificada').first()).toBeVisible();
  await abrirHistorico(page.getByTestId('secao-historico'));
  await expect(page.getByTestId('secao-historico')).toContainText('(pacote sem nenhum número)');

  // Identificar: a empresa de hoje e o caminho para o "Mudar de empresa".
  const formulario = page.getByRole('form', { name: 'Identificar devolução' });
  await expect(formulario.getByTestId('identificar-empresa')).toContainText('Empresa de hoje: Empresa Teste');
  await expect(formulario.getByTestId('identificar-unidades-informadas')).toContainText('2 unidades');
  await semRolagemLateral(page);
  await formulario.getByLabel('Número do pedido (obrigatório)').fill(pedido);
  await formulario.getByRole('button', { name: 'Salvar identificação' }).click();
  await expect(page).toHaveURL(/ok=identificada/);
  const identificada = (await peloEan(ean))[0];
  expect(identificada).toMatchObject({ naoIdentificada: false, canal: 'SHOPEE', pedidos: [pedido] });

  // Mudar de empresa, no Corrigir (Gestor).
  const bloco = page.locator('details#corrigir');
  const resumo = bloco.locator('summary');
  await aguardarHidratacao(resumo);
  await resumo.click();
  await expect(bloco).toHaveAttribute('open', '');
  const mudar = bloco.getByRole('form', { name: 'Mudar de empresa (extra)' });
  await mudar.getByLabel('Nova empresa').selectOption({ label: EMPRESA_B });
  await mudar.getByLabel('Motivo').fill('Venda da outra empresa');
  await mudar.getByRole('button', { name: `Mudar para ${EMPRESA_B}` }).click();
  await expect(page).toHaveURL(new RegExp(`/fluxo/devolucoes/${criada.codigo}\\?ok=empresa_alterada$`));
  const [mudada] = await peloEan(ean);
  expect(mudada).toMatchObject({ empresaId: b, naoIdentificada: false, pedidos: [pedido] });
});

test('o link "Mudar de empresa" do Identificar abre o Corrigir (Gestor)', async ({ page }) => {
  const ean = eanUnico();
  const criada = await comBanco(async (db) => {
    const a = await criarEmpresaTeste(db);
    await criarEmpresaTeste(db, { nome: EMPRESA_B });
    const operador = await usuarioPorEmail(db, USUARIOS_E2E.operador.email);
    return criarSemNumero(db, randomUUID(), operador, a, new Date(), null, { itens: validarProdutosInformados([{ ean, quantidade: 1 }]) });
  });
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto(`/fluxo/devolucoes/${criada.codigo}`);
  const link = page.getByRole('form', { name: 'Identificar devolução' }).getByRole('link', { name: /Mudar de empresa/ });
  await aguardarHidratacao(page.locator('details#corrigir summary'));
  await link.click();
  await expect(page.locator('details#corrigir')).toHaveAttribute('open', '');
  await expect(page.getByRole('form', { name: 'Mudar de empresa (extra)' })).toBeVisible();
});
