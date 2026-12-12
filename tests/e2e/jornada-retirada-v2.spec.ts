/**
 * (extra, E35, integração §12.5) A jornada inteira da Retirada do Full no fluxo novo, tudo pela tela, no celular e no
 * computador, com o servidor ligado na chave (`npm run test:e2e:v2r`): o Operador abre a retirada pelo Receber pacote, bipa
 * dois produtos, fotografa a etiqueta e as 12 de cada item, grava o Vídeo de Prova de cada item ((extra, 11/12)) e envia; o Gestor decide em /fluxo/analise (um item no Estoque Bom,
 * o outro no Estoque Problema); o Operador tira a foto do guardado e toca em "Guardei no estoque"; a planilha "Volta ao
 * armazém" traz só o Bom e a lista "Estoque Problema das retiradas" só o outro; o Histórico do Gestor e a linha do tempo da
 * retirada mostram tudo; e a conversa da retirada vai e volta entre os dois.
 */
import { eq } from 'drizzle-orm';
import { expect, test, type Page } from '@playwright/test';
import { itensRetiradaFull, retiradasFull } from '../../src/db/schema';
import { FLUXO_DAS_RETIRADAS, FLUXO_RETIRADA_E35 } from '../../src/modules/retiradas/dominio';
import { hojeEmBrasilia } from '../../src/modules/volta-armazem/dominio';
import { criarProdutoTeste } from '../helpers/fabricas';
import { abrirHistorico, abrirReceberPacote, aguardarHidratacao, codigoUnico, comBanco, entrarComo, semRolagemLateral, abrirRetiradaNaEmpresa } from './apoio';
import { esperarEnviada, fotoDeTeste, ROTULOS_DAS_12_FOTOS, tirarFotoV2, videoDeTeste } from './apoio-conferencia';
import { USUARIOS_E2E } from './dados';

test.use({ permissions: ['camera'], launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } });

function eanUnico(prefixo: string): string {
  return `${prefixo}${Date.now()}${Math.floor(Math.random() * 90 + 10)}`;
}

async function trocarPara(page: Page, usuario: (typeof USUARIOS_E2E)[keyof typeof USUARIOS_E2E]) {
  await page.context().clearCookies();
  await entrarComo(page, usuario);
}

async function retiradaNoBanco(codigo: string) {
  return comBanco(async (db) => {
    const [r] = await db.select().from(retiradasFull).where(eq(retiradasFull.codigo, codigo));
    const itens = await db.select().from(itensRetiradaFull).where(eq(itensRetiradaFull.retiradaId, r.id)).orderBy(itensRetiradaFull.criadoEm, itensRetiradaFull.id);
    return { ...r, itens };
  });
}

async function escreverNaConversa(page: Page, texto: string) {
  const conversa = page.getByTestId('conversa-retirada');
  const campo = conversa.getByLabel('Mensagem', { exact: true });
  await aguardarHidratacao(campo);
  await campo.fill(texto);
  await conversa.getByRole('button', { name: 'Enviar' }).click();
  await expect(conversa.getByTestId('mensagem').filter({ hasText: texto })).toContainText('enviada');
}

