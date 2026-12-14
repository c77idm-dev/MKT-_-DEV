/**
 * (extra, 14/12) O "Motivo do cliente" no item da Retirada do Full (fluxo 2): o Operador informa o pedido da etiqueta amarela
 * no item (o número do triage é recusado) e vê o motivo da reclamação e o que o cliente disse, como no quadro da conferência.
 * Pedido sem reclamação: "Reclamação ainda não encontrada". O Gestor vê o mesmo quadro por item na análise.
 * (extra, 14/12) O Gestor informa o pedido em qualquer situação (Corrigir), e o quadro aparece também em "Aguardando guardar"
 * e na Conferida, para o Operador e para o Gestor.
 * A reclamação é gravada direto no banco, ligada a uma devolução da mesma empresa (sem conta: a regra do escopo sem conta)
 * ou com a conta do ML da empresa, quando ela tem uma.
 */
import { expect, test, type Page } from '@playwright/test';
import { eq } from 'drizzle-orm';
import { empresas, itensRetiradaFull, motivosReclamacaoMl, reclamacoesMl } from '../../src/db/schema';
import { criarDevolucaoTeste, empresaPadraoTeste } from '../helpers/fabricas';
import { criarRetiradaV2, type OpcoesRetiradaV2 } from '../helpers/fabricas-retiradas';
import { aguardarHidratacao, codigoUnico, comBanco, entrarComo, semRolagemLateral, usuarioPorEmail } from './apoio';
import { USUARIOS_E2E } from './dados';

function pedidoUnico(): string {
  return `2000${String(Date.now()).slice(-9)}${Math.floor(Math.random() * 900 + 100)}`;
}

/** Uma reclamação da empresa da retirada para o pedido, com o motivo e uma mensagem do comprador. */
async function reclamacaoDoPedido(empresaId: string, pedido: string, mensagem: string, papel: 'comprador' | 'mediador' = 'comprador') {
  await comBanco(async (db) => {
    const gestor = await usuarioPorEmail(db, USUARIOS_E2E.gestor.email);
    const [e] = await db.select({ conta: empresas.contaBitbrain }).from(empresas).where(eq(empresas.id, empresaId));
    const d = await criarDevolucaoTeste(db, gestor, {}, empresaId);
    const motivoId = codigoUnico('PDDR').replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 20);
    await db.insert(motivosReclamacaoMl).values({ id: motivoId, nome: 'O produto tem defeito ou não funciona', consultadoEm: new Date() });
    await db.insert(reclamacoesMl).values({
      claimId: codigoUnico('9'),
      conta: e?.conta ?? null,
      devolucaoId: d.id,
      motivoId,
      pedidoId: pedido,
      pedidoLidoEm: new Date(),
      sincronizadaEm: new Date(),
      mensagensComprador: [{ texto: mensagem, enviadaEm: '2026-12-12T13:00:00.000Z', papel }],
      // Já lidas na forma nova: salvar o pedido não lê nada na hora (o teste não depende do ML).
      mensagensLidasEm: new Date(),
      chatPosVendaLidoEm: new Date(),
    });
  });
}

async function prepararRetirada(o: OpcoesRetiradaV2) {
  return comBanco(async (db) => {
    const empresaId = await empresaPadraoTeste(db);
    const operador = await usuarioPorEmail(db, USUARIOS_E2E.operador.email);
    const r = await criarRetiradaV2(db, operador, { etiqueta: codigoUnico('FULLM'), empresaId, operador, ...o });
    return { ...r, empresaId };
  });
}

async function informarPedido(page: Page, descricao: string, numero: string) {
  const cartao = page.getByRole('article', { name: descricao });
  const abrir = cartao.getByRole('button', { name: /Informar o pedido|Trocar pedido/ });
  await aguardarHidratacao(abrir);
  await abrir.click();
  await cartao.getByLabel('ID do pedido (etiqueta amarela)').fill(numero);
  await cartao.getByRole('button', { name: /Salvar pedido/ }).click();
  return cartao;
}

