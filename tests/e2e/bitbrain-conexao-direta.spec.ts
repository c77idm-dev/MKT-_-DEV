import { expect, test, type Page } from '@playwright/test';
import { eq, isNotNull } from 'drizzle-orm';
import { contasMarketplace } from '../../src/db/schema';
import { aguardarHidratacao, comBanco, entrarComo, recarregar, semRolagemLateral } from './apoio';
import { semContasBitbrain } from './apoio-bitbrain';
import { alvosDeToque44 } from './apoio-ml';
import { USUARIOS_E2E } from './dados';

/** (extra) Conexão direta por conta: só as contas ligadas direto (com `conta`); a conexão do modo api/falso não é tocada. */
async function semContasDiretas() {
  await comBanco(async (db) => {
    await db.delete(contasMarketplace).where(isNotNull(contasMarketplace.conta));
  });
}

/**
 * No ML falso o "Conectar" redireciona para /api/ml/retorno (rota interna), e o roteador do Next fica com essa URL na barra: um
 * toque seguinte enviaria a ação para a rota (405) e recarregar repetiria o retorno, já sem o cookie. Quem entra de novo na tela volta ao normal.
 * Com o ML real o redirecionamento é para outro site (navegação completa) e isso não acontece.
 */
async function abrirTelaDeNovo(page: Page) {
  await page.goto('/configuracoes/mercado-livre');
  await expect(page.getByRole('heading', { level: 1, name: 'Mercado Livre' })).toBeVisible();
}

test.beforeEach(async () => {
  await semContasBitbrain();
  await semContasDiretas();
});
test.afterEach(semContasDiretas);

// O ML falso devolve o vendedor 123456789 na troca de código: é o seller_id da Loja Falsa 1 (a Loja Falsa 2 tem outro).
test('gestor liga a Loja Falsa 1 direto no ML e depois volta ao Bitbrain (segundo toque)', async ({ page }) => {
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto('/configuracoes/mercado-livre');
  const loja1 = page.getByRole('article', { name: 'Loja Falsa 1' });
  await expect(loja1.getByText('Conexão: Bitbrain', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: /App do sistema no Mercado Livre/ })).toBeVisible();
  await semRolagemLateral(page);
  await alvosDeToque44(page.locator('main'));

  const conectar = loja1.getByRole('button', { name: 'Conectar direto no ML' });
  await aguardarHidratacao(conectar);
  await conectar.click();
  await expect(page.getByRole('status').filter({ hasText: 'Conta ligada direto no Mercado Livre.' })).toBeVisible();
  await abrirTelaDeNovo(page);
  await expect(loja1.getByText(/^Conexão: Direta no ML · conectada em .+ por Gestora Teste$/)).toBeVisible();
  await expect(loja1.getByRole('button', { name: 'Conectar direto no ML' })).toHaveCount(0);
  // A outra conta continua pelo Bitbrain.
  await expect(page.getByRole('article', { name: 'Loja Falsa 2' }).getByText('Conexão: Bitbrain', { exact: true })).toBeVisible();
  await semRolagemLateral(page);
  await alvosDeToque44(page.locator('main'));

  const voltar = loja1.getByRole('button', { name: 'Voltar ao Bitbrain' });
  await aguardarHidratacao(voltar);
  await voltar.click();
  await expect(loja1.getByRole('button', { name: 'Toque de novo para voltar ao Bitbrain' })).toBeVisible();
  await loja1.getByRole('button', { name: 'Toque de novo para voltar ao Bitbrain' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'A conta voltou a ser lida pelo Bitbrain.' })).toBeVisible();
  await expect(loja1.getByText('Conexão: Bitbrain', { exact: true })).toBeVisible();
  await expect(loja1.getByRole('button', { name: 'Conectar direto no ML' })).toBeVisible();
  await semRolagemLateral(page);
});

test('conectar numa conta de outro vendedor é recusado com o aviso da conta errada', async ({ page }) => {
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto('/configuracoes/mercado-livre');
  const loja2 = page.getByRole('article', { name: 'Loja Falsa 2' });
  const conectar = loja2.getByRole('button', { name: 'Conectar direto no ML' });
  await aguardarHidratacao(conectar);
  await conectar.click();
  const alerta = page.getByRole('alert').filter({ hasText: 'Você entrou no Mercado Livre com outra conta (vendedor' });
  await expect(alerta).toBeVisible();
  await expect(alerta).toContainText('123456789');
  await expect(alerta).toContainText('Loja Falsa 2');
  await expect(loja2.getByText('Conexão: Bitbrain', { exact: true })).toBeVisible();
  await semRolagemLateral(page);
});

test('conta direta que precisa reconectar mostra o selo, o aviso e "Reconectar", sem rolar para o lado em 360 px', async ({ page }) => {
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto('/configuracoes/mercado-livre');
  const loja1 = page.getByRole('article', { name: 'Loja Falsa 1' });
  const conectar = loja1.getByRole('button', { name: 'Conectar direto no ML' });
  await aguardarHidratacao(conectar);
  await conectar.click();
  await expect(loja1.getByText(/^Conexão: Direta no ML/)).toBeVisible();

  await abrirTelaDeNovo(page);
  await comBanco(async (db) => {
    await db.update(contasMarketplace).set({ situacao: 'RECONECTAR' }).where(eq(contasMarketplace.conta, 'loja-falsa-1'));
  });
  await page.setViewportSize({ width: 360, height: 800 });
  await recarregar(page);
  await expect(loja1.getByText('Precisa reconectar', { exact: true })).toBeVisible();
  await expect(loja1.getByText('O Mercado Livre recusou o acesso. Conecte de novo.')).toBeVisible();
  await expect(loja1.getByRole('button', { name: 'Reconectar' })).toBeVisible();
  await expect(loja1.getByRole('button', { name: 'Voltar ao Bitbrain' })).toBeVisible();
  await semRolagemLateral(page);
  await alvosDeToque44(page.locator('main'));

  const reconectar = loja1.getByRole('button', { name: 'Reconectar' });
  await aguardarHidratacao(reconectar);
  await reconectar.click();
  await expect(page.getByRole('status').filter({ hasText: 'Conta ligada direto no Mercado Livre.' })).toBeVisible();
  await expect(loja1.getByText('Precisa reconectar')).toHaveCount(0);
});
