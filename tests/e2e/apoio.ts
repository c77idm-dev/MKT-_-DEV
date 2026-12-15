import { expect, type Locator, type Page, type TestInfo } from '@playwright/test';
import { eq } from 'drizzle-orm';
import type { Db } from '../../src/db/client';
import { usuarios } from '../../src/db/schema';
import { criarDbTeste } from '../helpers/db';
import type { Perfil } from '../../src/modules/auth/perfis';
import { paginaInicial } from '../../src/modules/auth/permissoes';
import type { UsuarioSessao } from '../../src/modules/auth/usuarios';
import { FLUXO_E34, lerFluxoDasNovas } from '../../src/modules/devolucoes/dominio';

/** Espera a hidratação (o login é client component) e repete se o dev server recarregar a página. */
export async function entrar(page: Page, usuario: { email: string; senha: string }) {
  await page.goto('/login', { waitUntil: 'networkidle' });
  const botao = page.getByRole('button', { name: 'Entrar' });
  await expect(botao).toBeVisible();
  await expect(botao).toBeEnabled();
  await page.getByLabel('E-mail').fill(usuario.email);
  await page.getByLabel('Senha').fill(usuario.senha);
  await botao.click();
}

/**
 * (extra, E34) A bateria roda com a chave do fluxo novo ligada (`npm run test:e2e:v2`, que passa `FLUXO_DAS_NOVAS=2` ao
 * servidor, ao worker e às fábricas): as devoluções criadas pelo servidor ou pelo worker (Nova devolução, Bancada, ML,
 * planilha) nascem no fluxo 2. A fábrica `criarDevolucaoTeste` continua no fluxo 1 (como as anteriores à chave).
 */
export function fluxoV2(): boolean {
  return lerFluxoDasNovas(process.env.FLUXO_DAS_NOVAS) === FLUXO_E34;
}

export function ehCelular(testInfo: TestInfo): boolean {
  return testInfo.project.name === 'celular';
}

/**
 * Mobile-first: a página nunca pode rolar para o lado. Compara com a largura do viewport configurada, e não com
 * `window.innerWidth`: no celular (`isMobile`) o Chromium aumenta o viewport de layout até o `scrollWidth`,
 * e a comparação com `innerWidth` nunca falharia.
 */
export async function semRolagemLateral(page: Page) {
  const conteudo = await page.evaluate(() => document.documentElement.scrollWidth);
  const tela = page.viewportSize()!.width;
  expect(conteudo, 'a página não pode rolar para o lado').toBeLessThanOrEqual(tela);
}

/**
 * A rota responde como "não encontrada" (a tela 404 do sistema, com noindex). Não confere o código HTTP: com o
 * `loading.tsx` da área logada a resposta já começou em streaming e o Next mantém 200 (ver docs, loading.md › Status codes).
 */
export async function paginaNaoEncontrada(page: Page, rota: string) {
  await page.goto(rota);
  await expect(page.getByRole('heading', { level: 1, name: 'Página não encontrada' })).toBeVisible();
  await expect(page.locator('meta[name="robots"]').first()).toHaveAttribute('content', /noindex/);
}

/**
 * Recarrega e espera a tela de verdade. O `page.reload()` volta no evento `load`, quando a área logada ainda pode estar no
 * esqueleto do `loading.tsx` ("Carregando…"): o conteúdo chega logo depois, em streaming. Contar elementos logo após um
 * reload simples dá 0 mesmo com o dado já pronto, em todas as voltas de um `expect.poll` (conferencia-detalhe "o worker
 * processa a foto", que falhava sozinho).
 */
export async function recarregar(page: Page) {
  await page.reload();
  await expect(page.getByText('Carregando…', { exact: true })).toHaveCount(0);
}

/**
 * (extra, 08/12) O histórico (linha do tempo) começa recolhido: abre o `<details>` da região tocando no resumo e devolve a
 * região. Repete até abrir (o toque antes da hidratação, ou uma região que remontou, volta fechada).
 */
export async function abrirHistorico(regiao: Locator): Promise<Locator> {
  const detalhes = regiao.locator('details').first();
  await expect(async () => {
    if ((await detalhes.getAttribute('open')) === null) await detalhes.locator('summary').first().click();
    await expect(detalhes).toHaveAttribute('open', '', { timeout: 1_000 });
  }).toPass();
  return regiao;
}

/** O elemento está no centro da tela visível e é o mais alto ali: a barra de abas fixa não o cobre. */
export async function naFrente(elemento: Locator) {
  await expect(elemento).toBeInViewport();
  const livre = await elemento.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const topo = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return topo !== null && el.contains(topo);
  });
  expect(livre, 'nenhum outro elemento (barra de abas, rodapé) cobre o centro do elemento').toBe(true);
}

/** Espera a hidratação do React: ele marca os elementos do DOM com `__reactProps$…` quando assume a página. */
export async function aguardarHidratacao(elemento: Locator) {
  await expect
    .poll(() => elemento.evaluate((el) => Object.keys(el).some((k) => k.startsWith('__reactProps'))))
    .toBe(true);
  // Deixa os efeitos da hidratação (como o foco automático) rodarem antes de afirmar que NÃO houve foco.
  await elemento.page().evaluate(() => new Promise<void>((ok) => setTimeout(ok, 100)));
}

