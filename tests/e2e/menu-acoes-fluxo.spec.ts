import { expect, test } from '@playwright/test';
import { abrirMenuAcoes, ehCelular, entrarComo, semRolagemLateral } from './apoio';
import { USUARIOS_E2E } from './dados';

// (E36, decisão do usuário 03/12) Sem "Receber pacote": a tela do Gestor é só gestão (receber é do Operador, na Bancada).
const ACOES = [
  { rotulo: 'Nova devolução', quando: 'Vai chegar uma devolução' },
  { rotulo: 'Retiradas do Full', quando: 'Voltou do armazém do ML' },
  { rotulo: 'Planilha Volta ao armazém', quando: 'Ver o que volta para venda' },
  // (extra, 11/12) Sem o Quadro no computador, a etapa 4 entra no menu.
  { rotulo: 'Destinação Fiscal e Estoque', quando: 'Ver Estoque Bom e Estoque Problema' },
  // (extra, E34) Quem acompanha: a fila de Análise, o Histórico e as Conversas com o Operador.
  { rotulo: 'Análise', quando: 'Decidir o destino do que chegou' },
  { rotulo: 'Histórico', quando: 'Ver o que já foi feito' },
  { rotulo: 'Conversas', quando: 'Falar com o Operador' },
  // (extra, E29) Só do Gestor: o que foi apagado, de onde ele restaura.
  { rotulo: 'Apagadas', quando: 'Apagou algo por engano' },
];

// (E29) O Operador não tem o Fluxo nem o menu (a Bancada é a tela dele): quem vê as 8 ações (com "Apagadas") é o Gestor.
test('Gestor: "O que você quer fazer?" mostra as 8 ações (sem "Receber pacote", E36), fecha com Esc e "Nova devolução" abre o cadastro', async ({
  page,
}, testInfo) => {
  await entrarComo(page, USUARIOS_E2E.gestor);
  const gatilho = page.getByRole('button', { name: 'O que você quer fazer?' });
  expect((await gatilho.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  // As 4 entradas antigas não ficam mais soltas no topo.
  for (const nome of ['Recebimento', 'Receber pacote', 'Retiradas do Full', 'Planilha Volta ao armazém']) {
    await expect(page.getByRole('link', { name: nome, exact: true })).toHaveCount(0);
  }

  const menu = await abrirMenuAcoes(page);
  const links = menu.getByRole('link');
  await expect(links).toHaveCount(ACOES.length);
  for (const [i, acao] of ACOES.entries()) {
    const link = links.nth(i);
    await expect(link).toHaveAccessibleName(acao.rotulo);
    await expect(link).toHaveAccessibleDescription(acao.quando);
    await expect(link).toContainText(acao.quando);
    await expect(link).toBeInViewport();
    expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  const fechar = menu.getByRole('button', { name: 'Fechar' });
  expect((await fechar.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await semRolagemLateral(page);
  const caixa = (await menu.boundingBox())!;
  const tela = page.viewportSize()!;
  if (ehCelular(testInfo)) {
    // Folha presa embaixo, na largura toda.
    await expect.poll(async () => Math.round(((await menu.boundingBox())?.y ?? 0) + caixa.height)).toBe(tela.height);
    expect(Math.round(caixa.width)).toBe(tela.width);
  } else {
    expect(caixa.width).toBeLessThanOrEqual(420);
  }

  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(gatilho).toBeFocused();

  // O toque no fundo, fora do painel, também fecha.
  await abrirMenuAcoes(page);
  await page.mouse.click(10, 10);
  await expect(menu).toBeHidden();

  await abrirMenuAcoes(page);
  await menu.getByRole('link', { name: 'Nova devolução' }).click();
  await expect(page).toHaveURL(/\/fluxo\/devolucoes\/nova$/);
});
