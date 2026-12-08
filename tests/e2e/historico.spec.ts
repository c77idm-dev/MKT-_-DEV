import { expect, test } from '@playwright/test';
import { devolucaoV2Teste } from '../../src/modules/analise/apoio-testes';
import { decidirAnalise } from '../../src/modules/analise/decidir';
import { empresaPadraoTeste } from '../helpers/fabricas';
import { abrirHistorico, comBanco, entrarComo, semRolagemLateral, usuarioPorEmail } from './apoio';
import { USUARIOS_E2E } from './dados';

/** (extra, E34, Frente B) Histórico do Gestor (/fluxo/historico) e a linha do tempo da devolução. */

async function decidida(destino: 'BOM' | 'PROBLEMA') {
  return comBanco(async (db) => {
    const operador = await usuarioPorEmail(db, USUARIOS_E2E.operador.email);
    const gestor = await usuarioPorEmail(db, USUARIOS_E2E.gestor.email);
    const empresaId = await empresaPadraoTeste(db);
    const d = await devolucaoV2Teste(db, { status: 'AGUARDANDO_ANALISE', empresaId, criador: operador, operador });
    await decidirAnalise(
      db,
      { devolucaoId: d.id, dadosVersao: 1, geral: { destino, motivo: destino === 'PROBLEMA' ? 'USADO' : null }, porUnidade: [], observacao: `Obs ${d.codigo}` },
      gestor,
    );
    return { ...d, empresaId };
  });
}

test('o Gestor vê o que foi decidido, filtra por decisão e abre a linha do tempo', async ({ page }) => {
  const bom = await decidida('BOM');
  const problema = await decidida('PROBLEMA');
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto(`/fluxo/historico?empresa=${bom.empresaId}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Histórico de decisões (extra)' })).toBeVisible();
  await expect(page.getByRole('link', { name: new RegExp(`^${bom.codigo}\\b`) })).toBeVisible();
  await expect(page.getByRole('link', { name: new RegExp(`^${problema.codigo}\\b`) })).toBeVisible();
  await semRolagemLateral(page);

  await page.getByLabel('Decisão').selectOption({ label: 'Problema' });
  await page.getByRole('button', { name: 'Filtrar' }).click();
  await expect(page).toHaveURL(/decisao=PROBLEMA/);
  await expect(page.getByRole('link', { name: new RegExp(`^${problema.codigo}\\b`) })).toBeVisible();
  await expect(page.getByRole('link', { name: new RegExp(`^${bom.codigo}\\b`) })).toHaveCount(0);

  await page.getByRole('link', { name: new RegExp(`^${problema.codigo}\\b`) }).click();
  await expect(page).toHaveURL(new RegExp(`linha=${problema.codigo}`));
  // (extra, 08/12) O histórico começa recolhido: abre antes de olhar dentro.
  const linha = await abrirHistorico(page.getByTestId('secao-historico'));
  await expect(linha.getByText('Gestor decidiu o estoque')).toBeVisible();
  await expect(linha.getByText(/Estoque Problema \(Usado\)/)).toBeVisible();
  await expect(linha.getByText(`Obs.: "Obs ${problema.codigo}"`, { exact: false })).toBeVisible();
  await semRolagemLateral(page);
});

test('o Operador não abre o Histórico do Gestor (vai à Bancada)', async ({ page }) => {
  await entrarComo(page, USUARIOS_E2E.operador);
  await page.goto('/fluxo/historico');
  await expect(page).toHaveURL(/\/bancada$/);
});