/**
 * Entra e espera o login terminar (redirecionamento para a página inicial do perfil: a Bancada do Operador, E29, ou o
 * Fluxo), para o teste poder navegar em seguida.
 */
export async function entrarComo(page: Page, usuario: { email: string; senha: string; perfil?: Perfil }) {
  await entrar(page, usuario);
  await expect(page).toHaveURL(usuario.perfil ? new RegExp(`${paginaInicial(usuario.perfil)}$`) : /\/(fluxo|bancada)$/);
}

/**
 * (E29) Abre o Receber pacote na Bancada: toca em "Chegou um pacote" e espera o campo. No celular o toque abre a câmera;
 * sem câmera (o padrão do e2e) ela fecha logo, com o aviso, e o campo fica. Com `camera`, deixa a câmera aberta e lendo
 * (no computador, pelo "Ler com a câmera"); sem, fecha a câmera que tenha aberto.
 */
export async function abrirReceberPacote(page: Page, opcoes: { camera?: boolean } = {}) {
  if (!/\/bancada$/.test(page.url())) await page.goto('/bancada');
  const chegou = page.getByRole('button', { name: 'Chegou um pacote' });
  await aguardarHidratacao(chegou);
  await chegou.click();
  await expect(page.getByLabel('Código de Rastreamento')).toBeVisible();
  const ler = page.getByRole('button', { name: 'Ler com a câmera' });
  const fechar = page.getByRole('button', { name: 'Fechar câmera' });
  await expect(ler.or(fechar)).toBeVisible();
  if (opcoes.camera) {
    if (await ler.isVisible()) await ler.click();
    await expect(fechar).toBeVisible();
    await expect(page.getByText('Abrindo a câmera…')).toHaveCount(0);
    return;
  }
  await expect(async () => {
    if (await fechar.isVisible()) await fechar.click();
    await expect(ler).toBeVisible({ timeout: 1_000 });
  }).toPass();
}

/** Abre uma conexão com o banco de testes (o mesmo do servidor do e2e) só para preparar dados com as fábricas. */
export async function comBanco<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  const { db, sql } = criarDbTeste();
  try {
    return await fn(db);
  } finally {
    await sql.end();
  }
}

export async function usuarioPorEmail(db: Db, email: string): Promise<UsuarioSessao> {
  const [u] = await db
    .select({ id: usuarios.id, nome: usuarios.nome, email: usuarios.email, perfil: usuarios.perfil })
    .from(usuarios)
    .where(eq(usuarios.email, email));
  if (!u) throw new Error(`O usuário ${email} não existe no banco de testes`);
  return u;
}

/** Código único por execução (o banco do e2e é o mesmo para o computador e o celular). */
export function codigoUnico(prefixo: string): string {
  const sorte = Math.floor(Math.random() * 1296)
    .toString(36)
    .toUpperCase()
    .padStart(2, '0');
  return `${prefixo}${Date.now().toString(36).toUpperCase()}${sorte}`;
}

/** No celular a Busca Avançada fica atrás do botão "Filtros"; no computador ela já está aberta. */
export async function abrirBusca(page: Page) {
  const botao = page.getByRole('button', { name: /^Filtros/ });
  const painel = page.locator('#painel-busca');
  // Espera (web-first) o botão do celular ou o painel já aberto do computador, em vez de checar uma vez só.
  await expect(botao.or(painel).first()).toBeVisible();
  if (await botao.isVisible()) {
    if ((await botao.getAttribute('aria-expanded')) !== 'true') await botao.click();
    await expect(botao).toHaveAttribute('aria-expanded', 'true');
  }
  await expect(painel).toBeVisible();
}

/** Abre o menu "O que você quer fazer?" do topo do Fluxo (opção C) depois da hidratação e devolve o painel. */
export async function abrirMenuAcoes(page: Page): Promise<Locator> {
  const gatilho = page.getByRole('button', { name: 'O que você quer fazer?' });
  await aguardarHidratacao(gatilho);
  await gatilho.click();
  const menu = page.getByRole('dialog', { name: 'O que você quer fazer?' });
  await expect(menu).toBeVisible();
  return menu;
}

/**
 * (extra, 11/12) Depois de "É retirada do Full" (Bancada) ou "Continuar" (atalho Retirada do Full), "De qual empresa é esta
 * sacola?": o Operador dos e2e só abre retiradas na empresa dos e2e, que já vem escolhida; o botão vale 0,7 s depois de aparecer.
 */
export async function abrirRetiradaNaEmpresa(page: Page, nome = 'Empresa Teste') {
  const botao = page.getByRole('button', { name: `Abrir retirada na ${nome}` });
  await expect(botao).toBeVisible();
  await page.waitForTimeout(800); // trava do toque duplo (0,7 s)
  await botao.click();
}
