import { expect, test, type Locator, type Page } from '@playwright/test';
import { eq } from 'drizzle-orm';
import { retiradasFull } from '../../src/db/schema';
import { criarEmpresaTeste } from '../helpers/fabricas';
import { criarRetiradaTeste, criarRetiradaV2 } from '../helpers/fabricas-retiradas';
import { abrirHistorico, aguardarHidratacao, codigoUnico, comBanco, entrarComo, paginaNaoEncontrada, semRolagemLateral, usuarioPorEmail } from './apoio';
import { URL_E2E, USUARIOS_E2E } from './dados';

/**
 * (extra, 11/12) "Mudar de empresa" no Corrigir (Gestor) da Retirada do Full, como o da devolução (pedido do Nathan: a
 * RF-000013 foi aberta na empresa errada e estava em Aguardando guardar). A retirada do fluxo 2 é gravada direto no banco
 * (vale com e sem a chave `FLUXO_DAS_RETIRADAS`); a do fluxo antigo também. Roda no computador e no celular (390×844).
 */

/** Depois de "Empresa Teste" na ordem alfabética: sem cookie, a empresa ativa continua a dos e2e (ver empresas.spec.ts). */
const EMPRESA_B = 'Zeta E2E B';
const MOTIVO = 'Códigos da sacola trocados';

async function empresas(): Promise<{ a: string; b: string }> {
  return comBanco(async (db) => ({ a: await criarEmpresaTeste(db), b: await criarEmpresaTeste(db, { nome: EMPRESA_B }) }));
}

async function ativar(page: Page, empresaId: string) {
  await page.context().addCookies([{ name: 'empresa_ativa', value: empresaId, url: URL_E2E }]);
}

async function abrirCorrigir(page: Page): Promise<Locator> {
  const bloco = page.locator('details', { hasText: 'Corrigir (Gestor) (extra)' });
  const resumo = bloco.locator('summary');
  await aguardarHidratacao(resumo);
  await resumo.click();
  await expect(bloco).toHaveAttribute('open', '');
  return bloco;
}

async function mudarPara(page: Page, codigo: string) {
  const bloco = await abrirCorrigir(page);
  const mudar = bloco.getByRole('form', { name: 'Mudar de empresa (extra)' });
  await expect(mudar).toContainText('Hoje: Empresa Teste');
  await mudar.getByLabel('Nova empresa').selectOption({ label: EMPRESA_B });
  await mudar.getByLabel('Motivo').fill(MOTIVO);
  await semRolagemLateral(page);
  await mudar.getByRole('button', { name: `Mudar para ${EMPRESA_B}` }).click();
  await expect(page).toHaveURL(`/fluxo/retiradas-full/${codigo}?ok=empresa_alterada`);
  await expect(page.getByText('Empresa da retirada alterada. A mudança ficou no histórico. (extra)')).toBeVisible();
}

async function empresaNoBanco(codigo: string) {
  return comBanco(async (db) => (await db.select({ e: retiradasFull.empresaId }).from(retiradasFull).where(eq(retiradasFull.codigo, codigo)))[0]?.e);
}

