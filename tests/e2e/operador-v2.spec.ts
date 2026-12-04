/**
 * (extra, E34, Frente A) O Operador no fluxo novo, no celular e no computador: 12 fotos por pacote (bloqueio com 11), envio
 * para o Gestor, a decisão (pela fábrica, a tela do Gestor é da Frente B), "Guardei no estoque" com a foto do guardado,
 * edição antes e depois da decisão, "Guardei" com a decisão trocada, cartão vermelho e as abas por empresa.
 */
import { and, eq } from 'drizzle-orm';
import { expect, test } from '@playwright/test';
import { devolucoes, eventosHistorico } from '../../src/db/schema';
import { criarUsuario } from '../../src/modules/auth/usuarios';
import { criarEmpresaTeste, empresaPadraoTeste, vincularUsuarioEmpresa } from '../helpers/fabricas';
import { criarEvidenciaTeste } from '../helpers/fabricas-conferencia';
import { aguardarHidratacao, codigoUnico, comBanco, entrarComo, semRolagemLateral, usuarioPorEmail } from './apoio';
import { decidirPelaFabrica, esperarEnviada, fotoDeTeste, prepararDevolucaoV2, tirarFotoV2, videoDeTeste } from './apoio-conferencia';
import { USUARIOS_E2E } from './dados';

const ROTULOS_12 = ['Frente', 'Verso', 'Lado E', 'Lado D', 'Topo', 'Base', 'Embalagem', 'Defeito', 'Etiq. 1', 'Etiq. 2', 'Etiq. 3', 'Código'];

async function situacao(id: string) {
  return comBanco(async (db) => {
    const [d] = await db
      .select({ status: devolucoes.status, dadosVersao: devolucoes.dadosVersao, editada: devolucoes.editadaAposDecisaoEm, guardadaEm: devolucoes.guardadaEm })
      .from(devolucoes)
      .where(eq(devolucoes.id, id));
    return d;
  });
}

async function fotoGuardadoPronta(devolucaoId: string) {
  await comBanco(async (db) => {
    const operador = await usuarioPorEmail(db, USUARIOS_E2E.operador.email);
    await criarEvidenciaTeste(db, { devolucaoId, tipo: 'GUARDADO', situacao: 'PRONTA', usuarioId: operador.id });
  });
}

