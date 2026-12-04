import { eq } from 'drizzle-orm';
import { expect, test } from '@playwright/test';
import { devolucoes, evidencias } from '../../src/db/schema';
import { abrirReceberPacote, codigoUnico, comBanco, entrarComo, fluxoV2, semRolagemLateral } from './apoio';
import { esperarEnviada, fotoDeTeste } from './apoio-conferencia';
import { USUARIOS_E2E } from './dados';

test('pacote não identificado: registra e já tira a Foto 1 e a Foto 2 (spec §6.2)', async ({ page }) => {
  const rastreio = codigoUnico('NIF');
  await entrarComo(page, USUARIOS_E2E.operador);
  await abrirReceberPacote(page);
  await page.getByLabel('Código de Rastreamento').fill(rastreio);
  await page.getByRole('button', { name: 'Registrar chegada' }).click();
  // (E29) "De onde veio este pacote?": de cliente, sem cadastro (o botão vale 0,7 s depois de aparecer).
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: 'Devolução de cliente' }).click();
  // (E31) A escolha do marketplace: "Não sei" (o botão vale 0,7 s depois de aparecer).
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: 'Não sei' }).click();
  // (E32) "Quais produtos vieram?": aqui sem informar produtos (o caminho da E31).
  await page.waitForTimeout(800);
  await page.getByRole('button', { name: 'Registrar sem informar produtos (o Gestor liga depois)' }).click();
  await expect(page.getByRole('heading', { name: 'Fotos do pacote' })).toBeVisible();
  await semRolagemLateral(page);
  await page.getByLabel('Tirar Foto 1', { exact: true }).setInputFiles(await fotoDeTeste('etiqueta.jpg'));
  await page.getByLabel('Tirar Foto 2', { exact: true }).setInputFiles(await fotoDeTeste('embalagem.jpg'));
  await esperarEnviada(page, 'Foto 1');
  await esperarEnviada(page, 'Foto 2');
  const { tipos, fluxo } = await comBanco(async (db) => {
    const [d] = await db.select({ id: devolucoes.id, fluxo: devolucoes.fluxoVersao }).from(devolucoes).where(eq(devolucoes.rastreio, rastreio));
    const tipos = (await db.select({ tipo: evidencias.tipo }).from(evidencias).where(eq(evidencias.devolucaoId, d.id))).map((e) => e.tipo).sort();
    return { tipos, fluxo: d.fluxo };
  });
  expect(tipos).toEqual(['FOTO_1_ETIQUETA', 'FOTO_2_EMBALAGEM']);
  // (E34) O pacote não identificado nasce no fluxo da chave FLUXO_DAS_NOVAS; no 2, as Fotos 1 e 2 valem só neste recebimento.
  expect(fluxo).toBe(fluxoV2() ? 2 : 1);
});
