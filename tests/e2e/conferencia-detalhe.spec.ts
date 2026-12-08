import { expect, test } from '@playwright/test';
import { abrirHistorico, ehCelular, entrarComo, recarregar, semRolagemLateral } from './apoio';
import { esperarEnviada, fotoDeTeste, prepararConferencia } from './apoio-conferencia';
import { USUARIOS_E2E } from './dados';

test('do detalhe da devolução: "Iniciar conferência" abre a bancada', async ({ page }) => {
  const d = await prepararConferencia();
  await entrarComo(page, USUARIOS_E2E.operador);
  await page.goto(`/fluxo/devolucoes/${d.codigo}`);
  const secao = page.getByRole('region', { name: 'Conferência' });
  await expect(secao).toContainText('Aguardando conferência.');
  await semRolagemLateral(page);
  await secao.getByRole('button', { name: 'Iniciar conferência' }).click();
  await expect(page).toHaveURL(new RegExp(`/fluxo/devolucoes/${d.codigo}/conferencia$`));
  await expect(page.getByRole('heading', { level: 1, name: 'Conferência' })).toBeVisible();
});

// (E36, decisão do usuário 03/12) A tela do Gestor é só gestão: no detalhe ele vê a situação, sem "Iniciar conferência".
test('o Gestor vê "Aguardando conferência." no detalhe, sem o "Iniciar conferência" (E36)', async ({ page }) => {
  const d = await prepararConferencia();
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto(`/fluxo/devolucoes/${d.codigo}`);
  const secao = page.getByRole('region', { name: 'Conferência' });
  await expect(secao).toContainText('Aguardando conferência.');
  await expect(secao.getByRole('button', { name: 'Iniciar conferência' })).toHaveCount(0);
});

// (E36) O Gestor que ficou com a trava (pelo link direto) não vê "Continuar conferência"; vê "Liberar trava", que devolve a
// conferência ao Operador.
test('o Gestor com a trava não vê "Continuar conferência" e a libera para o Operador (E36)', async ({ page }, testInfo) => {
  test.skip(ehCelular(testInfo), 'ação do Gestor: basta o computador');
  const d = await prepararConferencia({ emConferenciaCom: 'gestor' });
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto(`/fluxo/devolucoes/${d.codigo}`);
  const secao = page.getByRole('region', { name: 'Conferência' });
  await expect(secao).toContainText(`Em conferência por ${USUARIOS_E2E.gestor.nome}`);
  await expect(secao.getByRole('link', { name: 'Continuar conferência' })).toHaveCount(0);
  await secao.getByRole('button', { name: 'Liberar trava' }).click();
  await secao.getByRole('button', { name: 'Confirmar liberação' }).click();
  await expect(secao).toContainText('Aguardando conferência.');
});

// (E36, decisão do usuário 03/12) As etapas são de quem acompanha e não mostram mais "Recebimento" nem "Conferir pacote" (a
// tela do Gestor é só gestão). "Só esconder": pelo link direto o "Conferir pacote" ainda abre.
test('"Conferir pacote" fora da etapa 2 (E36): pelo link, lê (ou digita) o rastreio e abre a bancada', async ({ page }) => {
  const d = await prepararConferencia();
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto('/fluxo/etapa/2');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(page.locator('main a[href="/fluxo/conferencia"], main a[href="/bancada"]')).toHaveCount(0);
  await page.goto('/fluxo/conferencia');
  await expect(page.getByRole('heading', { level: 1, name: 'Conferir pacote' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ler com a câmera' })).toBeVisible();
  await semRolagemLateral(page);
  await page.getByLabel('Código de Rastreamento, código DEV ou número do pedido do ML (extra)').fill(d.rastreio.toLowerCase());
  await page.getByRole('button', { name: 'Abrir conferência' }).click();
  await expect(page).toHaveURL(new RegExp(`/fluxo/devolucoes/${d.codigo}/conferencia$`));
});

test('o Gestor vê quem está conferindo e libera a trava', async ({ page }, testInfo) => {
  test.skip(ehCelular(testInfo), 'ação do Gestor: basta o computador');
  const d = await prepararConferencia({ emConferenciaCom: 'operador' });
  await entrarComo(page, USUARIOS_E2E.gestor);
  await page.goto(`/fluxo/devolucoes/${d.codigo}`);
  const secao = page.getByRole('region', { name: 'Conferência' });
  await expect(secao).toContainText(`Em conferência por ${USUARIOS_E2E.operador.nome}`);
  await secao.getByRole('button', { name: 'Liberar trava' }).click();
  await secao.getByRole('button', { name: 'Confirmar liberação' }).click();
  await expect(secao).toContainText('Aguardando conferência.');
  // (extra, 08/12) O histórico começa recolhido: abre antes de olhar dentro.
  await abrirHistorico(page.getByTestId('secao-historico'));
  await expect(page.getByText('Trava da conferência liberada pelo Gestor')).toBeVisible();
});

test('o worker processa a foto: o detalhe mostra a Foto 1 pronta, aberta por link temporário', async ({ page }, testInfo) => {
  test.skip(ehCelular(testInfo), 'o processamento é o mesmo nos dois projetos; basta o computador');
  // A espera abaixo vai até 60 s (o worker pode estar ocupado com outra tarefa na bateria): o teste precisa caber nela.
  test.setTimeout(90_000);
  const d = await prepararConferencia({ emConferenciaCom: 'operador' });
  await entrarComo(page, USUARIOS_E2E.operador);
  await page.goto(`/fluxo/devolucoes/${d.codigo}/conferencia`);
  await page.waitForLoadState('networkidle'); // hidratação: o onChange precisa existir
  await page.getByLabel('Tirar Foto 1', { exact: true }).setInputFiles(await fotoDeTeste());
  await esperarEnviada(page, 'Foto 1');
  await page.goto(`/fluxo/devolucoes/${d.codigo}`);
  const foto = page.getByRole('img', { name: `Foto 1 da ${d.codigo}` });
  await expect
    .poll(
      async () => {
        await recarregar(page);
        return foto.count();
      },
      { timeout: 60_000, intervals: [1000, 2000, 3000] },
    )
    .toBe(1);
  const src = await foto.getAttribute('src');
  expect(src).toMatch(/^\/api\/arquivos\?/);
  const resposta = await page.request.get(src!);
  expect(resposta.status()).toBe(200);
  expect(resposta.headers()['content-type']).toBe('image/jpeg');
});