test('o Operador informa o pedido da etiqueta amarela no item e vê o motivo do cliente; sem reclamação, "ainda não encontrada"', async ({ page }) => {
  test.setTimeout(120_000);
  const comReclamacao = 'Fone com reclamação';
  const semReclamacao = 'Cabo sem reclamação';
  const r = await prepararRetirada({ itens: [{ descricao: comReclamacao, quantidade: 1 }, { descricao: semReclamacao, quantidade: 1 }] });
  const pedido = pedidoUnico();
  await reclamacaoDoPedido(r.empresaId, pedido, 'Não liga de jeito nenhum.');

  await entrarComo(page, USUARIOS_E2E.operador);
  await page.goto(`/fluxo/retiradas-full/${r.codigo}`);
  await page.waitForLoadState('networkidle');

  // O número do triage (o do QR) é recusado, sem gravar.
  let cartao = await informarPedido(page, comReclamacao, '1000123456789');
  await expect(cartao.getByRole('alert')).toContainText('Esse é o número do triage');

  await cartao.getByLabel('ID do pedido (etiqueta amarela)').fill(`#${pedido}`);
  await cartao.getByRole('button', { name: /Salvar pedido/ }).click();
  await expect(cartao).toContainText(`Pedido da etiqueta amarela: ${pedido}`);
  const quadro = cartao.getByRole('region', { name: 'Motivo do cliente' });
  await expect(quadro).toContainText('O produto tem defeito ou não funciona');
  await expect(quadro).toContainText('Não liga de jeito nenhum.');
  await semRolagemLateral(page);

  const outro = pedidoUnico();
  cartao = await informarPedido(page, semReclamacao, outro);
  await expect(cartao).toContainText(`Pedido da etiqueta amarela: ${outro}`);
  await expect(cartao.getByRole('note')).toContainText('Reclamação ainda não encontrada');
  await expect(cartao.getByRole('region', { name: 'Motivo do cliente' })).toHaveCount(0);

  const banco = await comBanco((db) => db.select({ pedido: itensRetiradaFull.pedidoMl }).from(itensRetiradaFull).where(eq(itensRetiradaFull.id, r.itens[0])));
  expect(banco[0].pedido).toBe(pedido);

  // Depois de recarregar, o quadro vem da página (sem nova ação).
  await page.reload();
  await expect(page.getByRole('article', { name: comReclamacao }).getByRole('region', { name: 'Motivo do cliente' })).toContainText('Não liga de jeito nenhum.');
});

test('(extra, 14/12) caso real (RF-000013): só a mediação do ML escreveu; o item mostra o texto dela com "Mediação do ML"', async ({ page }) => {
  test.setTimeout(90_000);
  const descricao = 'Máquina Wahl do kit';
  const r = await prepararRetirada({ itens: [{ descricao, quantidade: 1 }] });
  const pedido = pedidoUnico();
  const queixa = 'Olá! O comprador nos informou que a máquina do kit não funciona.';
  await reclamacaoDoPedido(r.empresaId, pedido, queixa, 'mediador');

  await entrarComo(page, USUARIOS_E2E.operador);
  await page.goto(`/fluxo/retiradas-full/${r.codigo}`);
  await page.waitForLoadState('networkidle');
  const cartao = await informarPedido(page, descricao, pedido);
  const quadro = cartao.getByRole('region', { name: 'Motivo do cliente' });
  await expect(quadro).toContainText('O que o cliente e a mediação do ML disseram (1 mensagem)');
  const lista = quadro.getByRole('list', { name: 'Mensagens do cliente e da mediação na reclamação do ML' });
  await expect(lista).toBeVisible();
  await expect(lista.getByText('Mediação do ML')).toBeVisible();
  await expect(lista).toContainText(queixa);
  await semRolagemLateral(page);
});

