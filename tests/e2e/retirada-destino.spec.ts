import { expect, test, type Locator, type Page } from '@playwright/test';
import { eq } from 'drizzle-orm';
import { itensRetiradaFull, retiradasFull } from '../../src/db/schema';
import { hojeEmBrasilia } from '../../src/modules/volta-armazem/dominio';
import { criarRetiradaTeste } from '../helpers/fabricas-retiradas';
import { esperarEnviada, fotoDeTeste } from './apoio-conferencia';
import { abrirHistorico, aguardarHidratacao, codigoUnico, comBanco, entrarComo, semRolagemLateral, usuarioPorEmail } from './apoio';
import { USUARIOS_E2E } from './dados';

/**
 * Emenda E30 (extra): o destino de cada item da Retirada do Full (Estoque Bom ou Estoque Problema). O Operador decide na
 * tela da retirada (coberto em retirada-full.spec.ts); aqui o Gestor e o Fiscal acompanham, a planilha Volta ao armazém só
 * traz o Bom e o Gestor troca o destino. Roda no computador e no celular; cada teste cria os próprios dados.
 */
const TRAVA_MS = 700;

/** Retirada Conferida com um item Bom (Fone) e um Problema (Cabo), com descrições únicas. */
async function prepararRetirada() {
  const fone = `Fone ${codigoUnico('E30')}`;
  const cabo = `Cabo ${codigoUnico('E30')}`;
  const codigo = await comBanco(async (db) => {
    const operador = await usuarioPorEmail(db, USUARIOS_E2E.operador.email);
    const r = await criarRetiradaTeste(db, operador, {
      itens: [
        { eanLido: codigoUnico('781'), descricao: fone, quantidade: 2, destino: 'BOM' },
        { eanLido: codigoUnico('782'), descricao: cabo, quantidade: 1, destino: 'PROBLEMA', motivo: 'USADO', observacao: 'sem a caixa' },
      ],
      concluidaEm: new Date(),
      etiqueta: codigoUnico('FULL'),
    });
    return r.codigo;
  });
  return { fone, cabo, codigo };
}

