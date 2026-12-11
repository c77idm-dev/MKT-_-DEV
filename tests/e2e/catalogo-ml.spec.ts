/**
 * Catálogo do ML (extra), modo api com o ML falso: o Gestor importa a conta única ("Conta do Mercado Livre") e vê o resumo
 * no singular ("1 conta", "1 erro"). Os anúncios ficam ligados ao balde "A classificar".
 */
import { expect, test } from '@playwright/test';
import { entrarComo, semRolagemLateral } from './apoio';
import { emModoFalso, garantirContaFalsa } from './apoio-ml';
import { semCatalogoImportado } from './apoio-catalogo';
import { USUARIOS_E2E } from './dados';

test.skip(!emModoFalso(), 'O e2e do Mercado Livre roda só com ML_CONECTOR=falso.');

// Não deixa produtos CAT-* no banco do e2e: eles levam EAN que outros specs esperam para si.
test.afterAll(semCatalogoImportado);

test('o Gestor importa a conta do Mercado Livre', async ({ page }) => {
  test.setTimeout(240_000);
  await garantirContaFalsa();
  await semCatalogoImportado();
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto('/cadastros/produtos/catalogo-ml');
  await page.getByRole('button', { name: 'Importar catálogo do ML' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Importação pedida para 1 conta.' })).toBeVisible();
  const conta = page.getByRole('article', { name: 'Conta do Mercado Livre' });
  await expect(conta).toContainText('Concluída em', { timeout: 120_000 });
  await expect(conta).toContainText(/4 novos · 0 atualizados · 1 sem SKU · 1 erro/);
  await semRolagemLateral(page);
});
