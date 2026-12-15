/**
 * (extra, E35, Frente A) A retirada do Full no fluxo novo, do lado do Operador, no celular e no computador: bipar, a foto da
 * etiqueta e as 12 de cada item (com 11 não envia; "Sem defeito" dispensa a Defeito), (extra, 11/12) o Vídeo de Prova de cada
 * item (com "Sempre", sem ele não envia), "Enviar para o Gestor analisar", a
 * decisão (pela fábrica: a tela do Gestor é da Frente B), "Guardei no estoque" com a foto do guardado, o cartão vermelho,
 * refazer foto depois do envio e o Gestor que só vê.
 */
import { and, eq } from 'drizzle-orm';
import { expect, test, type Page } from '@playwright/test';
import { configuracoes, evidencias, eventosHistorico, itensRetiradaFull, retiradasFull } from '../../src/db/schema';
import { FLUXO_DAS_RETIRADAS, FLUXO_RETIRADA_E35 } from '../../src/modules/retiradas/dominio';
import { criarProdutoTeste } from '../helpers/fabricas';
import { criarRetiradaV2, type OpcoesRetiradaV2 } from '../helpers/fabricas-retiradas';
import { abrirReceberPacote, aguardarHidratacao, codigoUnico, comBanco, entrarComo, semRolagemLateral, usuarioPorEmail, abrirRetiradaNaEmpresa } from './apoio';
import { esperarEnviada, fotoDeTeste, ROTULOS_DAS_12_FOTOS, tirarFotoV2, videoDeTeste } from './apoio-conferencia';
import { USUARIOS_E2E } from './dados';

test.use({ permissions: ['camera'], launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } });

function eanUnico(prefixo: string): string {
  return `${prefixo}${Date.now()}${Math.floor(Math.random() * 90 + 10)}`;
}

async function prepararRetirada(o: OpcoesRetiradaV2) {
  return comBanco(async (db) => criarRetiradaV2(db, await usuarioPorEmail(db, USUARIOS_E2E.operador.email), { etiqueta: codigoUnico('FULLV2'), ...o }));
}

async function linha(codigo: string) {
  return comBanco(async (db) => {
    const [r] = await db
      .select({ id: retiradasFull.id, situacao: retiradasFull.situacao, fluxo: retiradasFull.fluxoVersao, dadosVersao: retiradasFull.dadosVersao, guardadaEm: retiradasFull.guardadaEm })
      .from(retiradasFull)
      .where(eq(retiradasFull.codigo, codigo));
    return r;
  });
}

async function bipar(page: Page, ean: string) {
  await page.getByLabel('EAN do produto').fill(ean);
  await page.getByRole('button', { name: 'Somar', exact: true }).click();
}

/** Abre o painel das fotos do item (pelo cartão) e tira as fotos pedidas. */
async function fotografarItem(page: Page, descricao: string, rotulos: readonly string[]) {
  await page.getByRole('article', { name: descricao }).getByRole('button', { name: /Fotografar|Ver e refazer fotos/ }).click();
  const painel = page.getByRole('dialog');
  await expect(painel).toBeVisible();
  for (const rotulo of rotulos) await tirarFotoV2(page, rotulo);
  return painel;
}

/** (extra, 11/12) Abre o painel do item e manda o Vídeo de Prova (o arquivo de vídeo de teste). */
async function gravarVideo(page: Page, descricao: string) {
  const painel = await fotografarItem(page, descricao, []);
  await painel.getByLabel('Escolher arquivo de vídeo').setInputFiles(videoDeTeste());
  await esperarEnviada(page, 'Vídeo de Prova');
  await painel.getByRole('button', { name: 'Voltar aos itens' }).click();
  await expect(page.getByRole('article', { name: descricao })).toContainText('Vídeo de Prova: enviado');
}

