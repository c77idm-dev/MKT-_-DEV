import { expect, test } from '@playwright/test';
import { criarDevolucaoTeste } from '../helpers/fabricas';
import { abrirBusca, codigoUnico, comBanco, ehCelular, entrar, semRolagemLateral, usuarioPorEmail } from './apoio';
import { USUARIOS_E2E } from './dados';

test('o Fluxo mostra a devolução nova (etapa 1 no celular, Planilha no computador) e a busca acha pelo rastreio', async ({ page }, testInfo) => {
  const rastreio = codigoUnico('QF');
  const codigo = await comBanco(async (db) => {
    const operador = await usuarioPorEmail(db, USUARIOS_E2E.operador.email);
    return (await criarDevolucaoTeste(db, operador, { rastreio, canal: 'MAGALU' })).codigo;
  });
  await entrar(page, USUARIOS_E2E.fiscal);
  await expect(page).toHaveURL(/\/fluxo$/);
  await semRolagemLateral(page);

  if (ehCelular(testInfo)) {
    const etapas = page.getByRole('navigation', { name: 'Etapas' });
    const links = etapas.getByRole('link');
    await expect(links).toHaveCount(5);
    // Cada botão do seletor tem pelo menos 44 px de altura e de largura.
    for (const link of await links.all()) {
      const caixa = await link.boundingBox();
      expect(caixa?.height).toBeGreaterThanOrEqual(44);
      expect(caixa?.width).toBeGreaterThanOrEqual(44);
    }
    // Sem etapa na URL, abre a primeira etapa com devoluções (a 1, onde a devolução nova está).
    await expect(etapas.getByRole('link', { name: /^Pedidos Pendentes de Chegada: \d+ devoluç/ })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('link', { name: new RegExp(codigo) }).first()).toBeVisible();

    await etapas.getByRole('link', { name: /^Pedidos Chegados - Aguardando Conferência/ }).click();
    await expect(page).toHaveURL(/\/fluxo\?etapa=2$/);
    await expect(page.getByRole('heading', { level: 2, name: '2. Pedidos Chegados - Aguardando Conferência' })).toBeVisible();
    await expect(etapas.getByRole('link', { name: /^Pedidos Chegados - Aguardando Conferência/ })).toHaveAttribute('aria-current', 'page');
    // Os cartões mudam: a devolução pendente da etapa 1 não aparece na etapa 2.
    await expect(page.getByRole('link', { name: new RegExp(codigo) })).toHaveCount(0);
    await semRolagemLateral(page);

    // Etapa 5: nota curta, sem aviso alarmante.
    await etapas.getByRole('link', { name: /^Agrupamento por Fornecedor/ }).click();
    await expect(page).toHaveURL(/\/fluxo\?etapa=5$/);
    await expect(page.getByRole('region', { name: /Agrupamento por Fornecedor/ })).toContainText(/LOT-\d{6}|Nenhum lote em andamento\./);
    await semRolagemLateral(page);

    // Etapa inválida na URL: não quebra e cai numa etapa válida.
    await page.goto('/fluxo?etapa=99');
    await expect(etapas.locator('[aria-current="page"]')).toHaveCount(1);
    // Cai na primeira etapa com devoluções: a 1, onde a devolução criada acima está.
    await expect(etapas.getByRole('link', { name: /^Pedidos Pendentes de Chegada/ })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('heading', { level: 1, name: 'Devoluções', exact: true })).toBeVisible();
    await page.goto('/fluxo');
  } else {
    // (extra, 11/12) No computador, só a Planilha: sem a escolha "Quadro | Planilha"; o endereço antigo do Quadro cai nela.
    await expect(page.getByRole('navigation', { name: 'Visão do fluxo' })).toHaveCount(0);
    await page.goto('/fluxo?visao=quadro');
    await expect(page).toHaveURL(/\/fluxo$/);
    await expect(page.locator('section[aria-labelledby^="coluna-"]')).toHaveCount(0);
    await expect(page.getByRole('link', { name: new RegExp(codigo) }).first()).toBeVisible();
    // No computador, a busca é a da Planilha (a Busca Avançada fica só no celular).
    await page.getByRole('searchbox', { name: 'Buscar na planilha' }).fill(rastreio);
    await page.getByRole('button', { name: 'Buscar', exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/fluxo\\?q=${rastreio}$`));
    await expect(page.getByRole('link', { name: new RegExp(codigo) }).first()).toBeVisible();
    return;
  }

  await abrirBusca(page);
  await page.getByRole('textbox', { name: 'Código de Rastreamento' }).fill(rastreio);
  await page.getByRole('button', { name: 'Buscar' }).click();
  await expect(page).toHaveURL(/\/fluxo\/busca\?/);
  await expect(page.getByRole('link', { name: new RegExp(codigo) })).toBeVisible();
  await expect(page.getByText('1 devolução', { exact: true })).toBeVisible();
});
