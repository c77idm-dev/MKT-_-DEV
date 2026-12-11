import { sql } from 'drizzle-orm';
import type { Page } from '@playwright/test';
import { comBanco } from './apoio';

/** Catálogo do ML (extra): começa sem os produtos CAT-* do ML falso, sem as ligações, sem os pares de EAN e sem a situação das contas. */
export async function semCatalogoImportado(): Promise<void> {
  await comBanco(async (db) => {
    await db.execute(sql`delete from produtos where sku like 'CAT-%'`);
    await db.execute(sql`delete from ean_repetido_catalogo`);
    await db.execute(sql`delete from importacoes_catalogo_ml`);
    await db.execute(sql`delete from pgboss.job where name = 'ml.catalogo'`);
  });
}

/** Com CAPTURAS_CATALOGO=<pasta>, guarda a captura da tela (só para conferir o visual; fora dos testes normais). */
export async function capturar(page: Page, nome: string): Promise<void> {
  const pasta = process.env.CAPTURAS_CATALOGO;
  if (pasta) await page.screenshot({ path: `${pasta}/${nome}.png`, fullPage: true });
}