test('jornada com a chave: bipar, etiqueta e 12 fotos por item (com 11 não envia; "Sem defeito"), enviar ao Gestor', async ({ page }) => {
  test.skip(FLUXO_DAS_RETIRADAS !== FLUXO_RETIRADA_E35, 'Só com FLUXO_DAS_RETIRADAS=2 (npm run test:e2e:v2r): a retirada nasce no fluxo novo.');
  test.setTimeout(420_000);
  const etiqueta = codigoUnico('FULLJ');
  const eanFone = eanUnico('791');
  const eanCabo = eanUnico('792');
  await comBanco(async (db) => {
    await criarProdutoTeste(db, { sku: codigoUnico('SKUJ'), ean: eanFone, descricao: 'Fone do fluxo novo' });
    await criarProdutoTeste(db, { sku: codigoUnico('SKUK'), ean: eanCabo, descricao: 'Cabo do fluxo novo' });
  });

  await entrarComo(page, USUARIOS_E2E.operador);
  await abrirReceberPacote(page);
  await page.getByLabel('Código de Rastreamento').fill(etiqueta);
  await page.getByRole('button', { name: 'Registrar chegada' }).click();
  const botaoFull = page.getByRole('button', { name: 'É retirada do Full' });
  await expect(botaoFull).toBeVisible();
  await page.waitForTimeout(800); // trava do toque duplo (0,7 s)
  await botaoFull.click();
  await abrirRetiradaNaEmpresa(page);
  await expect(page).toHaveURL(/\/fluxo\/retiradas-full\/RF-\d{6,}$/);
  const codigo = page.url().split('/').pop()!;
  expect((await linha(codigo)).fluxo).toBe(FLUXO_RETIRADA_E35);
  await expect(page.getByText('Retirada do Full: produtos voltando do armazém do Mercado Livre (pode incluir devoluções de clientes). Não tem reclamação nem NF de devolução. Bipe os itens, fotografe, grave o vídeo e envie para o Gestor analisar.')).toBeVisible();
  await page.waitForLoadState('networkidle');
  await semRolagemLateral(page);

  await bipar(page, eanFone);
  await expect(page.getByRole('status').filter({ hasText: 'Somado' })).toContainText('Fone do fluxo novo (1)');
  await bipar(page, eanCabo);
  await expect(page.getByRole('article', { name: 'Cabo do fluxo novo' })).toBeVisible();
  // Sem destino na tela do Operador: quem decide é o Gestor.
  await expect(page.getByRole('radio', { name: 'Estoque Bom' })).toHaveCount(0);

  const enviar = page.getByRole('button', { name: 'Enviar para o Gestor analisar' });
  expect((await enviar.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await expect(enviar).toBeDisabled();
  const falta = page.getByRole('list', { name: 'O que falta para enviar' });
  await expect(falta).toContainText('Etiqueta da retirada');

  await page.getByLabel('Tirar Foto da etiqueta', { exact: true }).setInputFiles(await fotoDeTeste('etiqueta-rf.jpg'));
  await esperarEnviada(page, 'Foto da etiqueta');

  // Item 1: 11 fotos (sem a Defeito) não bastam; "Sem defeito" dispensa a Defeito.
  const painel = await fotografarItem(
    page,
    'Fone do fluxo novo',
    ROTULOS_DAS_12_FOTOS.filter((r) => r !== 'Defeito'),
  );
  await expect(painel).toContainText('Fotos 11 de 12');
  await semRolagemLateral(page);
  await painel.getByRole('button', { name: 'Voltar aos itens' }).click();
  await expect(page.getByRole('article', { name: 'Fone do fluxo novo' })).toContainText('Fotos 11 de 12');
  await expect(enviar).toBeDisabled();
  await expect(falta).toContainText('Item 1');
  await page.getByRole('article', { name: 'Fone do fluxo novo' }).getByRole('button', { name: /Fotografar/ }).click();
  await page.getByRole('dialog').getByRole('checkbox', { name: /Sem defeito/ }).check();
  await expect(page.getByRole('article', { name: 'Fone do fluxo novo' })).toContainText('sem defeito');
  await page.getByRole('dialog').getByRole('button', { name: 'Voltar aos itens' }).click();

  // Item 2: as 12.
  await fotografarItem(page, 'Cabo do fluxo novo', ROTULOS_DAS_12_FOTOS);
  await page.getByRole('dialog').getByRole('button', { name: 'Voltar aos itens' }).click();
  await expect(page.getByRole('article', { name: 'Cabo do fluxo novo' })).toContainText('Fotos 12 de 12');

  // (extra, 11/12) Com as fotos, ainda falta o Vídeo de Prova de cada item.
  await expect(enviar).toBeDisabled();
  await expect(falta).toContainText('Item 1');
  await expect(falta).toContainText('falta o Vídeo de Prova');
  for (const descricao of ['Fone do fluxo novo', 'Cabo do fluxo novo']) await gravarVideo(page, descricao);

  // As fotos precisam ficar prontas no servidor (o worker processa; a tela pede os dados de novo sozinha).
  await expect(enviar).toBeEnabled({ timeout: 90_000 });
  await enviar.click();
  // O aviso vem pela URL e sai dela logo depois de mostrado (TirarConferidaDaUrl): confere a tela.
  await expect(page).toHaveURL(/\/bancada/);
  await expect(page.getByText(`${codigo} enviada para o Gestor analisar.`)).toBeVisible();
  const aguardando = page.getByRole('region', { name: /^Aguardando o Gestor/ }).getByRole('listitem').filter({ hasText: codigo });
  await expect(aguardando).toContainText('Retirada do Full');
  await expect(aguardando).toContainText('2 itens');
  expect(await linha(codigo)).toMatchObject({ situacao: 'AGUARDANDO_ANALISE', dadosVersao: 1 });
  await semRolagemLateral(page);
});

test('(extra, 11/12) com o vídeo "Sempre", não envia sem o Vídeo de Prova do item; com ele, envia', async ({ page }) => {
  test.setTimeout(180_000);
  // "Sempre" é o padrão (e o valor da produção); grava de novo para não depender da ordem dos testes.
  await comBanco((db) => db.insert(configuracoes).values({ id: 1, videoObrigatorio: 'SEMPRE' }).onConflictDoUpdate({ target: configuracoes.id, set: { videoObrigatorio: 'SEMPRE' } }));
  const descricao = 'Liquidificador com vídeo';
  const r = await prepararRetirada({ fotos: 'todas', itens: [{ descricao, eanLido: eanUnico('796'), quantidade: 1 }] });
  await entrarComo(page, USUARIOS_E2E.operador);
  await page.goto(`/fluxo/retiradas-full/${r.codigo}`);
  await page.waitForLoadState('networkidle');

  const cartao = page.getByRole('article', { name: descricao });
  await expect(cartao).toContainText('Fotos 12 de 12');
  await expect(cartao).toContainText('Vídeo de Prova: falta');
  const enviar = page.getByRole('button', { name: 'Enviar para o Gestor analisar' });
  await expect(enviar).toBeDisabled();
  await expect(page.locator('#motivo-envio-retirada')).toHaveText(`Falta: Item 1 (${descricao}): falta o Vídeo de Prova.`);
  await semRolagemLateral(page);

  const painel = await fotografarItem(page, descricao, []);
  const quadro = painel.getByRole('region', { name: 'Vídeo de Prova' });
  await expect(quadro).toContainText('Obrigatório nesta retirada.');
  await expect(quadro).toContainText('Grave em 1080p, com até 2 minutos.');
  await semRolagemLateral(page);
  await painel.getByLabel('Escolher arquivo de vídeo').setInputFiles(videoDeTeste());
  await esperarEnviada(page, 'Vídeo de Prova');
  await painel.getByRole('button', { name: 'Voltar aos itens' }).click();
  await expect(cartao).toContainText('Vídeo de Prova: enviado');

  await expect(enviar).toBeEnabled({ timeout: 30_000 });
  await enviar.click();
  await expect(page).toHaveURL(/\/bancada/);
  await expect(page.getByText(`${r.codigo} enviada para o Gestor analisar.`)).toBeVisible();
  expect((await linha(r.codigo)).situacao).toBe('AGUARDANDO_ANALISE');
  const videos = await comBanco((db) =>
    db
      .select({ item: evidencias.itemRetiradaId, conteudo: evidencias.tipoConteudo })
      .from(evidencias)
      .where(and(eq(evidencias.retiradaId, r.id), eq(evidencias.tipo, 'VIDEO_PROVA'))),
  );
  expect(videos).toEqual([{ item: r.itens[0], conteudo: 'video/mp4' }]);
});

test('decidida: a Bancada mostra em "Para guardar"; foto do guardado e "Guardei no estoque" concluem; só o Bom vai à planilha', async ({ page }) => {
  const r = await prepararRetirada({
    situacao: 'AGUARDANDO_GUARDAR',
    itens: [
      { descricao: 'Mouse para guardar', eanLido: eanUnico('793'), quantidade: 2 },
      { descricao: 'Teclado avariado', eanLido: eanUnico('794'), quantidade: 1 },
    ],
    decisao: [{ destino: 'BOM' }, { destino: 'PROBLEMA', motivo: 'AVARIADO' }],
  });
  await entrarComo(page, USUARIOS_E2E.operador);
  const cartao = page.getByRole('region', { name: /^Para guardar/ }).getByRole('listitem').filter({ hasText: r.codigo });
  await expect(cartao).toContainText('Retirada do Full');
  await expect(cartao).toContainText('3 itens');
  await expect(cartao).toContainText('Mista (Bom e Problema)');
  await expect(cartao).not.toHaveAttribute('data-vencida', 'sim');
  await semRolagemLateral(page);
  await cartao.getByRole('link', { name: `Guardar ${r.codigo}` }).click();
  await expect(page).toHaveURL(new RegExp(`/fluxo/retiradas-full/${r.codigo}$`));
  await page.waitForLoadState('networkidle');

  await expect(page.getByRole('region', { name: 'O Gestor decidiu' })).toBeVisible();
  await expect(page.getByRole('article', { name: 'Mouse para guardar' })).toContainText('Estoque Bom');
  await expect(page.getByRole('article', { name: 'Teclado avariado' })).toContainText('Estoque Problema');
  await expect(page.getByRole('article', { name: 'Teclado avariado' })).toContainText('Motivo: Avariado');
  const guardei = page.getByRole('button', { name: 'Guardei no estoque' });
  await expect(guardei).toBeDisabled();
  await expect(page.getByText('Tire a foto do produto guardado no estoque.')).toBeVisible();
  await expect(page.getByLabel('EAN do produto')).toHaveCount(0);
  await semRolagemLateral(page);

  await page.getByLabel('Tirar Foto do guardado', { exact: true }).setInputFiles(await fotoDeTeste('guardado-rf.jpg'));
  await esperarEnviada(page, 'Foto do guardado');
  await expect(guardei).toBeEnabled();
  expect((await guardei.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await guardei.click();
  // O aviso vem pela URL e sai dela logo depois de mostrado (TirarConferidaDaUrl): confere a tela.
  await expect(page).toHaveURL(/\/bancada/);
  await expect(page.getByText(`${r.codigo} guardada no estoque.`)).toBeVisible();
  await expect(page.getByRole('region', { name: /^Para guardar/ }).getByRole('listitem').filter({ hasText: r.codigo })).toHaveCount(0);

  const salvo = await comBanco(async (db) => {
    const [l] = await db.select().from(retiradasFull).where(eq(retiradasFull.codigo, r.codigo));
    const itens = await db.select().from(itensRetiradaFull).where(eq(itensRetiradaFull.retiradaId, l.id));
    const guardada = await db
      .select({ id: eventosHistorico.id })
      .from(eventosHistorico)
      .where(and(eq(eventosHistorico.entidadeId, l.id), eq(eventosHistorico.acao, 'retirada_full_guardada')));
    return {
      situacao: l.situacao,
      guardada: l.guardadaEm !== null,
      planilha: itens.map((i) => [i.destino, i.entrouNaPlanilhaEm !== null]).sort(),
      eventos: guardada.length,
    };
  });
  expect(salvo).toEqual({
    situacao: 'CONFERIDA',
    guardada: true,
    planilha: [
      ['BOM', true],
      ['PROBLEMA', false],
    ],
    eventos: 1,
  });

  // Conferida: só leitura, com a decisão por item.
  await page.goto(`/fluxo/retiradas-full/${r.codigo}`);
  await expect(page.getByText('Conferida', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Guardei no estoque' })).toHaveCount(0);
  await expect(page.getByTestId(/^destino-/).filter({ hasText: 'Estoque Problema' })).toContainText('Motivo: Avariado');
  await semRolagemLateral(page);
});

test('decidida ontem e não guardada: cartão vermelho na Bancada e "Guarde hoje" na retirada', async ({ page }) => {
  const ontem = new Date(Date.now() - 30 * 60 * 60 * 1000);
  const r = await prepararRetirada({ situacao: 'AGUARDANDO_GUARDAR', analisadaEm: ontem });
  await entrarComo(page, USUARIOS_E2E.operador);
  const cartao = page.getByRole('region', { name: /^Para guardar/ }).getByRole('listitem').filter({ hasText: r.codigo });
  await expect(cartao).toHaveAttribute('data-vencida', 'sim');
  await expect(cartao).toContainText('Guardar hoje: passou do dia da decisão');
  await expect(cartao).toContainText('Estoque Bom');
  await cartao.getByRole('link', { name: `Guardar ${r.codigo}` }).click();
  const decisao = page.getByRole('region', { name: 'O Gestor decidiu' });
  await expect(decisao).toHaveAttribute('data-vencida', 'sim');
  await expect(decisao).toContainText('Guarde hoje: decidida em');
  await semRolagemLateral(page);
});

test('aguardando o Gestor: itens só leitura; refazer uma foto avisa o Gestor (dados_versao sobe e fica no histórico)', async ({ page }) => {
  const r = await prepararRetirada({ situacao: 'AGUARDANDO_ANALISE', itens: [{ descricao: 'Caixa de som para refazer', eanLido: eanUnico('795'), quantidade: 1 }] });
  await entrarComo(page, USUARIOS_E2E.operador);
  const cartao = page.getByRole('region', { name: /^Aguardando o Gestor/ }).getByRole('listitem').filter({ hasText: r.codigo });
  await expect(cartao).toContainText('Retirada do Full');
  const ver = cartao.getByRole('link', { name: `Ver e refazer fotos ${r.codigo}` });
  await aguardarHidratacao(ver);
  await ver.click();
  await expect(page).toHaveURL(new RegExp(`/fluxo/retiradas-full/${r.codigo}$`));
  await page.waitForLoadState('networkidle');
  await expect(page.getByText(/Enviada para o Gestor/)).toBeVisible();
  await expect(page.getByLabel('EAN do produto')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Remover/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Enviar para o Gestor analisar' })).toHaveCount(0);

  const painel = await fotografarItem(page, 'Caixa de som para refazer', []);
  await expect(painel).toContainText('O Gestor verá a foto nova.');
  await expect(painel).toContainText('Fotos 12 de 12');
  await semRolagemLateral(page);
  await tirarFotoV2(page, 'Frente');
  await expect.poll(async () => (await linha(r.codigo)).dadosVersao, { timeout: 30_000 }).toBe(2);
  expect((await linha(r.codigo)).situacao).toBe('AGUARDANDO_ANALISE');
  const editada = await comBanco(async (db) =>
    db
      .select({ id: eventosHistorico.id })
      .from(eventosHistorico)
      .where(and(eq(eventosHistorico.entidadeId, r.id), eq(eventosHistorico.acao, 'retirada_full_editada_pelo_operador'))),
  );
  expect(editada).toHaveLength(1);
});

test('o Gestor abre a retirada para guardar só para ver: sem bipar, sem fotografar, sem "Guardei" (E36)', async ({ page }) => {
  const r = await prepararRetirada({ situacao: 'AGUARDANDO_GUARDAR' });
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto(`/fluxo/retiradas-full/${r.codigo}`);
  await expect(page.getByRole('heading', { level: 1, name: r.codigo })).toBeVisible();
  await expect(page.getByText('Aguardando guardar', { exact: true })).toBeVisible();
  await expect(page.getByText('Retirada do Full: produtos voltando do armazém do Mercado Livre (pode incluir devoluções de clientes). Não tem reclamação nem NF de devolução.', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Guardei no estoque' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Fotografar|Ver e refazer fotos/ })).toHaveCount(0);
  await expect(page.getByLabel('EAN do produto')).toHaveCount(0);
  await expect(page.getByLabel(/^Tirar /)).toHaveCount(0);
  await semRolagemLateral(page);
});
