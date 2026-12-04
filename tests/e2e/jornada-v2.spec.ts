/**
 * (extra, E34) A jornada do fluxo novo inteira pela tela, sem atalho no banco entre os passos: o Operador registra a chegada
 * na Bancada, tira as 12 fotos e o Vídeo de Prova e envia; o Gestor decide em /fluxo/analise (Estoque Problema com motivo);
 * o Operador tira a foto do guardado e toca em "Guardei no estoque"; a devolução vai para Aguardando NF.
 * A devolução nasce pela fábrica e é levada ao fluxo 2 antes da chegada, então o teste vale com a chave em 1 ou em 2.
 */
import { asc, eq } from 'drizzle-orm';
import { expect, test } from '@playwright/test';
import { devolucoes, eventosHistorico, itensDevolucao } from '../../src/db/schema';
import { criarDevolucaoTeste, criarProdutoTeste, empresaPadraoTeste } from '../helpers/fabricas';
import { abrirReceberPacote, aguardarHidratacao, codigoUnico, comBanco, entrarComo, semRolagemLateral, usuarioPorEmail } from './apoio';
import { EAN_TESTE, esperarEnviada, fotoDeTeste, ROTULOS_DAS_12_FOTOS, tirarFotoV2, videoDeTeste } from './apoio-conferencia';
import { USUARIOS_E2E } from './dados';

test('jornada do fluxo novo pela tela: chegada, 12 fotos, decisão do Gestor, "Guardei" e Aguardando NF', async ({ page, browser }) => {
  test.setTimeout(300_000);
  const rastreio = codigoUnico('JV2');
  const { id, codigo, empresaId } = await comBanco(async (db) => {
    const operador = await usuarioPorEmail(db, USUARIOS_E2E.operador.email);
    const sku = codigoUnico('SKU');
    await criarProdutoTeste(db, { sku, ean: EAN_TESTE, descricao: 'Caixa de som de teste' });
    const criada = await criarDevolucaoTeste(db, operador, { rastreio, itens: [{ sku, quantidade: 2 }] });
    // Pendente de chegada: o fluxo 2 aceita este status (o CHECK só barra os status novos no fluxo 1).
    await db.update(devolucoes).set({ fluxoVersao: 2 }).where(eq(devolucoes.id, criada.id));
    return { ...criada, empresaId: await empresaPadraoTeste(db) };
  });

  // 1. Operador: chegada pela Bancada e "Conferir agora".
  await entrarComo(page, USUARIOS_E2E.operador);
  await abrirReceberPacote(page);
  await page.getByLabel('Código de Rastreamento').fill(rastreio);
  await page.getByRole('button', { name: 'Registrar chegada' }).click();
  const cartao = page.getByTestId('cartao-resultado');
  await expect(cartao).toContainText('Chegada registrada');
  await page.waitForTimeout(800); // trava do toque duplo (0,7 s)
  await cartao.getByRole('button', { name: 'Conferir agora' }).click();
  await expect(page).toHaveURL(new RegExp(`/fluxo/devolucoes/${codigo}/conferencia$`));
  await page.waitForLoadState('networkidle'); // hidratação: o onChange das vagas precisa existir

  // 2. As 12 fotos, a unidade 2 ausente e o Vídeo de Prova; envia ao Gestor.
  for (const rotulo of ROTULOS_DAS_12_FOTOS) await tirarFotoV2(page, rotulo);
  const unidade2 = page.getByRole('region', { name: 'Unidade 2', exact: true });
  await unidade2.getByRole('button', { name: 'Não veio no pacote (ausente)' }).click();
  await expect(unidade2.getByText('Unidade marcada como ausente')).toBeVisible();
  await page.getByLabel('Escolher arquivo de vídeo').setInputFiles(videoDeTeste());
  await esperarEnviada(page, 'Vídeo de Prova');
  await semRolagemLateral(page);
  const enviar = page.getByRole('button', { name: 'Enviar para o Gestor analisar' });
  await expect(enviar).toBeEnabled({ timeout: 120_000 });
  await enviar.click();
  await expect(page).toHaveURL(/\/bancada/);
  await expect(page.getByRole('status').filter({ hasText: `${codigo} enviada para o Gestor analisar.` })).toBeVisible();

  // 3. Gestor: decide Estoque Problema (Avariado) na análise.
  const contexto = await browser.newContext();
  const gestor = await contexto.newPage();
  await entrarComo(gestor, USUARIOS_E2E.gestor);
  await gestor.goto(`/fluxo/analise?empresa=${empresaId}`);
  await gestor.getByRole('link', { name: new RegExp(`^${codigo}\\b`) }).first().click();
  const painel = gestor.getByRole('complementary', { name: `Decisão da ${codigo}` });
  await expect(painel.getByText('12/12 fotos prontas.', { exact: false })).toBeVisible();
  const problema = painel.getByRole('button', { name: 'Estoque Problema', exact: true });
  await aguardarHidratacao(problema);
  await problema.click();
  await painel.getByLabel('Motivo do problema').selectOption({ label: 'Avariado' });
  await painel.getByRole('button', { name: 'Confirmar Estoque Problema' }).click();
  await expect(painel.getByTestId('decisao-atual')).toContainText('Estoque Problema');
  await contexto.close();

  // 4. Operador: a decisão chega na Bancada; foto do guardado e "Guardei no estoque".
  await page.reload();
  const paraGuardar = page.getByRole('region', { name: /^Para guardar/ });
  await expect(paraGuardar).toContainText('Estoque Problema');
  await paraGuardar.getByRole('link', { name: `Guardar ${codigo}` }).click();
  await expect(page.getByRole('region', { name: 'O Gestor decidiu' })).toContainText('Estoque Problema');
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Tirar Foto do guardado', { exact: true }).setInputFiles(await fotoDeTeste('guardado.jpg'));
  await esperarEnviada(page, 'Foto do guardado');
  const guardei = page.getByRole('button', { name: 'Guardei no estoque' });
  await expect(guardei).toBeEnabled();
  await guardei.click();
  await expect(page).toHaveURL(/\/bancada/);
  await expect(page.getByRole('status').filter({ hasText: `${codigo} guardada no estoque.` })).toBeVisible();

  // 5. No banco: Aguardando NF, a unidade 1 em Problema (Avariado), a 2 ausente; o histórico tem os três passos.
  const final = await comBanco(async (db) => {
    const [d] = await db.select({ status: devolucoes.status, fluxo: devolucoes.fluxoVersao }).from(devolucoes).where(eq(devolucoes.id, id));
    const itens = await db
      .select({ status: itensDevolucao.status, destino: itensDevolucao.destino, motivo: itensDevolucao.motivo })
      .from(itensDevolucao)
      .where(eq(itensDevolucao.devolucaoId, id))
      .orderBy(asc(itensDevolucao.unidade));
    const acoes = (await db.select({ acao: eventosHistorico.acao }).from(eventosHistorico).where(eq(eventosHistorico.entidadeId, id))).map((e) => e.acao);
    return { ...d, itens, acoes };
  });
  expect(final.status).toBe('AGUARDANDO_NF');
  expect(final.fluxo).toBe(2);
  expect(final.itens).toEqual([
    { status: 'AGUARDANDO_NF', destino: 'PROBLEMA', motivo: 'AVARIADO' },
    { status: 'AUSENTE', destino: null, motivo: 'AUSENTE' },
  ]);
  expect(final.acoes).toEqual(expect.arrayContaining(['analise_decidida']));
});