test('jornada: 12 fotos (com 11 não envia), envio ao Gestor, decisão, foto do guardado e "Guardei no estoque"', async ({ page }) => {
  test.setTimeout(300_000);
  const d = await prepararDevolucaoV2({ status: 'AGUARDANDO_CONFERENCIA', naFrenteDaFila: true });
  await entrarComo(page, USUARIOS_E2E.operador);
  const item = page.getByRole('region', { name: /^Esperando conferência/ }).getByRole('listitem').filter({ hasText: d.codigo });
  const conferir = item.getByRole('button', { name: `Conferir ${d.codigo}` });
  // O botão só vale depois da hidratação e da trava do toque duplo (0,7 s, E27).
  await aguardarHidratacao(conferir);
  await page.waitForTimeout(800);
  await conferir.click();
  await expect(page).toHaveURL(new RegExp(`/fluxo/devolucoes/${d.codigo}/conferencia$`));
  await expect(page.getByRole('heading', { level: 1, name: d.codigo })).toBeVisible();
  await page.waitForLoadState('networkidle'); // hidratação: o onChange das vagas precisa existir
  await semRolagemLateral(page);
  // As vagas têm alvo de toque de 44 px ou mais.
  expect((await page.getByRole('group', { name: 'Foto Frente', exact: true }).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);

  for (const rotulo of ROTULOS_12.slice(0, 11)) await tirarFotoV2(page, rotulo);
  await page.getByLabel('Escolher arquivo de vídeo').setInputFiles(videoDeTeste());
  await esperarEnviada(page, 'Vídeo de Prova');
  const enviar = page.getByRole('button', { name: 'Enviar para o Gestor analisar' });
  await expect(enviar).toBeDisabled();
  await expect(page.getByText('Falta: Foto do código de barras.')).toBeVisible();
  await expect(page.getByRole('progressbar', { name: 'Fotos tiradas: 11 de 12' })).toBeVisible();

  await tirarFotoV2(page, 'Código');
  await expect(page.getByRole('progressbar', { name: 'Fotos tiradas: 12 de 12' })).toBeVisible();
  // O envio só vai com as 12 fotos processadas (o worker do e2e processa; a tela pede os dados de novo).
  await expect(enviar).toBeEnabled({ timeout: 120_000 });
  await enviar.click();
  await expect(page).toHaveURL(/\/bancada/);
  await expect(page.getByRole('status').filter({ hasText: `${d.codigo} enviada para o Gestor analisar.` })).toBeVisible();
  await expect(page.getByRole('region', { name: /^Aguardando o Gestor/ })).toContainText(d.codigo);
  expect((await situacao(d.id)).status).toBe('AGUARDANDO_ANALISE');

  await decidirPelaFabrica(d.id, 'BOM');
  await page.reload();
  const paraGuardar = page.getByRole('region', { name: /^Para guardar/ });
  await expect(paraGuardar).toContainText('Estoque Bom');
  await paraGuardar.getByRole('link', { name: `Guardar ${d.codigo}` }).click();
  await expect(page.getByRole('region', { name: 'O Gestor decidiu' })).toContainText('Estoque Bom');
  await page.waitForLoadState('networkidle');
  const guardei = page.getByRole('button', { name: 'Guardei no estoque' });
  await expect(guardei).toBeDisabled();
  await page.getByLabel('Tirar Foto do guardado', { exact: true }).setInputFiles(await fotoDeTeste('guardado.jpg'));
  await esperarEnviada(page, 'Foto do guardado');
  await expect(guardei).toBeEnabled();
  await guardei.click();
  await expect(page).toHaveURL(/\/bancada/);
  await expect(page.getByRole('status').filter({ hasText: `${d.codigo} guardada no estoque.` })).toBeVisible();
  expect((await situacao(d.id)).status).toBe('AGUARDANDO_NF');
});

test('"Guardei" com a decisão trocada pelo Gestor é recusado', async ({ page }) => {
  const d = await prepararDevolucaoV2({ status: 'AGUARDANDO_GUARDAR', fotosProntas: true, destino: 'BOM' });
  await fotoGuardadoPronta(d.id);
  await entrarComo(page, USUARIOS_E2E.operador);
  await page.goto(`/fluxo/devolucoes/${d.codigo}/conferencia`);
  const guardei = page.getByRole('button', { name: 'Guardei no estoque' });
  await expect(guardei).toBeEnabled();
  await decidirPelaFabrica(d.id, 'PROBLEMA', 2);
  await guardei.click();
  await expect(page.getByRole('alert').filter({ hasText: 'A decisão mudou. Confira e guarde de novo.' })).toBeVisible();
  // A tela relê: a decisão nova aparece e o "Guardei" volta a valer.
  await expect(page.getByRole('region', { name: 'O Gestor decidiu' })).toContainText('Estoque Problema');
  expect((await situacao(d.id)).status).toBe('AGUARDANDO_GUARDAR');
});

test('edição: refazer a foto antes da decisão avisa o Gestor; depois da decisão bloqueia o "Guardei"', async ({ page }) => {
  test.setTimeout(120_000);
  const antes = await prepararDevolucaoV2({ status: 'AGUARDANDO_ANALISE', fotosProntas: true });
  await entrarComo(page, USUARIOS_E2E.operador);
  await page.goto(`/fluxo/devolucoes/${antes.codigo}/conferencia`);
  await expect(page.getByText(/Ainda dá para editar as fotos e os dados/)).toBeVisible();
  await page.waitForLoadState('networkidle');
  await tirarFotoV2(page, 'Frente');
  await expect.poll(async () => (await situacao(antes.id)).dadosVersao, { timeout: 15_000 }).toBe(2);
  const eventos = await comBanco((db) =>
    db
      .select({ acao: eventosHistorico.acao })
      .from(eventosHistorico)
      .where(and(eq(eventosHistorico.entidadeId, antes.id), eq(eventosHistorico.acao, 'pacote_editado_pelo_operador'))),
  );
  expect(eventos).toHaveLength(1);

  const depois = await prepararDevolucaoV2({ status: 'AGUARDANDO_GUARDAR', fotosProntas: true });
  await fotoGuardadoPronta(depois.id);
  await page.goto(`/fluxo/devolucoes/${depois.codigo}/conferencia`);
  await expect(page.getByRole('button', { name: 'Guardei no estoque' })).toBeEnabled();
  await page.getByRole('button', { name: 'Editar fotos e dados' }).click();
  await expect(page.getByText(/o Gestor é avisado e o "Guardei" espera ele confirmar/)).toBeVisible();
  await tirarFotoV2(page, 'Etiq. 1');
  await expect.poll(async () => (await situacao(depois.id)).editada !== null, { timeout: 15_000 }).toBe(true);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Guardei no estoque' })).toBeDisabled();
  await expect(page.getByText('Você editou depois da decisão: aguarde o Gestor confirmar a edição.')).toBeVisible();
});

test('Bancada: "Para guardar" vermelho quando passou do dia da decisão', async ({ page }) => {
  const d = await prepararDevolucaoV2({ status: 'AGUARDANDO_GUARDAR', destino: 'PROBLEMA' });
  await comBanco((db) => db.update(devolucoes).set({ analisadaEm: new Date(Date.now() - 2 * 24 * 3600 * 1000) }).where(eq(devolucoes.id, d.id)));
  await entrarComo(page, USUARIOS_E2E.operador);
  const cartao = page.getByRole('region', { name: /^Para guardar/ }).getByRole('listitem').filter({ hasText: d.codigo });
  await expect(cartao).toHaveAttribute('data-vencida', 'sim');
  await expect(cartao).toContainText('Guardar hoje: passou do dia da decisão');
  await expect(cartao).toContainText('Estoque Problema');
  await expect(cartao).not.toContainText(/ruim/i);
  await semRolagemLateral(page);
});

test('Operador de duas empresas: as abas mostram só a empresa ativa, cada uma com o contador', async ({ page }) => {
  const email = `${codigoUnico('op2').toLowerCase()}@teste.local`;
  const senha = 'senha-operador-duas-123';
  const { padrao, zeta } = await comBanco(async (db) => {
    const padrao = await empresaPadraoTeste(db);
    const zeta = await criarEmpresaTeste(db, { nome: 'Zeta E2E' });
    const op = await criarUsuario(db, { nome: 'Operador Duas', email, senha, perfil: 'OPERADOR' });
    await vincularUsuarioEmpresa(db, op.id, padrao);
    await vincularUsuarioEmpresa(db, op.id, zeta);
    return { padrao, zeta };
  });
  const a = await prepararDevolucaoV2({ status: 'AGUARDANDO_CONFERENCIA', empresaId: padrao, naFrenteDaFila: true });
  const z = await prepararDevolucaoV2({ status: 'AGUARDANDO_CONFERENCIA', empresaId: zeta });
  await entrarComo(page, { email, senha, perfil: 'OPERADOR' });
  const abas = page.getByRole('navigation', { name: 'Empresa' });
  await expect(abas.getByRole('link')).toHaveCount(2);
  await expect(abas.getByRole('link', { name: /^Empresa Teste/ })).toHaveAttribute('aria-current', 'page');
  const fila = page.getByRole('region', { name: /^Esperando conferência/ });
  await expect(fila).toContainText(a.codigo);
  await expect(fila).not.toContainText(z.codigo);
  await abas.getByRole('link', { name: /^Zeta E2E/ }).click();
  await expect(page).toHaveURL(new RegExp(`empresa=${zeta}`));
  await expect(abas.getByRole('link', { name: /^Zeta E2E/ })).toHaveAttribute('aria-current', 'page');
  await expect(fila).toContainText(z.codigo);
  await expect(fila).not.toContainText(a.codigo);
  expect((await abas.getByRole('link', { name: /^Zeta E2E/ }).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await semRolagemLateral(page);
});
