import { expect, test, type Page } from '@playwright/test';
import { and, eq } from 'drizzle-orm';
import { vendedorFalso } from '../../src/conectores/marketplace/mercadolivre/falso';
import { contasBitbrain, empresas, retiradasFull, usuariosEmpresas } from '../../src/db/schema';
import { criarEmpresaTeste } from '../helpers/fabricas';
import { garantirContaFalsa } from './apoio-ml';
import { pedidoDoMLFalso } from './apoio-pedido-ml';
import { aguardarHidratacao, codigoUnico, comBanco, entrarComo, semRolagemLateral, usuarioPorEmail } from './apoio';
import { URL_E2E, USUARIOS_E2E } from './dados';

/**
 * (extra, 11/12) A Retirada do Full nova nasce na empresa dita pela pessoa, não na do topo (pedido do Nathan: a RF-000013
 * nasceu na IDMSHOP, mas era da GENERAL). O Operador dos e2e ganha uma segunda empresa só durante cada teste ("Zeta E2E
 * Sacola", depois de "Empresa Teste" na ordem: sem cookie, a ativa continua a dos e2e). Roda no computador e no celular.
 */
const EMPRESA_Z = 'Zeta E2E Sacola';
const CONTA_Z = 'e2e-sacola-z';
const SACOLA_Z = 'ZE2E';

async function ativar(page: Page, empresaId: string) {
  await page.context().addCookies([{ name: 'empresa_ativa', value: empresaId, url: URL_E2E }]);
}

/** A empresa dos e2e (A, sem conta e sem código) e a Z, liberada ao Operador enquanto `fn` roda. */
async function comDuasEmpresas<T>(p: { contaNaZ?: boolean; sacolaNaZ?: boolean }, fn: (ids: { a: string; z: string }) => Promise<T>): Promise<T> {
  const ids = await comBanco(async (db) => {
    const a = await criarEmpresaTeste(db);
    const z = await criarEmpresaTeste(db, { nome: EMPRESA_Z });
    const operador = await usuarioPorEmail(db, USUARIOS_E2E.operador.email);
    if (p.contaNaZ) await db.insert(contasBitbrain).values({ empresa: CONTA_Z, nome: 'Conta Z e2e', sellerId: vendedorFalso() }).onConflictDoNothing();
    await db.update(empresas).set({ contaBitbrain: null, codigoSacola: null }).where(eq(empresas.id, a));
    await db
      .update(empresas)
      .set({ contaBitbrain: p.contaNaZ ? CONTA_Z : null, codigoSacola: p.sacolaNaZ ? SACOLA_Z : null })
      .where(eq(empresas.id, z));
    await db.insert(usuariosEmpresas).values({ usuarioId: operador.id, empresaId: z }).onConflictDoNothing();
    return { a, z, operadorId: operador.id };
  });
  try {
    return await fn(ids);
  } finally {
    await comBanco(async (db) => {
      await db.delete(usuariosEmpresas).where(and(eq(usuariosEmpresas.usuarioId, ids.operadorId), eq(usuariosEmpresas.empresaId, ids.z)));
      await db.update(empresas).set({ contaBitbrain: null, codigoSacola: null }).where(eq(empresas.id, ids.z));
    });
  }
}

/** Atalho "Retirada do Full": a etiqueta da sacola e "Continuar". */
async function lerEtiqueta(page: Page, etiqueta: string) {
  await page.goto('/fluxo/retiradas-full/nova');
  const continuar = page.getByRole('button', { name: 'Continuar' });
  await aguardarHidratacao(continuar);
  await page.getByLabel('Código da etiqueta').fill(etiqueta);
  await continuar.click();
  await expect(page.getByRole('heading', { name: 'De qual empresa é esta sacola?' })).toBeVisible();
  await page.waitForTimeout(800); // trava do toque duplo (0,7 s)
}

async function tocar(page: Page, nome: string) {
  await page.waitForTimeout(800); // trava do toque duplo (0,7 s)
  await page.getByRole('button', { name: nome, exact: true }).click();
}

async function empresaDaRetirada(codigo: string) {
  return comBanco(async (db) => (await db.select({ e: retiradasFull.empresaId }).from(retiradasFull).where(eq(retiradasFull.codigo, codigo)))[0]?.e);
}

