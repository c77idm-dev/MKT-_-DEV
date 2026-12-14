/**
 * (extra, 11/12) O quadro "Motivo do cliente" no topo da conferência, no fluxo antigo (`npx playwright test`) e no novo
 * (`npm run test:e2e:v2`): o motivo da reclamação do ML, o anotado na devolução quando é outro, e "O que o cliente disse"
 * (as mensagens do comprador e, extra de 14/12, da mediação do ML, mais o chat do pós-venda). Sem nada: "O cliente não informou o motivo.". No celular, o quadro não empurra o começo da
 * conferência para fora da primeira tela.
 */
import { expect, test, type Page } from '@playwright/test';
import { eq } from 'drizzle-orm';
import { idReclamacaoFalsa } from '../../src/conectores/marketplace/mercadolivre/falso';
import { devolucoes, motivosReclamacaoMl, reclamacoesMl } from '../../src/db/schema';
import { iniciarConferencia } from '../../src/modules/conferencia/trava';
import { receberPorRastreio } from '../../src/modules/devolucoes/recebimento';
import { codigoUnico, comBanco, entrarComo, fluxoV2, semRolagemLateral, usuarioPorEmail } from './apoio';
import { prepararConferencia } from './apoio-conferencia';
import { avisarML, emModoFalso, esperarDevolucaoNaEmpresaDosE2e, garantirContaFalsa } from './apoio-ml';
import { USUARIOS_E2E } from './dados';

const quadro = (page: Page) => page.getByRole('region', { name: 'Motivo do cliente' });

/** O começo da conferência (o passo 1 no fluxo antigo; as fotos no novo) aparece na primeira tela, abaixo do quadro. */
async function comecoNaPrimeiraTela(page: Page) {
  const comeco = fluxoV2() ? page.getByRole('heading', { name: 'Fotos do pacote' }) : page.getByText(/Passo 1 de \d+:/);
  await expect(comeco).toBeVisible();
  const caixa = await comeco.boundingBox();
  const altura = page.viewportSize()?.height ?? 0;
  expect(caixa, 'o começo da conferência').not.toBeNull();
  expect(caixa!.y + caixa!.height).toBeLessThan(altura);
}

async function abrirConferencia(page: Page, codigo: string) {
  await entrarComo(page, USUARIOS_E2E.operador);
  await page.goto(`/fluxo/devolucoes/${codigo}/conferencia`);
  await expect(quadro(page)).toBeVisible();
}

test('sem motivo nenhum: "O cliente não informou o motivo."', async ({ page }) => {
  const d = await prepararConferencia({ emConferenciaCom: 'operador', daChave: true });
  await abrirConferencia(page, d.codigo);
  await expect(quadro(page)).toContainText('O cliente não informou o motivo.');
  await expect(quadro(page).getByText(/O que o cliente disse/)).toHaveCount(0);
  await comecoNaPrimeiraTela(page);
  await semRolagemLateral(page);
});

test('motivo do ML, o anotado na devolução e o que o cliente disse (gravados no banco)', async ({ page }) => {
  const d = await prepararConferencia({ emConferenciaCom: 'operador', daChave: true });
  const motivoId = codigoUnico('PDDE').replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 20);
  await comBanco(async (db) => {
    await db.update(devolucoes).set({ motivoCliente: 'Tela com risco no canto' }).where(eq(devolucoes.id, d.id));
    await db.insert(motivosReclamacaoMl).values({ id: motivoId, nome: 'O produto tem defeito ou não funciona', consultadoEm: new Date() });
    await db.insert(reclamacoesMl).values({
      claimId: codigoUnico('9'),
      devolucaoId: d.id,
      motivoId,
      sincronizadaEm: new Date(),
      mensagensComprador: [
        { texto: 'Não carrega de jeito nenhum.', enviadaEm: '2026-12-09T13:00:00.000Z' },
        { texto: 'Testei com outro cabo e também não.', enviadaEm: '2026-12-10T13:00:00.000Z' },
      ],
    });
  });
  await abrirConferencia(page, d.codigo);
  const q = quadro(page);
  await expect(q).toContainText('O produto tem defeito ou não funciona');
  await expect(q).toContainText('Anotado na devolução: Tela com risco no canto');
  await expect(q).not.toContainText('O cliente não informou o motivo.');
  // Curtas: já abertas, em ordem, com a data curta.
  const lista = q.getByRole('list', { name: 'Mensagens do cliente na reclamação do ML' });
  await expect(lista).toBeVisible();
  // A mensagem gravada antes do papel (14/12) conta como do cliente.
  await expect(lista.getByRole('listitem')).toHaveText(['Cliente09/12Não carrega de jeito nenhum.', 'Cliente10/12Testei com outro cabo e também não.']);
  // Recolhível.
  await q.getByText('O que o cliente disse (2 mensagens)').click();
  await expect(lista).toBeHidden();
  await comecoNaPrimeiraTela(page);
  await semRolagemLateral(page);
});

