import { eq } from 'drizzle-orm';
import { expect, test, type Page } from '@playwright/test';
import { itensRetiradaFull, retiradasFull } from '../../src/db/schema';
import { criarRetirada } from '../../src/modules/retiradas/retiradas';
import { criarProdutoTeste, empresaPadraoTeste } from '../helpers/fabricas';
import { abrirHistorico, abrirMenuAcoes, abrirReceberPacote, codigoUnico, comBanco, entrarComo, paginaNaoEncontrada, semRolagemLateral, usuarioPorEmail, abrirRetiradaNaEmpresa } from './apoio';
import { esperarEnviada, fotoDeTeste } from './apoio-conferencia';
import { USUARIOS_E2E } from './dados';

// "Câmera falsa" do Chromium: o leitor abre de verdade; o código é digitado (como o leitor USB), igual aos outros e2e.
test.use({ permissions: ['camera'], launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } });

/** EAN só de dígitos e único por execução (o banco do e2e é o mesmo para o computador e o celular). */
function eanUnico(prefixo: string): string {
  return `${prefixo}${Date.now()}${Math.floor(Math.random() * 90 + 10)}`;
}

async function bipar(page: Page, ean: string) {
  await page.getByLabel('EAN do produto').fill(ean);
  await page.getByRole('button', { name: 'Somar', exact: true }).click();
}