test('Gestor muda a empresa da retirada em Aguardando guardar: confirmação, linha do tempo, aviso, lista da empresa nova; o Operador de A não acha mais', async ({ page, browser }) => {
  const { a, b } = await empresas();
  const r = await comBanco(async (db) => {
    const operador = await usuarioPorEmail(db, USUARIOS_E2E.operador.email);
    const gestor = await usuarioPorEmail(db, USUARIOS_E2E.gestor.email);
    return criarRetiradaV2(db, operador, { situacao: 'AGUARDANDO_GUARDAR', empresaId: a, operador, gestor, etiqueta: codigoUnico('FULL-SACOLA') });
  });
  await entrarComo(page, USUARIOS_E2E.gestor);
  await ativar(page, a);
  await page.goto(`/fluxo/retiradas-full/${r.codigo}`);
  await mudarPara(page, r.codigo);
  expect(await empresaNoBanco(r.codigo)).toBe(b);

  // A linha do tempo da retirada mostra o evento com texto legível.
  const historico = await abrirHistorico(page.getByTestId('secao-historico-retirada'));
  await expect(historico).toContainText('Empresa da retirada alterada (Gestor)');
  await expect(historico).toContainText(`Empresa mudada de Empresa Teste para ${EMPRESA_B} — ${MOTIVO}`);

  // A empresa ativa ainda é a A: a tela avisa de quem é a retirada e oferece a troca (como na devolução).
  const aviso = page.getByTestId('aviso-outra-empresa');
  await expect(aviso).toContainText(`Esta retirada é da empresa ${EMPRESA_B}`);
  await semRolagemLateral(page);
  const link = page.locator(`a[href="/fluxo/retiradas-full/${r.codigo}"]`);
  await page.goto('/fluxo/retiradas-full');
  await expect(link).toHaveCount(0);
  await page.goto(`/fluxo/retiradas-full/${r.codigo}`);
  await page.getByTestId('aviso-outra-empresa').getByRole('button', { name: `Trocar para ${EMPRESA_B}` }).click();
  await expect(page).toHaveURL(`/fluxo/retiradas-full/${r.codigo}`);
  await expect(page.getByTestId('aviso-outra-empresa')).toHaveCount(0);
  // Na lista da empresa nova, ela aparece.
  await page.goto('/fluxo/retiradas-full');
  await expect(link).toBeVisible();

  // O Operador dos e2e só tem a empresa A: a retirada que foi para B é "não encontrada" para ele.
  const contexto = await browser.newContext();
  const operador = await contexto.newPage();
  await entrarComo(operador, USUARIOS_E2E.operador);
  await paginaNaoEncontrada(operador, `/fluxo/retiradas-full/${r.codigo}`);
  await contexto.close();
});

test('fluxo antigo: o Gestor muda a empresa da retirada Conferida e o Histórico diz de qual para qual, com o motivo', async ({ page }) => {
  const { a, b } = await empresas();
  const r = await comBanco(async (db) => {
    const operador = await usuarioPorEmail(db, USUARIOS_E2E.operador.email);
    return criarRetiradaTeste(db, operador, { itens: [{ eanLido: codigoUnico('789'), descricao: 'Fone da retirada', quantidade: 1 }], concluidaEm: new Date(), empresaId: a });
  });
  await entrarComo(page, USUARIOS_E2E.gestor);
  await ativar(page, a);
  await page.goto(`/fluxo/retiradas-full/${r.codigo}`);
  await mudarPara(page, r.codigo);
  expect(await empresaNoBanco(r.codigo)).toBe(b);
  const historico = await abrirHistorico(page.getByRole('region', { name: /^Histórico \(\d+\)$/ }));
  await expect(historico).toContainText('Empresa da retirada alterada (Gestor)');
  await expect(historico).toContainText(`Empresa mudada de Empresa Teste para ${EMPRESA_B} — ${MOTIVO}`);
});

test('a recusa volta no formulário: a empresa B já tem a mesma etiqueta aberta', async ({ page }) => {
  const { a, b } = await empresas();
  const etiqueta = codigoUnico('FULL-SACOLA');
  const { r, naB } = await comBanco(async (db) => {
    const operador = await usuarioPorEmail(db, USUARIOS_E2E.operador.email);
    const gestor = await usuarioPorEmail(db, USUARIOS_E2E.gestor.email);
    return {
      r: await criarRetiradaV2(db, operador, { situacao: 'AGUARDANDO_GUARDAR', empresaId: a, operador, gestor, etiqueta }),
      naB: await criarRetiradaV2(db, operador, { situacao: 'ABERTA', empresaId: b, etiqueta }),
    };
  });
  await entrarComo(page, USUARIOS_E2E.gestor);
  await ativar(page, a);
  await page.goto(`/fluxo/retiradas-full/${r.codigo}`);
  const bloco = await abrirCorrigir(page);
  const mudar = bloco.getByRole('form', { name: 'Mudar de empresa (extra)' });
  await mudar.getByLabel('Nova empresa').selectOption({ label: EMPRESA_B });
  await mudar.getByLabel('Motivo').fill(MOTIVO);
  await mudar.getByRole('button', { name: `Mudar para ${EMPRESA_B}` }).click();
  await expect(mudar.getByText(`A empresa ${EMPRESA_B} já tem a ${naB.codigo} aberta com a mesma etiqueta (${etiqueta}).`, { exact: false })).toBeVisible();
  await expect(page).toHaveURL(`/fluxo/retiradas-full/${r.codigo}`);
  expect(await empresaNoBanco(r.codigo)).toBe(a);
});
