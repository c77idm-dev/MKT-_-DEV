import { expect, test, type Locator, type Page } from '@playwright/test';
import { eq } from 'drizzle-orm';
import { devolucoes, retiradasFull, vendasMl } from '../../src/db/schema';
import { criarDevolucaoTeste, criarProdutoTeste } from '../helpers/fabricas';
import { criarRetiradaTeste } from '../helpers/fabricas-retiradas';
import { aguardarHidratacao, codigoUnico, comBanco, ehCelular, entrarComo, semRolagemLateral, usuarioPorEmail } from './apoio';
import { USUARIOS_E2E } from './dados';

/**
 * Emenda E33 (extra): a Planilha do Gestor em /fluxo no computador (cartões, busca, período, filtros, ordenação, paginação).
 * O Quadro como aba saiu em 11/12/2026 (pedido do Nathan). No celular nada muda: as etapas continuam e a planilha não aparece. Cada teste cria os próprios dados
 * e isola a lista pela busca (um SKU único), porque o banco é o mesmo nos dois projetos.
 */

type Dados = { marca: string; devolucoes: { id: string; codigo: string }[]; retiradaAberta: string; retiradaConferida: string };

/** 16 devoluções (a 1ª, a mais antiga e com 2 SKUs; a 2ª, da Amazon e já chegada) e 2 retiradas: 18 registros com a marca. */
async function criarDados(): Promise<Dados> {
  const marca = codigoUnico('PLAN');
  return comBanco(async (db) => {
    const operador = await usuarioPorEmail(db, USUARIOS_E2E.operador.email);
    const lista: { id: string; codigo: string }[] = [];
    for (let i = 0; i < 16; i++) {
      const itens =
        i === 0
          ? [
              { sku: `${marca}-A`, quantidade: 2 },
              { sku: `${marca}-B`, quantidade: 1 },
            ]
          : [{ sku: `${marca}-${i}`, quantidade: 1 }];
      lista.push(await criarDevolucaoTeste(db, operador, { canal: i === 1 ? 'AMAZON' : 'SHOPEE', itens }));
    }
    await db
      .update(devolucoes)
      .set({ criadaEm: new Date('2020-01-05T15:00:00Z') })
      .where(eq(devolucoes.id, lista[0].id));
    await db.update(devolucoes).set({ status: 'AGUARDANDO_CONFERENCIA' }).where(eq(devolucoes.id, lista[1].id));
    const aberta = await criarRetiradaTeste(db, operador, {
      itens: [{ eanLido: `${marca}-EAN`, descricao: `${marca} Retirada aberta`, quantidade: 7 }],
    });
    const conferida = await criarRetiradaTeste(db, operador, {
      itens: [{ eanLido: `${marca}-EAN2`, descricao: `${marca} Retirada conferida`, quantidade: 3 }],
      concluidaEm: new Date(),
    });
    return { marca, devolucoes: lista, retiradaAberta: aberta.codigo, retiradaConferida: conferida.codigo };
  });
}

async function abrirPlanilha(page: Page, caminho: string) {
  await page.goto(caminho);
  await expect(page.getByRole('heading', { level: 1, name: 'Devoluções', exact: true })).toBeVisible();
}

const linhas = (page: Page) => page.locator('tbody tr');

/**
 * Abre o menu ⋮ só com a hidratação de fato terminada. O `__reactProps` que o `aguardarHidratacao` procura é gravado já na
 * renderização da hidratação, antes do commit: se o React ainda não terminou o trecho (um pedaço do JavaScript chegando,
 * máquina carregada), o clique se perde e o menu não abre (planilha:236 na bateria de 03/12). O `aria-expanded="true"` só
 * aparece depois do commit; até lá, toca de novo.
 */