test('retirada do Full: do "De onde veio este pacote?" (E29) até Conferida (melhoria 3)', async ({ page }) => {
  const etiqueta = codigoUnico('FULL');
  const eanFone = eanUnico('781');
  const eanCarregador = eanUnico('782');
  const eanSemCadastro = eanUnico('783');
  await comBanco(async (db) => {
    await criarProdutoTeste(db, { sku: codigoUnico('SKUF'), ean: eanFone, descricao: 'Fone Bluetooth de teste' });
    await criarProdutoTeste(db, { sku: codigoUnico('SKUC'), ean: eanCarregador, descricao: 'Carregador de teste' });
  });

  await entrarComo(page, USUARIOS_E2E.operador);
  await abrirReceberPacote(page);
  await page.getByLabel('Código de Rastreamento').fill(etiqueta);
  await page.getByRole('button', { name: 'Registrar chegada' }).click();
  const botaoFull = page.getByRole('button', { name: 'É retirada do Full' });
  await expect(botaoFull).toBeVisible();
  await expect(page.getByRole('button', { name: 'Devolução de cliente' })).toBeVisible();
  expect((await botaoFull.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await semRolagemLateral(page);
  await page.waitForTimeout(800); // trava do toque duplo (0,7 s)
  await botaoFull.click();
  await abrirRetiradaNaEmpresa(page);

  await expect(page).toHaveURL(/\/fluxo\/retiradas-full\/RF-\d{6,}$/);
  const codigo = page.url().split('/').pop()!;
  // (extra, E35) Este teste cobre o fluxo antigo: com a chave FLUXO_DAS_RETIRADAS=2 (npm run test:e2e:v2r) a retirada nasce no
  // fluxo novo, então volta ao antigo aqui (como as retiradas abertas antes do deploy). O fluxo novo: retirada-v2-operador.
  await comBanco((db) => db.update(retiradasFull).set({ fluxoVersao: 1 }).where(eq(retiradasFull.codigo, codigo)));
  await page.reload();
  await expect(page.getByText('Retirada do Full: produtos voltando do armazém do Mercado Livre (pode incluir devoluções de clientes). Não tem reclamação nem NF de devolução. Confira os itens e guarde no estoque.')).toBeVisible();
  await page.waitForLoadState('networkidle');

  // A câmera falsa abre e fecha pelo leitor do produto.
  await page.getByRole('button', { name: 'Ler código de barras' }).click();
  await expect(page.getByRole('dialog', { name: 'Leitor do código de barras' })).toBeVisible();
  await page.getByRole('button', { name: 'Fechar câmera' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // Concluir sem a foto e sem item é barrado na tela, com o foco no alerta.
  await page.getByRole('button', { name: 'Concluir retirada' }).click();
  // O anúncio de rota do Next também é role="alert": filtra pelo texto.
  const alerta = page.getByRole('alert').filter({ hasText: 'Tire a foto da etiqueta.' });
  await expect(alerta).toContainText('Tire a foto da etiqueta.');
  await expect(alerta).toContainText('Bipe pelo menos 1 produto.');
  await expect(alerta).toBeFocused();

  await bipar(page, eanFone);
  await expect(page.getByRole('status').filter({ hasText: 'Somado' })).toContainText('Fone Bluetooth de teste (1)');
  await bipar(page, eanFone);
  await expect(page.getByRole('status').filter({ hasText: 'Somado' })).toContainText('Fone Bluetooth de teste (2)');
  await bipar(page, eanCarregador);
  await expect(page.getByRole('heading', { name: 'Carregador de teste' })).toBeVisible();
  await bipar(page, eanSemCadastro);
  await page.getByLabel('Descrição curta').fill('Cabo USB-C genérico');
  await page.getByRole('button', { name: 'Incluir sem cadastro' }).click();
  const semCadastro = page.getByRole('article', { name: 'Cabo USB-C genérico' });
  await expect(semCadastro.getByText('sem cadastro')).toBeVisible();

  // + e − no carregador; "Remover" pede o segundo toque.
  await page.getByRole('button', { name: 'Aumentar Carregador de teste' }).click();
  await expect(page.getByRole('article', { name: 'Carregador de teste' }).getByText('Quantidade: 2')).toBeVisible();
  await page.getByRole('button', { name: 'Diminuir Carregador de teste' }).click();
  await expect(page.getByRole('article', { name: 'Carregador de teste' }).getByText('Quantidade: 1')).toBeVisible();
  await page.getByRole('button', { name: 'Remover Carregador de teste' }).click();
  await expect(page.getByRole('button', { name: 'Toque de novo para remover Carregador de teste' })).toBeVisible();
  await page.getByRole('heading', { name: 'Bipar produto' }).click();
  await expect(page.getByRole('button', { name: 'Remover Carregador de teste' })).toBeVisible();

  // Fotos: a da etiqueta (obrigatória) e a opcional do item, pela mesma fila das evidências.
  await page.getByLabel('Tirar Foto da etiqueta', { exact: true }).setInputFiles(await fotoDeTeste('etiqueta-full.jpg'));
  await semCadastro.getByLabel('Tirar Foto do item', { exact: true }).setInputFiles(await fotoDeTeste('item-full.jpg'));
  await esperarEnviada(page, 'Foto da etiqueta');
  await expect(semCadastro.getByRole('group', { name: 'Foto do item' })).toContainText(/Enviada|Pronta/, { timeout: 30_000 });

  const concluir = page.getByRole('button', { name: 'Concluir retirada' });
  expect((await concluir.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await semRolagemLateral(page);

  // (extra, E30) Sem o destino de cada item, a retirada não conclui; o Operador decide Bom ou Problema em cada um.
  await concluir.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Escolha o destino dos 3 itens que faltam' })).toBeVisible();
  const fone = page.getByRole('article', { name: 'Fone Bluetooth de teste' });
  const carregador = page.getByRole('article', { name: 'Carregador de teste' });
  await fone.getByRole('radio', { name: 'Estoque Bom' }).check();
  await carregador.getByRole('radio', { name: 'Estoque Bom' }).check();
  await semCadastro.getByRole('radio', { name: 'Estoque Problema' }).check();
  // Problema pede o motivo (e aceita uma observação); sem ele, não conclui.
  await expect(semCadastro.getByLabel('Motivo do problema')).toBeVisible();
  await concluir.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Escolha o motivo do Estoque Problema.' })).toBeVisible();
  await semCadastro.getByLabel('Observação (opcional)').fill('caixa rasgada');
  await semCadastro.getByLabel('Motivo do problema').selectOption('AVARIADO');
  await expect(fone.getByRole('radio', { name: 'Estoque Bom' })).toBeChecked();
  await semRolagemLateral(page);
  await concluir.click();

  await expect(page.getByText('Conferida', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Concluir retirada' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Histórico' })).toBeVisible();
  // (extra, 08/12) O histórico começa recolhido: abre antes de olhar dentro.
  await abrirHistorico(page.getByRole('region', { name: /^Histórico/ }));
  await expect(page.getByText('Retirada conferida')).toBeVisible();
  // (extra, E30) O que o Operador decidiu aparece no detalhe, com o motivo e a observação, e no histórico.
  await expect(page.getByTestId(/^destino-/).filter({ hasText: 'Estoque Problema' })).toContainText('Motivo: Avariado');
  await expect(page.getByTestId(/^destino-/).filter({ hasText: 'Estoque Problema' })).toContainText('Observação: caixa rasgada');
  await expect(page.getByTestId(/^destino-/).filter({ hasText: 'Estoque Bom' })).toHaveCount(2);
  await expect(page.getByText('Cabo USB-C genérico: Estoque Problema (Avariado)')).toBeVisible();
  await semRolagemLateral(page);

  const salvo = await comBanco(async (db) => {
    const [r] = await db.select().from(retiradasFull).where(eq(retiradasFull.codigo, codigo));
    const itens = await db.select().from(itensRetiradaFull).where(eq(itensRetiradaFull.retiradaId, r.id));
    return {
      situacao: r.situacao,
      etiqueta: r.codigoEtiqueta,
      quantidades: itens.map((i) => i.quantidade).sort(),
      destinos: itens.map((i) => [i.destino, i.motivo, i.observacao]).sort(),
    };
  });
  expect(salvo).toEqual({
    situacao: 'CONFERIDA',
    etiqueta: etiqueta,
    quantidades: [1, 1, 2],
    destinos: [
      ['BOM', null, null],
      ['BOM', null, null],
      ['PROBLEMA', 'AVARIADO', 'caixa rasgada'],
    ],
  });
});

test('a retirada aparece na lista "Retiradas do Full" e não nas devoluções', async ({ page }) => {
  const etiqueta = codigoUnico('FULLL');
  const { codigo } = await comBanco(async (db) => criarRetirada(db, etiqueta, await usuarioPorEmail(db, USUARIOS_E2E.operador.email), await empresaPadraoTeste(db)));
  await entrarComo(page, USUARIOS_E2E.operador);
  // (E29) Na Bancada, a retirada aberta aparece com "Continuar", e o link leva à lista.
  await expect(page.getByRole('region', { name: 'Retirada do Full aberta' }).getByRole('link', { name: `Continuar ${codigo}` })).toBeVisible();
  await page.getByRole('link', { name: 'Ver retiradas do Full' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Retiradas do Full' })).toBeVisible();
  const cartao = page.getByRole('link', { name: new RegExp(`^${codigo}`) });
  await expect(cartao).toContainText(`Etiqueta: ${etiqueta}`);
  await expect(cartao).toContainText('Aberta');
  await expect(cartao).toContainText(`Recebida por ${USUARIOS_E2E.operador.nome}`);
  await semRolagemLateral(page);

  // A busca é de quem acompanha (E29).
  await page.context().clearCookies();
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto(`/fluxo/busca?rastreio=${etiqueta}`);
  await expect(page.getByText('Nenhuma devolução encontrada.')).toBeVisible();
  // (E33) A Planilha lista as retiradas por desenho (o Quadro por etapas, que não as mostrava, saiu em 11/12).
});

test('o Fiscal vê a lista e a retirada, mas não abre nem confere', async ({ page }) => {
  const etiqueta = codigoUnico('FULLF');
  const { codigo } = await comBanco(async (db) => criarRetirada(db, etiqueta, await usuarioPorEmail(db, USUARIOS_E2E.operador.email), await empresaPadraoTeste(db)));
  await entrarComo(page, USUARIOS_E2E.fiscal);
  // (extra) O Fiscal não passa pelo Recebimento: chega às retiradas pelo menu "O que você quer fazer?" do Fluxo,
  // que mostra só as ações de quem acompanha (E34: com Análise, Histórico e Conversas), sem as do Gestor.
  const menu = await abrirMenuAcoes(page);
  const doFiscal = ['Retiradas do Full', 'Planilha Volta ao armazém', 'Destinação Fiscal e Estoque', 'Análise', 'Histórico', 'Conversas'];
  await expect(menu.getByRole('link')).toHaveCount(doFiscal.length);
  for (const [i, nome] of doFiscal.entries()) await expect(menu.getByRole('link').nth(i)).toHaveAccessibleName(nome);
  await expect(menu.getByRole('link', { name: 'Receber pacote' })).toHaveCount(0);
  await expect(menu.getByRole('link', { name: 'Nova devolução' })).toHaveCount(0);
  await expect(menu.getByRole('link', { name: 'Apagadas' })).toHaveCount(0);
  await expect(menu.getByRole('link', { name: 'Planilha Volta ao armazém', exact: true })).toBeVisible();
  const link = menu.getByRole('link', { name: 'Retiradas do Full', exact: true });
  expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await semRolagemLateral(page);
  await link.click();
  await expect(page).toHaveURL(/\/fluxo\/retiradas-full$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Retiradas do Full' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Retirada do Full', exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: new RegExp(`^${codigo}`) }).click();
  await expect(page.getByRole('heading', { level: 1, name: codigo })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Concluir retirada' })).toHaveCount(0);
  await expect(page.getByLabel('EAN do produto')).toHaveCount(0);
  await paginaNaoEncontrada(page, '/fluxo/retiradas-full/nova');
});

// (E36, decisão do usuário 03/12) A tela do Gestor é só gestão: na lista não há o botão de abrir retirada, e a aberta abre só
// para ver e corrigir (sem bipar nem concluir). "Só esconder": a permissão continua (o link direto da nova ainda abre).
test('o Gestor vê a retirada aberta sem conferir: sem bipar, sem concluir, com o Corrigir (E36)', async ({ page }) => {
  const etiqueta = codigoUnico('FULLG');
  const { codigo } = await comBanco(async (db) => criarRetirada(db, etiqueta, await usuarioPorEmail(db, USUARIOS_E2E.operador.email), await empresaPadraoTeste(db)));
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto('/fluxo/retiradas-full');
  await expect(page.getByRole('heading', { level: 1, name: 'Retiradas do Full' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Retirada do Full', exact: true })).toHaveCount(0);
  await expect(page.getByRole('link', { name: '← Fluxo' })).toHaveAttribute('href', '/fluxo');
  await page.getByRole('link', { name: new RegExp(`^${codigo}`) }).click();
  await expect(page.getByRole('heading', { level: 1, name: codigo })).toBeVisible();
  await expect(page.getByText('Retirada do Full: produtos voltando do armazém do Mercado Livre (pode incluir devoluções de clientes). Não tem reclamação nem NF de devolução.', { exact: true })).toBeVisible();
  await expect(page.getByText(/Confira os itens/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Concluir retirada' })).toHaveCount(0);
  await expect(page.getByLabel('EAN do produto')).toHaveCount(0);
  await semRolagemLateral(page);
});
