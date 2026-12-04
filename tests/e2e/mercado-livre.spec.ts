import { expect, test } from '@playwright/test';
import { eq } from 'drizzle-orm';
import { idReclamacaoFalsa } from '../../src/conectores/marketplace/mercadolivre/falso';
import { devolucoes, reclamacoesMl } from '../../src/db/schema';
import { criarDevolucaoTeste } from '../helpers/fabricas';
import { codigoUnico, comBanco, entrarComo, paginaNaoEncontrada, recarregar, semRolagemLateral, usuarioPorEmail } from './apoio';
import { alvosDeToque44, avisarML, contestacaoPronta, emModoFalso, esperarDevolucaoNaEmpresaDosE2e, garantirContaFalsa, semContaML } from './apoio-ml';
import { USUARIOS_E2E } from './dados';

test.skip(!emModoFalso(), 'O e2e do Mercado Livre roda só com ML_CONECTOR=falso.');

test('gestor conecta a conta do ML (falso), vê a última sincronização e desconecta', async ({ page }) => {
  await semContaML();
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto('/configuracoes/mercado-livre');
  await expect(page.getByRole('heading', { level: 1, name: 'Mercado Livre' })).toBeVisible();
  await expect(page.getByText('Nenhuma conta conectada.')).toBeVisible();
  await semRolagemLateral(page);
  await alvosDeToque44(page.locator('main'));

  await page.getByRole('button', { name: 'Conectar conta do Mercado Livre' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Conta do Mercado Livre conectada.' })).toBeVisible();
  // No modo falso o redirecionamento da Server Action passa por /api/ml/retorno (navegação suave) e a barra de endereço
  // fica nessa URL intermediária; volta à página limpa antes de recarregar (recarregar o retorno repetiria o OAuth).
  await page.goto('/configuracoes/mercado-livre');
  await expect(page.getByText('123456789', { exact: true })).toBeVisible();
  // A conexão enfileira a primeira varredura; o worker do e2e grava a última sincronização.
  await expect
    .poll(
      async () => {
        await recarregar(page);
        return page.getByText('Ainda não sincronizou').count();
      },
      { timeout: 30_000, intervals: [1000, 2000] },
    )
    .toBe(0);
  await semRolagemLateral(page);
  await alvosDeToque44(page.locator('main'));

  await page.getByRole('button', { name: 'Desconectar' }).click();
  await page.getByRole('button', { name: 'Toque de novo para desconectar' }).click();
  await expect(page).toHaveURL(/\?ok=desconectada$/);
  await expect(page.getByText('Nenhuma conta conectada.')).toBeVisible();
});

test('aviso do ML cria a devolução sozinha e o detalhe mostra a seção Mercado Livre', async ({ page, request }) => {
  await garantirContaFalsa();
  const reclamacaoId = idReclamacaoFalsa(1);
  await avisarML(request, reclamacaoId);
  const codigo = await esperarDevolucaoNaEmpresaDosE2e(reclamacaoId);

  await entrarComo(page, USUARIOS_E2E.operador);
  await page.goto(`/fluxo/devolucoes/${codigo}`);
  await expect(page.getByRole('heading', { level: 1, name: codigo })).toBeVisible();
  await expect(page.getByText('Automática (API do canal)')).toBeVisible();
  const secao = page.locator('section[aria-labelledby="titulo-ml"]');
  await expect(secao.getByRole('heading', { name: 'Mercado Livre', exact: true })).toBeVisible();
  await expect(secao.getByText(reclamacaoId, { exact: true })).toBeVisible();
  await expect(secao.getByText('A caminho')).toBeVisible();
  await semRolagemLateral(page);
  await alvosDeToque44(secao);
});

test('a devolução do ML falso mostra o motivo da reclamação no cartão e no detalhe (melhoria 1)', async ({ page, request }) => {
  await garantirContaFalsa();
  const reclamacaoId = idReclamacaoFalsa(1);
  await avisarML(request, reclamacaoId);
  const codigo = await esperarDevolucaoNaEmpresaDosE2e(reclamacaoId);

  // (E29) A busca é de quem acompanha.
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto(`/fluxo/busca?reclamacao=${reclamacaoId}`);
  const cartao = page.getByRole('link', { name: new RegExp(codigo) });
  await expect(cartao).toContainText('Motivo: Comprador se arrependeu');
  await semRolagemLateral(page);

  await page.goto(`/fluxo/devolucoes/${codigo}`);
  await expect(page.getByRole('heading', { level: 1, name: codigo })).toBeVisible();
  // No "Motivo do cliente" dos dados (a ficha da venda, E27, também mostra o motivo da reclamação).
  await expect(page.getByRole('region', { name: 'Dados' }).getByText('Comprador se arrependeu', { exact: true })).toBeVisible();

  // Motivo longo (digitado à mão, por exemplo): uma linha com reticências, sem rolagem lateral no celular.
  const longo = 'O comprador disse que o produto chegou diferente do anunciado, com a cor e o tamanho trocados e a caixa amassada';
  await comBanco((db) => db.update(devolucoes).set({ motivoCliente: longo }).where(eq(devolucoes.codigo, codigo)));
  await page.goto(`/fluxo/busca?reclamacao=${reclamacaoId}`);
  const linha = page.getByRole('link', { name: new RegExp(codigo) }).getByText(`Motivo: ${longo}`);
  await expect(linha).toBeVisible();
  expect(await linha.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  await semRolagemLateral(page);
});

test('o endpoint de avisos recusa JSON inválido (400) e aceita aviso de outro recurso (200)', async ({ request }) => {
  const invalido = await request.post('/api/ml/notificacoes', { data: Buffer.from('{nao json'), headers: { 'content-type': 'application/json' } });
  expect(invalido.status()).toBe(400);
  const outro = await request.post('/api/ml/notificacoes', { data: { resource: '/orders/1', topic: 'orders_v2', user_id: 1 } });
  expect(outro.status()).toBe(200);
});

test('gestor revisa a contestação e envia ao ML', async ({ page }) => {
  await garantirContaFalsa();
  const { id, codigo } = await contestacaoPronta({ cenario: 1, motivo: 'USADO' });
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto('/contestacoes');
  await expect(page.getByRole('heading', { level: 1, name: 'Contestações ML' })).toBeVisible();
  const cartao = page.getByRole('link', { name: new RegExp(codigo) });
  await expect(cartao).toContainText('SRF6');
  await expect(cartao).toContainText('Prazo');
  await semRolagemLateral(page);
  await alvosDeToque44(page.locator('main'));

  await cartao.click();
  await expect(page).toHaveURL(new RegExp(`/contestacoes/${id}$`));
  await expect(page.getByRole('heading', { level: 1, name: `Contestação ${codigo}` })).toBeVisible();
  await page.getByLabel('Mensagem').fill('O produto voltou com marcas de uso. Pedimos a revisão.');
  await semRolagemLateral(page);
  await alvosDeToque44(page.locator('main'));
  await page.getByRole('button', { name: 'Enviar ao ML' }).click();
  await page.getByRole('button', { name: 'Toque de novo para enviar ao ML' }).click();
  await expect(page.getByRole('status')).toHaveText('Envio pedido ao Mercado Livre. O resultado aparece aqui em instantes.');
  await expect
    .poll(
      async () => {
        await recarregar(page);
        return page.getByRole('heading', { name: 'Enviada ao ML' }).count();
      },
      { timeout: 30_000, intervals: [1000, 2000] },
    )
    .toBe(1);
  await expect(page.getByText('O produto voltou com marcas de uso. Pedimos a revisão.')).toBeVisible();
  await semRolagemLateral(page);
});

test('contestação recusada pelo ML aparece com o motivo e pode ser revisada de novo', async ({ page }) => {
  await garantirContaFalsa();
  const { id } = await contestacaoPronta({ cenario: 8, motivo: 'USADO' });
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto(`/contestacoes/${id}`);
  await page.getByRole('button', { name: 'Enviar ao ML' }).click();
  await page.getByRole('button', { name: 'Toque de novo para enviar ao ML' }).click();
  await expect(page).toHaveURL(/\?ok=solicitado$/);
  await expect
    .poll(
      async () => {
        await recarregar(page);
        return page.getByText(/O envio falhou: O Mercado Livre recusou o envio/).count();
      },
      { timeout: 30_000, intervals: [1000, 2000] },
    )
    .toBe(1);
  await expect(page.getByText('Envio pedido ao Mercado Livre')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Enviar ao ML' })).toBeVisible();
  await semRolagemLateral(page);
  await page.goto('/contestacoes?status=FALHOU');
  await expect(page.getByRole('link', { name: /^Com falha/ })).toHaveAttribute('aria-current', 'page');
});

test('fiscal não abre Configurações › Mercado Livre nem o detalhe de uma contestação (HTTP 404)', async ({ page }) => {
  const { id } = await contestacaoPronta({ cenario: 1, motivo: 'AVARIADO' });
  await entrarComo(page, USUARIOS_E2E.fiscal);
  await paginaNaoEncontrada(page, '/configuracoes/mercado-livre');
  await paginaNaoEncontrada(page, `/contestacoes/${id}`);
});

test('extras do ML (cenário 2): Urgente, Afeta reputação e Full no cartão; os extras no detalhe', async ({ page, request }) => {
  await garantirContaFalsa();
  const reclamacaoId = idReclamacaoFalsa(2);
  await avisarML(request, reclamacaoId);
  const codigo = await esperarDevolucaoNaEmpresaDosE2e(reclamacaoId);

  // (E29) A busca é de quem acompanha.
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto(`/fluxo/busca?reclamacao=${reclamacaoId}`);
  const cartao = page.getByRole('link', { name: new RegExp(codigo) });
  await expect(cartao).toContainText('Urgente · até');
  await expect(cartao).toContainText('Afeta reputação');
  await expect(cartao).toContainText('Full');
  await expect(cartao).not.toContainText('Mercado Livre ·');
  await semRolagemLateral(page);

  await page.goto(`/fluxo/devolucoes/${codigo}`);
  const secao = page.locator('section[aria-labelledby="titulo-ml"]');
  await expect(secao.getByText('Mais do Mercado Livre')).toBeVisible();
  await expect(secao.getByText('Afeta a reputação')).toBeVisible();
  await expect(secao.getByText('Revisar a devolução')).toBeVisible();
  await expect(secao.getByText('retido')).toBeVisible();
  await semRolagemLateral(page);
  await alvosDeToque44(secao);
});

test('nas etapas 2 e 3 e na Bancada (E29) as urgentes vêm primeiro (extra)', async ({ page }) => {
  const urgente = await comBanco(async (db) => {
    // Só esta fica urgente (o banco do e2e é o mesmo no computador e no celular).
    await db.update(reclamacoesMl).set({ urgente: false }).where(eq(reclamacoesMl.urgente, true));
    const operador = await usuarioPorEmail(db, USUARIOS_E2E.operador.email);
    const comum = await criarDevolucaoTeste(db, operador, { canal: 'MERCADO_LIVRE' });
    const nova = await criarDevolucaoTeste(db, operador, { canal: 'MERCADO_LIVRE' });
    await db.update(devolucoes).set({ status: 'AGUARDANDO_CONFERENCIA', recebidaEm: new Date(Date.now() - 3_600_000) }).where(eq(devolucoes.id, comum.id));
    await db.update(devolucoes).set({ status: 'AGUARDANDO_CONFERENCIA', recebidaEm: new Date() }).where(eq(devolucoes.id, nova.id));
    await db.insert(reclamacoesMl).values({ claimId: codigoUnico('CLM'), devolucaoId: nova.id, urgente: true, sincronizadaEm: new Date() });
    return nova;
  });
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto('/fluxo/etapa/2');
  const primeiro = page.locator('main a[href^="/fluxo/devolucoes/DEV-"]').first();
  await expect(primeiro).toHaveAttribute('href', `/fluxo/devolucoes/${urgente.codigo}`);
  await expect(primeiro).toContainText('Urgente');
  await expect(page.getByText('Urgentes do ML primeiro (extra).')).toBeVisible();
  await semRolagemLateral(page);

  // (E29) Na Bancada do Operador, a mesma ordem: a urgente é a primeira que espera conferência.
  await page.context().clearCookies();
  await entrarComo(page, USUARIOS_E2E.operador);
  const esperando = page.getByRole('region', { name: /^Esperando conferência/ }).getByRole('listitem');
  await expect(esperando.filter({ has: page.getByRole('button', { name: /^Conferir / }) }).first()).toContainText(urgente.codigo);
  await expect(esperando.filter({ hasText: urgente.codigo })).toContainText('Urgente');
});