async function naPlanilha(page: Page, descricao: string): Promise<boolean> {
  const hoje = hojeEmBrasilia();
  await page.goto(`/fluxo/estoque-bom?de=${hoje}&ate=${hoje}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Estoque Bom' })).toBeVisible();
  return (await page.getByRole('article').filter({ hasText: descricao }).count()) > 0;
}

async function abrirCorrigir(page: Page): Promise<Locator> {
  const bloco = page.locator('details', { hasText: 'Corrigir (Gestor) (extra)' });
  const resumo = bloco.locator('summary');
  await expect(resumo).toBeVisible();
  await aguardarHidratacao(resumo);
  // Depois do redirecionamento à mesma URL o bloco pode ter ficado aberto: só abre se estiver fechado.
  if ((await bloco.getAttribute('open')) === null) await resumo.click();
  await expect(bloco).toHaveAttribute('open', '');
  return bloco;
}

async function trocarDestino(page: Page, bloco: Locator, descricao: string, motivo?: string) {
  const form = bloco.locator('form').filter({ hasText: descricao });
  if (motivo) await form.getByLabel('Motivo do Estoque Problema').selectOption(motivo);
  await form.getByRole('button', { name: 'Trocar destino' }).click();
  await expect(form.getByText(/^Tem certeza\?/)).toBeFocused();
  await semRolagemLateral(page);
  await page.waitForTimeout(TRAVA_MS + 100);
  await form.getByRole('button', { name: 'Sim, trocar o destino' }).click();
}

test('o Gestor vê o destino decidido, e a planilha Volta ao armazém só traz o item Bom', async ({ page }) => {
  const { fone, cabo, codigo } = await prepararRetirada();
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto(`/fluxo/retiradas-full/${codigo}`);
  const itemFone = page.getByRole('article', { name: fone });
  const itemCabo = page.getByRole('article', { name: cabo });
  await expect(itemFone).toContainText('Estoque Bom');
  await expect(itemCabo).toContainText('Estoque Problema');
  await expect(itemCabo).toContainText('Motivo: Usado');
  await expect(itemCabo).toContainText('Observação: sem a caixa');
  await semRolagemLateral(page);

  expect(await naPlanilha(page, fone)).toBe(true);
  expect(await naPlanilha(page, cabo)).toBe(false);
});

test('o Fiscal e o Gestor acompanham a lista "Estoque Problema das retiradas", com filtro; o Operador vai para a Bancada', async ({ page }) => {
  const { fone, cabo, codigo } = await prepararRetirada();
  await entrarComo(page, USUARIOS_E2E.fiscal);
  await page.goto('/fluxo/retiradas-full');
  await page.getByRole('link', { name: 'Estoque Problema das retiradas' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Estoque Problema das retiradas' })).toBeVisible();
  await page.getByLabel('Código da retirada').fill(codigo);
  await page.getByRole('button', { name: 'Filtrar' }).click();
  const linha = page.getByRole('article').filter({ hasText: cabo });
  await expect(linha).toHaveCount(1);
  await expect(linha).toContainText('Quantidade: 1');
  await expect(linha).toContainText('Usado');
  await expect(linha).toContainText('Observação: sem a caixa');
  await expect(page.getByRole('article').filter({ hasText: fone })).toHaveCount(0);
  await semRolagemLateral(page);
  // Motivo diferente: o item some.
  await page.getByLabel('Motivo').selectOption('AVARIADO');
  await page.getByRole('button', { name: 'Filtrar' }).click();
  await expect(page.getByText('Nenhum item com esse filtro.')).toBeVisible();
  await page.getByRole('link', { name: 'Limpar' }).click();
  await expect(page).toHaveURL(/\/fluxo\/retiradas-full\/problema$/);
  await expect(page.getByRole('link', { name: 'Limpar' })).toHaveCount(0);
  await page.getByLabel('Código da retirada').fill(codigo);
  await page.getByRole('button', { name: 'Filtrar' }).click();
  await expect(page.getByRole('article').filter({ hasText: cabo })).toHaveCount(1);
  await page.getByRole('link', { name: codigo, exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/fluxo/retiradas-full/${codigo}$`));
  // O Fiscal só vê: sem o Corrigir.
  await expect(page.locator('details', { hasText: 'Corrigir (Gestor) (extra)' })).toHaveCount(0);

  await page.context().clearCookies();
  await entrarComo(page, USUARIOS_E2E.operador);
  await page.goto('/fluxo/retiradas-full/problema');
  await expect(page).toHaveURL(/\/bancada/);
});

test('o Gestor troca o destino de um item na retirada conferida, com confirmação, e a planilha e a lista acompanham', async ({ page }) => {
  const { fone, cabo, codigo } = await prepararRetirada();
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto(`/fluxo/retiradas-full/${codigo}`);
  let bloco = await abrirCorrigir(page);
  await expect(bloco.getByRole('heading', { name: 'Trocar o destino de um item' })).toBeVisible();

  // Problema → Bom: o aviso da planilha vem na confirmação.
  const formCabo = bloco.locator('form').filter({ hasText: cabo });
  await expect(formCabo).toContainText('Agora: Estoque Problema · Usado');
  await formCabo.getByRole('button', { name: 'Trocar destino' }).click();
  await expect(formCabo.getByText(/entra na planilha Volta ao armazém/)).toBeVisible();
  await page.waitForTimeout(TRAVA_MS + 100);
  await formCabo.getByRole('button', { name: 'Sim, trocar o destino' }).click();
  await expect(page).toHaveURL(new RegExp(`/fluxo/retiradas-full/${codigo}\\?ok=destino_trocado$`));
  await expect(page.getByText('Destino do item trocado. A mudança ficou no histórico. (extra)')).toBeVisible();
  await expect(page.getByRole('article', { name: cabo })).toContainText('Estoque Bom');
  // (extra, 08/12) O histórico começa recolhido: abre antes de olhar dentro.
  await abrirHistorico(page.getByRole('region', { name: /^Histórico/ }));
  await expect(page.getByText(`${cabo}: de Estoque Problema (Usado) para Estoque Bom`)).toBeVisible();

  // Bom → Problema (o Fone), com o motivo obrigatório.
  bloco = await abrirCorrigir(page);
  await trocarDestino(page, bloco, fone, 'COM_DEFEITO');
  await expect(page).toHaveURL(new RegExp(`/fluxo/retiradas-full/${codigo}\\?ok=destino_trocado$`));
  await expect(page.getByRole('article', { name: fone })).toContainText('Motivo: Com defeito');

  const salvo = await comBanco(async (db) => {
    const [r] = await db.select().from(retiradasFull).where(eq(retiradasFull.codigo, codigo));
    const itens = await db.select().from(itensRetiradaFull).where(eq(itensRetiradaFull.retiradaId, r.id));
    return itens.map((i) => [i.descricao, i.destino, i.motivo, i.entrouNaPlanilhaEm !== null]).sort();
  });
  expect(salvo).toEqual([
    [cabo, 'BOM', null, true],
    [fone, 'PROBLEMA', 'COM_DEFEITO', false],
  ]);
  // A planilha trocou: agora o Cabo está e o Fone saiu.
  expect(await naPlanilha(page, cabo)).toBe(true);
  expect(await naPlanilha(page, fone)).toBe(false);
});