async function abrirMenuLinha(menu: Locator) {
  await aguardarHidratacao(menu);
  await expect(async () => {
    if ((await menu.getAttribute('aria-expanded')) !== 'true') await menu.click({ timeout: 2_000 });
    await expect(menu).toHaveAttribute('aria-expanded', 'true', { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
}

test.describe('Planilha do Gestor (computador)', () => {
  test.skip(({ isMobile }) => isMobile, 'a planilha é só do computador; o celular tem o teste da última seção');

  test('o Gestor abre /fluxo e vê a planilha, com cartões, colunas e paginação; os cartões filtram e o segundo toque limpa', async ({
    page,
  }) => {
    const d = await criarDados();
    await entrarComo(page, USUARIOS_E2E.gestor);
    await abrirPlanilha(page, '/fluxo');
    await expect(page).toHaveURL(/\/fluxo$/);
    // (extra, 11/12) Sem as abas "Quadro | Planilha": a Planilha é a única visão do computador.
    await expect(page.getByRole('navigation', { name: 'Visão do fluxo' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'O que você quer fazer?' })).toBeVisible();
    // Colunas do pedido, sem Valor.
    const tabela = page.getByRole('table', { name: 'Devoluções e retiradas do Full' });
    await expect(tabela.getByRole('columnheader')).toHaveText([
      'Ref',
      'Data ▼',
      'Tipo',
      'Canal',
      'Nota Fiscal',
      'SKU',
      'Produto',
      'Qtd',
      'Etapa',
      'Status',
      'Ações',
    ]);
    await expect(page.getByRole('columnheader', { name: /Valor/i })).toHaveCount(0);
    await semRolagemLateral(page);

    // Escopo da busca pela marca: 18 registros, 15 por página.
    await abrirPlanilha(page, `/fluxo?q=${d.marca}`);
    await expect(page.getByText('1-15 de 18 registros')).toBeVisible();
    await expect(linhas(page)).toHaveCount(15);
    const cartoes = page.getByRole('list', { name: 'Resumo por situação' });
    await expect(cartoes.getByRole('link', { name: /^Total\s*18$/ })).toHaveAttribute('aria-current', 'true');
    // 16 devoluções: 15 pendentes + 1 aguardando conferência (também Pendentes) = 16; 1 retirada aberta (andamento); 1 conferida (concluídas).
    await expect(cartoes.getByRole('link', { name: /^Pendentes\s*16$/ })).toBeVisible();
    await expect(cartoes.getByRole('link', { name: /^Em andamento\s*1$/ })).toBeVisible();
    await expect(cartoes.getByRole('link', { name: /^Concluídas\s*1$/ })).toBeVisible();
    await expect(cartoes.getByRole('link', { name: /^Canceladas e extraviadas\s*0$/ })).toBeVisible();

    // Paginação no servidor.
    await page.getByRole('navigation', { name: 'Páginas' }).getByRole('link', { name: 'Próxima' }).click();
    await expect(page).toHaveURL(/pagina=2/);
    await expect(page.getByText('16-18 de 18 registros')).toBeVisible();
    await expect(linhas(page)).toHaveCount(3);
    await page.getByRole('group', { name: 'Itens por página' }).getByRole('link', { name: '30' }).click();
    await expect(page.getByText('1-18 de 18 registros')).toBeVisible();
    await expect(linhas(page)).toHaveCount(18);
    await expect(page).toHaveURL(/por_pagina=30/);
    await expect(page).not.toHaveURL(/pagina=2/);

    // Cartão "Em andamento": só a retirada aberta; ativo destacado; novo toque limpa.
    await cartoes.getByRole('link', { name: /^Em andamento/ }).click();
    await expect(page).toHaveURL(/grupo=andamento/);
    await expect(cartoes.getByRole('link', { name: /^Em andamento/ })).toHaveAttribute('aria-current', 'true');
    await expect(linhas(page)).toHaveCount(1);
    await expect(linhas(page).first()).toContainText(d.retiradaAberta);
    await expect(linhas(page).first()).toContainText('Retirada do Full');
    await expect(linhas(page).first()).toContainText('Retirada aberta');
    // Os outros cartões continuam com os números (não zeram).
    await expect(cartoes.getByRole('link', { name: /^Pendentes\s*16$/ })).toBeVisible();
    await cartoes.getByRole('link', { name: /^Em andamento/ }).click();
    await expect(page).not.toHaveURL(/grupo=/);
    await expect(linhas(page)).toHaveCount(18);

    await cartoes.getByRole('link', { name: /^Concluídas/ }).click();
    await expect(linhas(page)).toHaveCount(1);
    await expect(linhas(page).first()).toContainText(d.retiradaConferida);
  });

  test('(extra, 11/12) o cartão "Canceladas e extraviadas" conta e filtra as duas; "Concluídas" fica só com o que terminou', async ({ page }) => {
    const marca = codigoUnico('CANC');
    const d = await comBanco(async (db) => {
      const operador = await usuarioPorEmail(db, USUARIOS_E2E.operador.email);
      const criar = async (status: 'CONCLUIDA' | 'CANCELADA' | 'EXTRAVIADA', n: number) => {
        const dev = await criarDevolucaoTeste(db, operador, { itens: [{ sku: `${marca}-${n}`, quantidade: 1 }] });
        await db.update(devolucoes).set({ status }).where(eq(devolucoes.id, dev.id));
        return dev.codigo;
      };
      return { concluida: await criar('CONCLUIDA', 1), cancelada: await criar('CANCELADA', 2), extraviada: await criar('EXTRAVIADA', 3) };
    });
    await entrarComo(page, USUARIOS_E2E.gestor);
    await abrirPlanilha(page, `/fluxo?q=${marca}`);
    const cartoes = page.getByRole('list', { name: 'Resumo por situação' });
    await expect(cartoes.getByRole('link', { name: /^Total\s*3$/ })).toBeVisible();
    await expect(cartoes.getByRole('link', { name: /^Concluídas\s*1$/ })).toBeVisible();
    const canceladas = cartoes.getByRole('link', { name: /^Canceladas e extraviadas\s*2$/ });
    await expect(canceladas).toHaveAttribute('title', 'Devoluções canceladas ou extraviadas: encerradas sem resolver');
    await semRolagemLateral(page);

    await canceladas.click();
    await expect(page).toHaveURL(/grupo=canceladas/);
    await expect(cartoes.getByRole('link', { name: /^Canceladas e extraviadas/ })).toHaveAttribute('aria-current', 'true');
    await expect(linhas(page)).toHaveCount(2);
    await expect(page.locator('tbody')).toContainText(d.cancelada);
    await expect(page.locator('tbody')).toContainText(d.extraviada);
    await expect(page.locator('tbody')).not.toContainText(d.concluida);

    await cartoes.getByRole('link', { name: /^Concluídas/ }).click();
    await expect(page).toHaveURL(/grupo=concluidas/);
    await expect(linhas(page)).toHaveCount(1);
    await expect(linhas(page).first()).toContainText(d.concluida);
  });

  test('(extra) coluna Produto: nome do cadastro, título do anúncio, traço; nome longo cortado com o texto inteiro no title; a busca acha pelo nome', async ({
    page,
  }) => {
    const marca = codigoUnico('PROD');
    const nomeLongo = `${marca} Fone de ouvido Bluetooth sem fio com cancelamento de ruído ativo e estojo de carregamento rápido`;
    const tituloAnuncio = `${marca} Cabo USB-C reforçado 2 metros`;
    const d = await comBanco(async (db) => {
      const operador = await usuarioPorEmail(db, USUARIOS_E2E.operador.email);
      await criarProdutoTeste(db, { sku: `${marca}-CAD`, descricao: nomeLongo });
      const comCadastro = await criarDevolucaoTeste(db, operador, {
        pedido: `${marca}-P1`,
        itens: [
          { sku: `${marca}-CAD`, quantidade: 1 },
          { sku: `${marca}-EXTRA`, quantidade: 1 },
        ],
      });
      const soAnuncio = await criarDevolucaoTeste(db, operador, { pedido: `${marca}-P2`, itens: [{ sku: `${marca}-ML`, quantidade: 1 }] });
      const semNome = await criarDevolucaoTeste(db, operador, { pedido: `${marca}-P3`, itens: [{ sku: `${marca}-VAZIO`, quantidade: 1 }] });
      await db.insert(vendasMl).values({
        pedidoId: `${marca}-P2`,
        atualizadaEm: new Date(),
        itens: [{ anuncioId: 'MLB1', titulo: tituloAnuncio, sku: `${marca}-ML`, variacaoId: null, quantidade: 1, valorUnitario: 10 }],
      });
      return { comCadastro: comCadastro.codigo, soAnuncio: soAnuncio.codigo, semNome: semNome.codigo };
    });
    await entrarComo(page, USUARIOS_E2E.gestor);
    await abrirPlanilha(page, `/fluxo?q=${marca}`);
    await expect(linhas(page)).toHaveCount(3);
    const celulaProduto = (codigo: string) => linhas(page).filter({ hasText: codigo }).getByRole('cell').nth(5);
    // Cadastro (e "+1" continua só no SKU); nome longo: o texto inteiro no title, cortado por CSS.
    const longa = celulaProduto(d.comCadastro);
    await expect(longa).toHaveText(nomeLongo);
    await expect(longa).toHaveAttribute('title', nomeLongo);
    await expect(linhas(page).filter({ hasText: d.comCadastro })).toContainText(`${marca}-CAD +1`);
    expect(await longa.evaluate((el) => getComputedStyle(el).textOverflow)).toBe('ellipsis');
    expect(await longa.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    // Sem cadastro: o título do anúncio do ML.
    await expect(celulaProduto(d.soAnuncio)).toHaveText(tituloAnuncio);
    // Sem nenhum dos dois: traço.
    await expect(celulaProduto(d.semNome)).toHaveText('—');
    await semRolagemLateral(page);

    // A busca acha pelo nome do cadastro e pelo título do anúncio (sem diferenciar maiúsculas).
    await abrirPlanilha(page, `/fluxo?q=${encodeURIComponent('CANCELAMENTO de ruído')}`);
    await expect(linhas(page)).toHaveCount(1);
    await expect(linhas(page).first()).toContainText(d.comCadastro);
    await abrirPlanilha(page, `/fluxo?q=${encodeURIComponent('usb-c reforçado')}`);
    await expect(linhas(page)).toHaveCount(1);
    await expect(linhas(page).first()).toContainText(d.soAnuncio);
    await expect(page.getByRole('searchbox', { name: 'Buscar na planilha' })).toHaveAttribute('placeholder', /produto/);
    // (extra, 11/12) O cartão com o nome cortado ficou só no celular (o Quadro do computador saiu); ver CartaoDevolucao.test.tsx.
  });

  test('busca por SKU e por ref, mostra o primeiro SKU com +N, a quantidade e o canal', async ({ page }) => {
    const d = await criarDados();
    await entrarComo(page, USUARIOS_E2E.gestor);
    await abrirPlanilha(page, '/fluxo');
    const busca = page.getByRole('searchbox', { name: 'Buscar na planilha' });
    await aguardarHidratacao(busca);
    await busca.fill(`${d.marca}-A`);
    await busca.press('Enter');
    await expect(page).toHaveURL(new RegExp(`q=${d.marca}-A`));
    await expect(linhas(page)).toHaveCount(1);
    const linha = linhas(page).first();
    await expect(linha).toContainText(d.devolucoes[0].codigo);
    await expect(linha).toContainText(`${d.marca}-A +1`);
    await expect(linha).toContainText('Shopee');
    await expect(linha).toContainText('Devolução');
    await expect(linha.getByRole('cell').nth(6)).toHaveText('3');
    await expect(page.getByText('1-1 de 1 registro')).toBeVisible();

    await abrirPlanilha(page, `/fluxo?q=${d.devolucoes[1].codigo.toLowerCase()}`);
    await expect(linhas(page)).toHaveCount(1);
    await expect(linhas(page).first()).toContainText('Amazon');
    await expect(linhas(page).first()).toContainText('Aguardando conferência');
    await expect(linhas(page).first().getByRole('cell').nth(7)).toHaveText('2');
    // Nada achado.
    await abrirPlanilha(page, `/fluxo?q=${d.marca}-NAO-EXISTE`);
    await expect(page.getByText('Nenhum registro com estes filtros.')).toBeVisible();
    await expect(page.getByText('0 registros')).toBeVisible();
  });

  test('período por atalho e pelo calendário; filtros por tipo e canal com o contador; ordenação por data', async ({ page }) => {
    const d = await criarDados();
    await entrarComo(page, USUARIOS_E2E.gestor);
    await abrirPlanilha(page, `/fluxo?q=${d.marca}&por_pagina=50`);
    await expect(linhas(page)).toHaveCount(18);

    // Atalho "30 dias": tudo menos a devolução de 2020.
    const periodo = page.getByRole('button', { name: /^Período/ });
    await aguardarHidratacao(periodo);
    await periodo.click();
    const painel = page.getByRole('dialog', { name: 'Escolher o período' });
    // (E34 D) Letras D S T Q Q S S na tela; o nome acessível de cada coluna segue "dom" ... "sáb".
    await expect(painel.getByRole('columnheader')).toHaveText(['D', 'S', 'T', 'Q', 'Q', 'S', 'S']);
    for (const nome of ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']) {
      await expect(painel.getByRole('columnheader', { name: nome, exact: true })).toHaveCount(1);
    }
    await expect(painel.getByRole('group', { name: 'Atalhos de período' }).getByRole('button')).toHaveText([
      '7 dias',
      '30 dias',
      '90 dias',
      'Este mês',
    ]);
    await painel.getByRole('button', { name: '30 dias' }).click();
    await expect(page).toHaveURL(/de=\d{4}-\d{2}-\d{2}&ate=\d{4}-\d{2}-\d{2}/);
    await expect(linhas(page)).toHaveCount(17);
    await expect(page.getByText('1-17 de 17 registros')).toBeVisible();

    // Calendário: janeiro de 2020, dias 5 a 5 (a devolução antiga).
    await page.getByRole('button', { name: /^Período/ }).click();
    await page.getByRole('button', { name: 'Limpar' }).click();
    await expect(page).not.toHaveURL(/de=/);
    await page.getByRole('button', { name: /^Período/ }).click();
    const calendario = page.getByRole('dialog', { name: 'Escolher o período' });
    // Volta do mês atual até janeiro de 2020 pelo botão "Mês anterior".
    const hoje = new Date();
    const meses = (hoje.getFullYear() - 2020) * 12 + hoje.getMonth();
    for (let i = 0; i < meses; i++) await calendario.getByRole('button', { name: 'Mês anterior' }).click();
    await expect(calendario.getByRole('table', { name: 'Calendário de janeiro de 2020' })).toBeVisible();
    await calendario.getByRole('button', { name: '5 de janeiro de 2020', exact: true }).click();
    await calendario.getByRole('button', { name: '5 de janeiro de 2020', exact: true }).click();
    await calendario.getByRole('button', { name: 'Aplicar' }).click();
    await expect(page).toHaveURL(/de=2020-01-05&ate=2020-01-05/);
    await expect(linhas(page)).toHaveCount(1);
    await expect(linhas(page).first()).toContainText(d.devolucoes[0].codigo);
    await expect(page.getByRole('button', { name: /^Período: 05\/01\/2020 a 05\/01\/2020/ })).toBeVisible();

    // Filtros: Tipo = Retirada do Full.
    await abrirPlanilha(page, `/fluxo?q=${d.marca}&por_pagina=50`);
    const filtros = page.getByRole('button', { name: 'Filtros (0)' });
    await aguardarHidratacao(filtros);
    await filtros.click();
    const painelFiltros = page.getByRole('dialog', { name: 'Filtros da planilha' });
    await painelFiltros.getByLabel('Tipo').selectOption('retirada');
    await painelFiltros.getByRole('button', { name: 'Aplicar filtros' }).click();
    await expect(page).toHaveURL(/tipo=retirada/);
    await expect(page.getByRole('button', { name: 'Filtros (1)' })).toBeVisible();
    await expect(linhas(page)).toHaveCount(2);
    for (const l of await linhas(page).all()) await expect(l).toContainText('Retirada do Full');

    // Tipo = Devolução e Canal = Amazon: só a devolução 2 (os dois filtros contam).
    await abrirPlanilha(page, `/fluxo?q=${d.marca}&tipo=devolucao&canal=AMAZON`);
    await expect(page.getByRole('button', { name: 'Filtros (2)' })).toBeVisible();
    await expect(linhas(page)).toHaveCount(1);
    await expect(linhas(page).first()).toContainText(d.devolucoes[1].codigo);
    await page.getByRole('button', { name: 'Filtros (2)' }).click();
    await page.getByRole('link', { name: 'Limpar filtros' }).click();
    await expect(page.getByRole('button', { name: 'Filtros (0)' })).toBeVisible();

    // Ordenação por Data: a devolução de 2020 é a última na ordem padrão e a primeira na crescente.
    await abrirPlanilha(page, `/fluxo?q=${d.marca}&por_pagina=50`);
    await expect(linhas(page).last()).toContainText(d.devolucoes[0].codigo);
    await expect(page.getByRole('columnheader', { name: /Data/ })).toHaveAttribute('aria-sort', 'descending');
    await page.getByRole('link', { name: /Data, ordenar/ }).click();
    await expect(page).toHaveURL(/ordem=data_asc/);
    await expect(page.getByRole('columnheader', { name: /Data/ })).toHaveAttribute('aria-sort', 'ascending');
    await expect(linhas(page).first()).toContainText(d.devolucoes[0].codigo);
  });

  test('o clique na linha abre o detalhe; o menu ⋮ do Gestor tem Abrir, Corrigir e Apagar; Corrigir já abre o bloco', async ({ page }) => {
    const d = await criarDados();
    await entrarComo(page, USUARIOS_E2E.gestor);
    await abrirPlanilha(page, `/fluxo?q=${d.marca}-A`);
    await aguardarHidratacao(linhas(page).first());
    await linhas(page).first().getByRole('cell').nth(4).click();
    await expect(page).toHaveURL(new RegExp(`/fluxo/devolucoes/${d.devolucoes[0].codigo}$`));
    await expect(page.getByRole('heading', { level: 1, name: d.devolucoes[0].codigo })).toBeVisible();

    await abrirPlanilha(page, `/fluxo?q=${d.marca}-EAN`);
    await expect(linhas(page)).toHaveCount(2);
    await linhas(page).filter({ hasText: d.retiradaAberta }).getByRole('link', { name: d.retiradaAberta }).click();
    await expect(page).toHaveURL(new RegExp(`/fluxo/retiradas-full/${d.retiradaAberta}$`));

    await abrirPlanilha(page, `/fluxo?q=${d.marca}-A`);
    const menu = linhas(page)
      .first()
      .getByRole('button', { name: `Ações de ${d.devolucoes[0].codigo}` });
    await abrirMenuLinha(menu);
    await expect(page.getByRole('menuitem')).toHaveText(['Abrir', 'Corrigir', 'Apagar']);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await menu.click();
    await page.getByRole('menuitem', { name: 'Corrigir' }).click();
    await expect(page).toHaveURL(new RegExp(`/fluxo/devolucoes/${d.devolucoes[0].codigo}#corrigir$`));
    await expect(page.locator('details#corrigir')).toHaveAttribute('open', '');
  });

  test('o Fiscal vê a planilha, mas o menu ⋮ só tem Abrir', async ({ page }) => {
    const d = await criarDados();
    await entrarComo(page, USUARIOS_E2E.fiscal);
    await abrirPlanilha(page, `/fluxo?q=${d.marca}-A`);
    const menu = page.getByRole('button', { name: `Ações de ${d.devolucoes[0].codigo}` });
    await abrirMenuLinha(menu);
    await expect(page.getByRole('menuitem')).toHaveText(['Abrir']);
  });

  test('apagadas não aparecem; o estado vem da URL; parâmetros inválidos e texto malicioso não quebram nem executam', async ({ page }) => {
    const d = await criarDados();
    await comBanco(async (db) => {
      await db.update(devolucoes).set({ apagadaEm: new Date() }).where(eq(devolucoes.id, d.devolucoes[2].id));
      await db.update(retiradasFull).set({ apagadaEm: new Date() }).where(eq(retiradasFull.codigo, d.retiradaConferida));
    });
    await entrarComo(page, USUARIOS_E2E.gestor);
    await abrirPlanilha(page, `/fluxo?q=${d.marca}&por_pagina=50`);
    await expect(linhas(page)).toHaveCount(16);
    await expect(page.getByText(d.devolucoes[2].codigo)).toHaveCount(0);
    await expect(page.getByText(d.retiradaConferida)).toHaveCount(0);

    // Link compartilhável: o estado todo vem da URL.
    await abrirPlanilha(page, `/fluxo?q=${d.marca}&grupo=pendentes&tipo=devolucao&canal=SHOPEE&por_pagina=30&ordem=data_asc`);
    await expect(page.getByRole('searchbox', { name: 'Buscar na planilha' })).toHaveValue(d.marca);
    await expect(page.getByRole('list', { name: 'Resumo por situação' }).getByRole('link', { name: /^Pendentes/ })).toHaveAttribute(
      'aria-current',
      'true',
    );
    await expect(page.getByRole('button', { name: 'Filtros (2)' })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: /Data/ })).toHaveAttribute('aria-sort', 'ascending');
    await expect(page.getByRole('group', { name: 'Itens por página' }).getByRole('link', { name: '30' })).toHaveAttribute(
      'aria-current',
      'true',
    );

    // Valores fora do esperado são descartados.
    await abrirPlanilha(
      page,
      '/fluxo?por_pagina=9999&pagina=-5&de=lixo&ate=2026-02-31&canal=ORKUT&etapa=99&status=constructor&grupo=__proto__&ordem=valor',
    );
    await expect(page.getByRole('table', { name: 'Devoluções e retiradas do Full' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Filtros (0)' })).toBeVisible();
    await expect(page.getByRole('group', { name: 'Itens por página' }).getByRole('link', { name: '15' })).toHaveAttribute(
      'aria-current',
      'true',
    );
    await abrirPlanilha(page, '/fluxo?pagina=999999999');
    await expect(page.getByRole('table', { name: 'Devoluções e retiradas do Full' })).toBeVisible();

    // XSS e SQL: o texto é só texto.
    let dialogo = false;
    page.on('dialog', (x) => {
      dialogo = true;
      void x.dismiss();
    });
    const malicioso = `"><img src=x onerror=alert(1)>'; drop table devolucoes; --`;
    await page.goto(`/fluxo?q=${encodeURIComponent(malicioso)}`);
    await expect(page.getByText('Nenhum registro com estes filtros.')).toBeVisible();
    await expect(page.getByRole('searchbox', { name: 'Buscar na planilha' })).toHaveValue(malicioso);
    await expect(page.locator('img[src="x"]')).toHaveCount(0);
    expect(dialogo).toBe(false);
    // Busca longa é cortada em 100 caracteres.
    await page.goto(`/fluxo?q=${'a'.repeat(300)}`);
    await expect(page.getByRole('searchbox', { name: 'Buscar na planilha' })).toHaveValue('a'.repeat(100));
    // O banco continua inteiro.
    await abrirPlanilha(page, `/fluxo?q=${d.marca}`);
    await expect(linhas(page).first()).toBeVisible();
  });

  test('(extra, 11/12) sem a escolha "Quadro | Planilha": o endereço antigo do Quadro cai na Planilha com os filtros; o menu de ações fica no topo e as faixas de alerta não ocupam o Fluxo (item 3)', async ({ page }) => {
    await entrarComo(page, USUARIOS_E2E.gestor);
    await abrirPlanilha(page, '/fluxo');
    await expect(page.getByRole('navigation', { name: 'Visão do fluxo' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Quadro', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'O que você quer fazer?' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Alertas' })).toHaveCount(0);
    await semRolagemLateral(page);
    await page.goto('/fluxo?visao=quadro');
    await expect(page).toHaveURL(/\/fluxo$/);
    await expect(page.getByRole('table', { name: 'Devoluções e retiradas do Full' })).toBeVisible();
    await expect(page.locator('section[aria-labelledby^="coluna-"]')).toHaveCount(0);
    await page.goto('/fluxo?q=abc&visao=quadro&tipo=retirada');
    await expect(page).toHaveURL(/\/fluxo\?q=abc&tipo=retirada$/);
    await expect(page.getByRole('searchbox', { name: 'Buscar na planilha' })).toHaveValue('abc');
  });
});

test.describe('Planilha: celular e Operador', () => {
  test('no celular o Fluxo continua com as etapas, sem planilha nem abas Quadro | Planilha', async ({ page }, testInfo) => {
    test.skip(!ehCelular(testInfo), 'só no celular');
    await entrarComo(page, USUARIOS_E2E.gestor);
    await page.goto('/fluxo');
    await expect(page.getByRole('heading', { level: 1, name: 'Devoluções', exact: true })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Etapas' })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Devoluções e retiradas do Full' })).toBeHidden();
    await expect(page.getByRole('navigation', { name: 'Visão do fluxo' })).toBeHidden();
    await expect(page.getByRole('list', { name: 'Resumo por situação' })).toBeHidden();
    await semRolagemLateral(page);
    // Com o estado da planilha na URL, o celular segue igual (o `visao` antigo sai do endereço).
    await page.goto('/fluxo?q=abc&tipo=retirada&visao=quadro');
    await expect(page).toHaveURL(/\/fluxo\?q=abc&tipo=retirada$/);
    await expect(page.getByRole('navigation', { name: 'Etapas' })).toBeVisible();
    await expect(page.getByRole('table', { name: 'Devoluções e retiradas do Full' })).toBeHidden();
    await semRolagemLateral(page);
  });

  test('o Operador continua indo para a Bancada, sem ver a planilha', async ({ page }) => {
    await entrarComo(page, USUARIOS_E2E.operador);
    await page.goto('/fluxo');
    await expect(page).toHaveURL(/\/bancada$/);
    await expect(page.getByRole('table', { name: 'Devoluções e retiradas do Full' })).toHaveCount(0);
  });
});