test('(extra, 14/12) caso real: só a mediação do ML escreveu na reclamação; o texto dela aparece com "Mediação do ML"', async ({ page }) => {
  const d = await prepararConferencia({ emConferenciaCom: 'operador', daChave: true });
  const queixa = 'Olá! O comprador nos informou que a máquina do kit não funciona. Vamos analisar o caso.';
  await comBanco(async (db) => {
    await db.insert(reclamacoesMl).values({
      claimId: codigoUnico('9'),
      devolucaoId: d.id,
      sincronizadaEm: new Date(),
      mensagensComprador: [{ texto: queixa, enviadaEm: '2026-12-01T12:00:00.000Z', papel: 'mediador' }],
      mensagensLidasEm: new Date(),
    });
  });
  await abrirConferencia(page, d.codigo);
  const q = quadro(page);
  await expect(q).not.toContainText('O cliente não informou o motivo.');
  await expect(q).toContainText('O que o cliente e a mediação do ML disseram (1 mensagem)');
  const lista = q.getByRole('list', { name: 'Mensagens do cliente e da mediação na reclamação do ML' });
  await expect(lista).toBeVisible();
  await expect(lista.getByRole('listitem')).toHaveText([`Mediação do ML01/12${queixa}`]);
  await comecoNaPrimeiraTela(page);
  await semRolagemLateral(page);
});

test.describe('com o ML falso (aviso → worker → conferência)', () => {
  test.skip(!emModoFalso(), 'Roda só com ML_CONECTOR=falso.');
  test.describe.configure({ timeout: 90_000 });

  test('o motivo da reclamação e "O que o cliente disse" vindos do ML', async ({ page, request }) => {
    await garantirContaFalsa();
    const reclamacaoId = idReclamacaoFalsa(1);
    await avisarML(request, reclamacaoId);
    const codigo = await esperarDevolucaoNaEmpresaDosE2e(reclamacaoId);
    await comBanco(async (db) => {
      const [d] = await db.select({ id: devolucoes.id, rastreio: devolucoes.rastreio }).from(devolucoes).where(eq(devolucoes.codigo, codigo));
      const operador = await usuarioPorEmail(db, USUARIOS_E2E.operador.email);
      await receberPorRastreio(db, d.rastreio ?? '', operador);
      await iniciarConferencia(db, d.id, operador);
    });
    await abrirConferencia(page, codigo);
    const q = quadro(page);
    await expect(q).toContainText('Comprador se arrependeu');
    // O motivo do ML já é o "Motivo do cliente" da devolução: não aparece duas vezes.
    await expect(q).not.toContainText('Anotado na devolução');
    // (extra, 14/12) O comprador e a mediação do ML, cada um com o rótulo; nem a resposta da loja, nem o anexo.
    // Três mensagens: o grupo vem recolhido; tocar abre.
    await q.getByText('O que o cliente e a mediação do ML disseram (3 mensagens)').click();
    const lista = q.getByRole('list', { name: 'Mensagens do cliente e da mediação na reclamação do ML' });
    await expect(lista.getByRole('listitem')).toHaveText([
      'Cliente17/11O fone liga, mas o lado esquerdo não sai som nenhum.',
      'Mediação do ML17/11Mensagem do Mercado Livre para as duas partes.',
      'Cliente18/11Já tentei carregar de novo e continua sem som do lado esquerdo.',
    ]);
    await expect(q).not.toContainText('Pode devolver pela etiqueta');
    await expect(q).not.toContainText('foto-fone');
    // (extra, 14/12) O chat do pós-venda do pedido, em grupo separado: só o cliente, sem a loja e sem a barrada pela moderação.
    // Com as mensagens da reclamação, o chat vem recolhido; tocar abre.
    await q.getByText('Chat do pós-venda (2 mensagens)').click();
    const chat = q.getByRole('list', { name: 'Mensagens do cliente no chat do pós-venda' });
    await expect(chat.getByRole('listitem')).toHaveCount(2);
    await expect(chat).toContainText('a máquina chegou mas não liga');
    await expect(q).not.toContainText('Pode mandar uma foto');
    await expect(q).not.toContainText('barrada pela moderação');
    // Fechados de novo, o começo da conferência volta à primeira tela.
    await q.getByText('Chat do pós-venda (2 mensagens)').click();
    await q.getByText('O que o cliente e a mediação do ML disseram (3 mensagens)').click();
    await expect(lista).toBeHidden();
    await comecoNaPrimeiraTela(page);
    await semRolagemLateral(page);

    // No detalhe da devolução, perto do "Motivo do cliente", recolhido.
    await page.goto(`/fluxo/devolucoes/${codigo}`);
    const resumo = page.getByText('Ver as 3 mensagens do cliente e da mediação na reclamação');
    await expect(resumo).toBeVisible();
    await resumo.click();
    await expect(page.getByText('O fone liga, mas o lado esquerdo não sai som nenhum.')).toBeVisible();
  });
});