test('o Operador divide 5 em 4 Bom + 1 Problema e conclui; o Gestor vê as duas linhas e a planilha traz 4', async ({ page }) => {
  const cabo = `Cabo ${codigoUnico('E30D')}`;
  const codigo = await comBanco(async (db) => {
    const operador = await usuarioPorEmail(db, USUARIOS_E2E.operador.email);
    const r = await criarRetiradaTeste(db, operador, { itens: [{ eanLido: codigoUnico('785'), descricao: cabo, quantidade: 5 }], etiqueta: codigoUnico('FULL') });
    return r.codigo;
  });
  await entrarComo(page, USUARIOS_E2E.operador);
  await page.goto(`/fluxo/retiradas-full/${codigo}`);
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Tirar Foto da etiqueta', { exact: true }).setInputFiles(await fotoDeTeste('etiqueta-divisao.jpg'));
  await esperarEnviada(page, 'Foto da etiqueta');

  await page.getByRole('button', { name: 'Dividir este item' }).click();
  await page.getByLabel(/Quantas unidades vão para o Estoque Problema/).fill('1');
  await page.getByLabel('Motivo do problema').selectOption('AVARIADO');
  await semRolagemLateral(page);
  await page.getByRole('button', { name: 'Dividir', exact: true }).click();

  const linha4 = page.getByRole('article').filter({ hasText: 'Quantidade: 4' });
  const linha1 = page.getByRole('article').filter({ hasText: 'Quantidade: 1' });
  await expect(linha4).toHaveCount(1);
  await expect(linha1).toHaveCount(1);
  await expect(linha1.getByRole('radio', { name: 'Estoque Problema' })).toBeChecked();
  await expect(linha4.getByRole('radio', { name: 'Estoque Bom' })).not.toBeChecked();
  // Sem o destino da linha de 4, não conclui.
  const concluir = page.getByRole('button', { name: 'Concluir retirada' });
  await concluir.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Escolha o destino do item que falta' })).toBeVisible();
  await linha4.getByRole('radio', { name: 'Estoque Bom' }).check();
  await concluir.click();
  await expect(page.getByText('Conferida', { exact: true })).toBeVisible();
  // (extra, 08/12) O histórico começa recolhido: abre antes de olhar dentro.
  await abrirHistorico(page.getByRole('region', { name: /^Histórico/ }));
  await expect(page.getByText(`${cabo}: dividido: 1 unidade para Estoque Problema (Avariado)`)).toBeVisible();

  await page.context().clearCookies();
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto(`/fluxo/retiradas-full/${codigo}`);
  await expect(page.getByRole('article', { name: cabo })).toHaveCount(2);
  await expect(page.getByRole('article', { name: cabo }).filter({ hasText: 'Quantidade: 4' })).toContainText('Estoque Bom');
  await expect(page.getByRole('article', { name: cabo }).filter({ hasText: 'Quantidade: 1' })).toContainText('Estoque Problema');
  await semRolagemLateral(page);

  const hoje = hojeEmBrasilia();
  await page.goto(`/fluxo/estoque-bom?de=${hoje}&ate=${hoje}`);
  const naPlan = page.getByRole('article').filter({ hasText: cabo });
  await expect(naPlan).toHaveCount(1);
  await expect(naPlan).toContainText('Quantidade: 4');
});