test('jornada da Retirada do Full no fluxo novo: Operador envia, Gestor decide, Operador guarda; planilha, Problema, Histórico e conversa', async ({
  page,
}) => {
  test.skip(FLUXO_DAS_RETIRADAS !== FLUXO_RETIRADA_E35, 'Só com FLUXO_DAS_RETIRADAS=2 (npm run test:e2e:v2r): a retirada nasce no fluxo novo.');
  // 24 fotos + a etiqueta + a do guardado, cada uma processada pelo worker, e três trocas de usuário.
  test.setTimeout(600_000);
  const sufixo = codigoUnico('J');
  const bom = `Luminária da jornada ${sufixo}`;
  const problema = `Ventilador da jornada ${sufixo}`;
  const eanBom = eanUnico('796');
  const eanProblema = eanUnico('797');
  await comBanco(async (db) => {
    await criarProdutoTeste(db, { sku: codigoUnico('SKUL'), ean: eanBom, descricao: bom });
    await criarProdutoTeste(db, { sku: codigoUnico('SKUV'), ean: eanProblema, descricao: problema });
  });

  // 1. Operador: Receber pacote › "É retirada do Full" abre a retirada, já no fluxo novo.
  await entrarComo(page, USUARIOS_E2E.operador);
  await abrirReceberPacote(page);
  await page.getByLabel('Código de Rastreamento').fill(codigoUnico('FULLJR'));
  await page.getByRole('button', { name: 'Registrar chegada' }).click();
  const botaoFull = page.getByRole('button', { name: 'É retirada do Full' });
  await expect(botaoFull).toBeVisible();
  await page.waitForTimeout(800); // trava do toque duplo (0,7 s)
  await botaoFull.click();
  await abrirRetiradaNaEmpresa(page);
  await expect(page).toHaveURL(/\/fluxo\/retiradas-full\/RF-\d{6,}$/);
  const codigo = page.url().split('/').pop()!;
  const criada = await retiradaNoBanco(codigo);
  expect(criada.fluxoVersao).toBe(FLUXO_RETIRADA_E35);
  const empresaId = criada.empresaId!;
  await expect(page.getByText('Retirada do Full: produtos voltando do armazém do Mercado Livre (pode incluir devoluções de clientes). Não tem reclamação nem NF de devolução. Bipe os itens, fotografe, grave o vídeo e envie para o Gestor analisar.')).toBeVisible();
  await page.waitForLoadState('networkidle');

  // Bipa os dois produtos.
  for (const [ean, descricao] of [
    [eanBom, bom],
    [eanProblema, problema],
  ]) {
    await page.getByLabel('EAN do produto').fill(ean);
    await page.getByRole('button', { name: 'Somar', exact: true }).click();
    await expect(page.getByRole('article', { name: descricao })).toBeVisible();
  }

  // A etiqueta da retirada, as 12 e (extra, 11/12) o Vídeo de Prova de cada item.
  await page.getByLabel('Tirar Foto da etiqueta', { exact: true }).setInputFiles(await fotoDeTeste('etiqueta-jornada.jpg'));
  await esperarEnviada(page, 'Foto da etiqueta');
  for (const descricao of [bom, problema]) {
    await page.getByRole('article', { name: descricao }).getByRole('button', { name: /Fotografar/ }).click();
    const painel = page.getByRole('dialog');
    await expect(painel).toBeVisible();
    for (const rotulo of ROTULOS_DAS_12_FOTOS) await tirarFotoV2(page, rotulo);
    await expect(painel).toContainText('Fotos 12 de 12');
    await expect(painel.getByRole('region', { name: 'Vídeo de Prova' })).toContainText('Obrigatório nesta retirada.');
    await painel.getByLabel('Escolher arquivo de vídeo').setInputFiles(videoDeTeste());
    await esperarEnviada(page, 'Vídeo de Prova');
    await painel.getByRole('button', { name: 'Voltar aos itens' }).click();
    await expect(page.getByRole('article', { name: descricao })).toContainText('Fotos 12 de 12');
    await expect(page.getByRole('article', { name: descricao })).toContainText('Vídeo de Prova: enviado');
  }
  await semRolagemLateral(page);

  // Envia ao Gestor (as fotos precisam estar prontas no servidor).
  const enviar = page.getByRole('button', { name: 'Enviar para o Gestor analisar' });
  await expect(enviar).toBeEnabled({ timeout: 120_000 });
  await enviar.click();
  // O aviso vem pela URL e sai dela logo depois de mostrado (TirarConferidaDaUrl): confere a tela.
  await expect(page).toHaveURL(/\/bancada/);
  await expect(page.getByText(`${codigo} enviada para o Gestor analisar.`)).toBeVisible();
  await expect(page.getByRole('region', { name: /^Aguardando o Gestor/ }).getByRole('listitem').filter({ hasText: codigo })).toContainText('Retirada do Full');
  expect((await retiradaNoBanco(codigo)).situacao).toBe('AGUARDANDO_ANALISE');

  // Conversa: o Operador pergunta na página da retirada.
  await page.goto(`/fluxo/retiradas-full/${codigo}`);
  await escreverNaConversa(page, `O ventilador veio com a grade solta (${sufixo}).`);

  // 2. Gestor: a RF em "Para decidir", o painel com as fotos, um item Bom e o outro Problema.
  await trocarPara(page, USUARIOS_E2E.gestor);
  await page.goto(`/fluxo/analise?empresa=${empresaId}`);
  await expect(page.getByRole('heading', { level: 1, name: /Análise: Estoque Bom ou Estoque Problema/ })).toBeVisible();
  const naFila = page.getByRole('region', { name: /Para decidir/ }).getByRole('link', { name: new RegExp(`^${codigo}\\b`) }).locator('visible=true').first();
  await expect(naFila).toBeVisible();
  await semRolagemLateral(page);
  await naFila.click();
  await expect(page).toHaveURL(new RegExp(`codigo=${codigo}`));
  const painel = page.getByRole('complementary', { name: `Decisão da ${codigo}` });
  await expect(painel.getByTestId('secao-analise-retirada')).toBeVisible();
  await expect(painel.getByText('12/12 fotos prontas.')).toHaveCount(2);
  // (extra, 11/12) O Vídeo de Prova de cada item também está na análise.
  await expect(painel.getByTestId(/^video-analise-/)).toHaveCount(2);
  await expect(painel.getByRole('link', { name: 'Ampliar a foto Etiqueta da retirada' })).toBeVisible();
  const ajustar = painel.getByText('Ajustar por item');
  await aguardarHidratacao(ajustar);
  await ajustar.click();
  const grupoBom = painel.getByRole('group', { name: new RegExp(bom) });
  const grupoProblema = painel.getByRole('group', { name: new RegExp(problema) });
  await grupoBom.getByLabel('Bom', { exact: true }).check();
  await grupoProblema.getByLabel('Problema', { exact: true }).check();
  await grupoProblema.getByLabel('Motivo (se Problema)').selectOption({ label: 'Avariado' });
  await painel.getByRole('button', { name: 'Salvar a decisão por item' }).click();
  await expect(painel.getByTestId('decisao-atual')).toContainText('Mista');
  let banco = await retiradaNoBanco(codigo);
  expect(banco.situacao).toBe('AGUARDANDO_GUARDAR');
  // Os itens na ordem em que foram bipados: a luminária, depois o ventilador.
  expect(banco.itens.map((i) => [i.destino, i.motivo])).toEqual([
    ['BOM', null],
    ['PROBLEMA', 'AVARIADO'],
  ]);
  await semRolagemLateral(page);

  // O Gestor lê a pergunta e responde na página da retirada.
  await page.goto(`/fluxo/retiradas-full/${codigo}`);
  const conversaGestor = page.getByTestId('conversa-retirada');
  await expect(conversaGestor.getByTestId('mensagem').filter({ hasText: 'grade solta' })).toContainText(/Operador · Operador Teste/);
  await escreverNaConversa(page, `Pode guardar: o ventilador vai para o Estoque Problema (${sufixo}).`);

  // 3. Operador: "Para guardar" na Bancada, a foto do guardado e "Guardei no estoque".
  await trocarPara(page, USUARIOS_E2E.operador);
  const paraGuardar = page.getByRole('region', { name: /^Para guardar/ }).getByRole('listitem').filter({ hasText: codigo });
  await expect(paraGuardar).toContainText('Retirada do Full');
  await expect(paraGuardar).toContainText('Mista (Bom e Problema)');
  await paraGuardar.getByRole('link', { name: `Guardar ${codigo}` }).click();
  await expect(page).toHaveURL(new RegExp(`/fluxo/retiradas-full/${codigo}$`));
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('article', { name: bom })).toContainText('Estoque Bom');
  await expect(page.getByRole('article', { name: problema })).toContainText('Motivo: Avariado');
  // A resposta do Gestor chegou à conversa do Operador.
  await expect(page.getByTestId('conversa-retirada').getByTestId('mensagem').filter({ hasText: 'Pode guardar' })).toContainText(/Gestor · Gestora Teste/);
  await page.getByLabel('Tirar Foto do guardado', { exact: true }).setInputFiles(await fotoDeTeste('guardado-jornada.jpg'));
  await esperarEnviada(page, 'Foto do guardado');
  const guardei = page.getByRole('button', { name: 'Guardei no estoque' });
  await expect(guardei).toBeEnabled();
  await guardei.click();
  // O aviso vem pela URL e sai dela logo depois de mostrado (TirarConferidaDaUrl): confere a tela.
  await expect(page).toHaveURL(/\/bancada/);
  await expect(page.getByText(`${codigo} guardada no estoque.`)).toBeVisible();
  banco = await retiradaNoBanco(codigo);
  expect(banco.situacao).toBe('CONFERIDA');
  expect(banco.guardadaEm).not.toBeNull();
  await semRolagemLateral(page);

  // 4. Gestor: a planilha "Volta ao armazém" traz só o Bom; o Problema está na lista das retiradas.
  await trocarPara(page, USUARIOS_E2E.gestor);
  const hoje = hojeEmBrasilia();
  await page.goto(`/fluxo/estoque-bom?de=${hoje}&ate=${hoje}&empresa=${empresaId}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Estoque Bom' })).toBeVisible();
  await expect(page.getByRole('article').filter({ hasText: bom })).toHaveCount(1);
  await expect(page.getByRole('article').filter({ hasText: problema })).toHaveCount(0);

  await page.goto(`/fluxo/retiradas-full/problema?empresa=${empresaId}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Estoque Problema das retiradas' })).toBeVisible();
  await page.getByLabel('Código da retirada').fill(codigo);
  await page.getByRole('button', { name: 'Filtrar' }).click();
  await expect(page.getByRole('article').filter({ hasText: problema })).toContainText('Avariado');
  await expect(page.getByRole('article').filter({ hasText: bom })).toHaveCount(0);
  await semRolagemLateral(page);

  // 5. Histórico do Gestor e a linha do tempo da retirada, do envio ao "Guardei".
  await page.goto(`/fluxo/historico?empresa=${empresaId}`);
  const noHistorico = page.getByRole('link', { name: new RegExp(`^${codigo}\\b`) }).locator('visible=true').first();
  await expect(noHistorico).toBeVisible();
  await noHistorico.click();
  await expect(page).toHaveURL(new RegExp(`linha=${codigo}`));
  // (extra, 08/12) O histórico começa recolhido: abre antes de olhar dentro.
  const linhaDoTempo = await abrirHistorico(page.getByTestId('secao-historico-retirada'));
  for (const rotulo of [
    'Retirada do Full registrada',
    'Retirada enviada para o Gestor analisar',
    'Gestor decidiu o estoque dos itens da retirada',
    'Operador guardou a retirada no estoque',
  ]) {
    await expect(linhaDoTempo.getByText(rotulo).first()).toBeVisible();
  }
  await semRolagemLateral(page);

  // Na página da retirada (Conferida): a linha do tempo e a conversa com as duas mensagens.
  await page.goto(`/fluxo/retiradas-full/${codigo}`);
  await expect(page.getByText('Conferida', { exact: true })).toBeVisible();
  await expect((await abrirHistorico(page.getByTestId('secao-historico-retirada'))).getByText('Operador guardou a retirada no estoque').first()).toBeVisible();
  const conversa = page.getByTestId('conversa-retirada');
  await expect(conversa.getByTestId('mensagem').filter({ hasText: 'grade solta' })).toBeVisible();
  await expect(conversa.getByTestId('mensagem').filter({ hasText: 'Pode guardar' })).toBeVisible();
  await semRolagemLateral(page);
});