test('o Gestor vê o pedido e o motivo do cliente por item na análise da retirada', async ({ page }) => {
  test.setTimeout(120_000);
  const r = await comBanco(async (db) => {
    const empresaId = await empresaPadraoTeste(db);
    const operador = await usuarioPorEmail(db, USUARIOS_E2E.operador.email);
    const gestor = await usuarioPorEmail(db, USUARIOS_E2E.gestor.email);
    const criada = await criarRetiradaV2(db, operador, { situacao: 'AGUARDANDO_ANALISE', empresaId, operador, gestor, etiqueta: codigoUnico('FULLG') });
    return { ...criada, empresaId };
  });
  const pedido = pedidoUnico();
  await comBanco((db) => db.update(itensRetiradaFull).set({ pedidoMl: pedido }).where(eq(itensRetiradaFull.id, r.itens[0])));
  await reclamacaoDoPedido(r.empresaId, pedido, 'Veio com a tela trincada.');

  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto(`/fluxo/analise?empresa=${r.empresaId}&codigo=${r.codigo}`);
  const secao = page.getByTestId('secao-analise-retirada').locator('visible=true').first();
  await expect(secao).toBeVisible();
  await expect(secao).toContainText(`Pedido da etiqueta amarela: ${pedido}`);
  const quadro = secao.getByRole('region', { name: 'Motivo do cliente' });
  await expect(quadro).toContainText('O produto tem defeito ou não funciona');
  await expect(quadro).toContainText('Veio com a tela trincada.');
  await semRolagemLateral(page);
});

test('depois da decisão, o Gestor informa o pedido pelo Corrigir; o quadro aparece para ele e para o Operador (guardar e Conferida)', async ({ page }) => {
  test.setTimeout(180_000);
  const descricao = 'Secador já decidido';
  const r = await prepararRetirada({
    situacao: 'AGUARDANDO_GUARDAR',
    itens: [{ descricao, quantidade: 1 }],
    gestor: await comBanco((db) => usuarioPorEmail(db, USUARIOS_E2E.gestor.email)),
  });
  const pedido = pedidoUnico();
  await reclamacaoDoPedido(r.empresaId, pedido, 'Esquenta e desliga sozinho.');

  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto(`/fluxo/retiradas-full/${r.codigo}`);
  const bloco = page.locator('details', { hasText: 'Corrigir (Gestor) (extra)' });
  const resumo = bloco.locator('summary');
  await aguardarHidratacao(resumo);
  await resumo.click();
  const form = bloco.getByRole('form', { name: new RegExp(`Pedido da etiqueta amarela:\\s*${descricao}`) });
  await form.getByLabel('ID do pedido (etiqueta amarela)').fill('1000123456789');
  await form.getByRole('button', { name: /Salvar pedido/ }).click();
  await expect(form).toContainText('Esse é o número do triage');
  await form.getByLabel('ID do pedido (etiqueta amarela)').fill(pedido);
  await form.getByRole('button', { name: /Salvar pedido/ }).click();
  await expect(page).toHaveURL(new RegExp(`/fluxo/retiradas-full/${r.codigo}\\?ok=pedido_salvo$`));
  await expect(page.getByText('Pedido da etiqueta amarela do item salvo.')).toBeVisible();
  const secao = page.getByTestId('secao-analise-retirada');
  await expect(secao).toContainText(`Pedido da etiqueta amarela: ${pedido}`);
  await expect(secao.getByRole('region', { name: 'Motivo do cliente' })).toContainText('Esquenta e desliga sozinho.');
  await semRolagemLateral(page);

  // O Operador, na tela de guardar e depois na Conferida, vê o mesmo quadro no item (só leitura).
  await page.context().clearCookies();
  await entrarComo(page, USUARIOS_E2E.operador);
  await page.goto(`/fluxo/retiradas-full/${r.codigo}`);
  let cartao = page.getByRole('article', { name: descricao });
  await expect(cartao).toContainText(`Pedido da etiqueta amarela: ${pedido}`);
  await expect(cartao.getByRole('region', { name: 'Motivo do cliente' })).toContainText('Esquenta e desliga sozinho.');
  await expect(cartao.getByRole('button', { name: /Trocar pedido|Informar o pedido/ })).toHaveCount(0);
  await semRolagemLateral(page);

  const conferida = await prepararRetirada({ situacao: 'CONFERIDA', itens: [{ descricao: 'Secador guardado', quantidade: 1 }] });
  await comBanco((db) => db.update(itensRetiradaFull).set({ pedidoMl: pedido }).where(eq(itensRetiradaFull.id, conferida.itens[0])));
  await page.goto(`/fluxo/retiradas-full/${conferida.codigo}`);
  cartao = page.getByRole('article', { name: 'Secador guardado' });
  await expect(cartao).toContainText(`Pedido da etiqueta amarela: ${pedido}`);
  await expect(cartao.getByRole('region', { name: 'Motivo do cliente' })).toContainText('Esquenta e desliga sozinho.');
});