test('etiqueta amarela: o ID do pedido acha a empresa dona e a retirada nasce nela, mesmo com outra empresa no topo', async ({ page }) => {
  await garantirContaFalsa();
  const pedido = pedidoDoMLFalso();
  await comDuasEmpresas({ contaNaZ: true }, async ({ a, z }) => {
    await entrarComo(page, USUARIOS_E2E.operador);
    await ativar(page, a);
    await lerEtiqueta(page, codigoUnico('FULLAM'));
    // (extra, 16/12) A tela já entra no ID do pedido (etiqueta amarela como principal), sem os dois botões.

    // O número do QR (o triage) não serve.
    const campo = page.getByLabel('ID do pedido (etiqueta amarela)');
    await campo.fill('1000087064940');
    await page.getByRole('button', { name: 'Procurar a empresa' }).click();
    await expect(page.getByTestId('empresa-da-retirada').getByRole('alert')).toContainText('Esse é o número do triage (o do QR). Digite o ID do pedido, o número que começa com 2000.');

    await campo.fill(pedido);
    await page.getByRole('button', { name: 'Procurar a empresa' }).click();
    const escolhida = page.getByTestId('empresa-da-retirada-escolhida');
    await expect(escolhida).toContainText(`Empresa:${EMPRESA_Z}`);
    await expect(escolhida).toContainText(`Dona do pedido ${pedido} no Mercado Livre.`);
    await semRolagemLateral(page);
    await tocar(page, `Abrir retirada na ${EMPRESA_Z}`);
    await expect(page).toHaveURL(/\/fluxo\/retiradas-full\/RF-\d{6,}$/);
    const codigo = page.url().split('/').pop()!;
    expect(await empresaDaRetirada(codigo)).toBe(z);
    // A empresa ativa ainda é a A: a tela diz de quem é a retirada.
    await expect(page.getByTestId('empresa-no-cabecalho')).toHaveText(`Empresa: ${EMPRESA_Z}`);
  });
});

test('sem etiqueta amarela: o código escrito na sacola escolhe a empresa; o cabeçalho e a lista mostram "· sacola"', async ({ page }) => {
  await comDuasEmpresas({ sacolaNaZ: true }, async ({ a, z }) => {
    await entrarComo(page, USUARIOS_E2E.operador);
    await ativar(page, a);
    await lerEtiqueta(page, codigoUnico('FULLSC'));
    await tocar(page, 'Não tenho etiqueta amarela');
    const grupo = page.getByRole('group', { name: 'Qual código está escrito na sacola?' });
    await expect(grupo.getByRole('button')).toHaveText([SACOLA_Z, 'Sem código escrito', 'Voltar']);
    await semRolagemLateral(page);
    await tocar(page, SACOLA_Z);
    await expect(page.getByTestId('empresa-da-retirada-escolhida')).toContainText(`sacola ${SACOLA_Z}`);
    await tocar(page, `Abrir retirada na ${EMPRESA_Z}`);
    await expect(page).toHaveURL(/\/fluxo\/retiradas-full\/RF-\d{6,}$/);
    const codigo = page.url().split('/').pop()!;
    expect(await empresaDaRetirada(codigo)).toBe(z);
    await expect(page.getByTestId('empresa-no-cabecalho')).toHaveText(`Empresa: ${EMPRESA_Z} · sacola ${SACOLA_Z}`);

    // "Sem código escrito" com a única empresa sem código: a empresa dos e2e.
    await lerEtiqueta(page, codigoUnico('FULLSA'));
    await tocar(page, 'Não tenho etiqueta amarela');
    await tocar(page, 'Sem código escrito');
    await tocar(page, 'Abrir retirada na Empresa Teste');
    await expect(page).toHaveURL(/\/fluxo\/retiradas-full\/RF-\d{6,}$/);
    expect(await empresaDaRetirada(page.url().split('/').pop()!)).toBe(a);

    // Na lista da empresa Z, o cartão mostra a empresa com o código da sacola.
    await ativar(page, z);
    await page.goto('/fluxo/retiradas-full');
    await expect(page.locator(`a[href="/fluxo/retiradas-full/${codigo}"]`)).toContainText(`Empresa: ${EMPRESA_Z} · sacola ${SACOLA_Z}`);
  });
});

test('Configurações › Empresas: o Gestor salva o código da sacola (em maiúsculas); o mesmo código em outra empresa é recusado', async ({ page }) => {
  await comDuasEmpresas({}, async () => {
    await entrarComo(page, USUARIOS_E2E.gestor);
    await page.goto('/configuracoes/empresas');
    const cartaoZ = page.getByTestId(`empresa-${EMPRESA_Z}`);
    const campoZ = cartaoZ.getByLabel('Código da sacola do Full (opcional)');
    await aguardarHidratacao(cartaoZ.getByRole('button', { name: `Salvar ${EMPRESA_Z}` }));
    await campoZ.fill(SACOLA_Z.toLowerCase());
    await semRolagemLateral(page);
    await cartaoZ.getByRole('button', { name: `Salvar ${EMPRESA_Z}` }).click();
    await expect(cartaoZ.getByText('Empresa salva.')).toBeVisible();
    await page.reload();
    await expect(page.getByTestId(`empresa-${EMPRESA_Z}`)).toContainText(`Sacola ${SACOLA_Z}`);
    await expect(page.getByTestId(`empresa-${EMPRESA_Z}`).getByLabel('Código da sacola do Full (opcional)')).toHaveValue(SACOLA_Z);

    const cartaoA = page.getByTestId('empresa-Empresa Teste');
    await aguardarHidratacao(cartaoA.getByRole('button', { name: 'Salvar Empresa Teste' }));
    await cartaoA.getByLabel('Código da sacola do Full (opcional)').fill(SACOLA_Z);
    await cartaoA.getByRole('button', { name: 'Salvar Empresa Teste' }).click();
    await expect(cartaoA.getByText(`O código da sacola ${SACOLA_Z} já é da empresa ${EMPRESA_Z}.`)).toBeVisible();
  });
});
