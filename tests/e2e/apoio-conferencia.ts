import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { asc, eq } from 'drizzle-orm';
import sharp from 'sharp';
import type { Db } from '../../src/db/client';
import { devolucoes, itensDevolucao } from '../../src/db/schema';
import { decidirAnalise } from '../../src/modules/analise/decidir';
import { iniciarConferencia } from '../../src/modules/conferencia/trava';
import { FLUXO_DAS_NOVAS, FLUXO_E34, type Canal, type MotivoItem } from '../../src/modules/devolucoes/dominio';
import { receberPorRastreio } from '../../src/modules/devolucoes/recebimento';
import { FOTOS_DO_PACOTE_V2 } from '../../src/modules/midia/dominio';
import { criarEvidenciaTeste } from '../helpers/fabricas-conferencia';
import { criarDevolucaoTeste, criarProdutoTeste } from '../helpers/fabricas';
import { codigoUnico, comBanco, usuarioPorEmail } from './apoio';
import { USUARIOS_E2E } from './dados';

/** O EAN do produto das devoluções de teste (válido, com dígito verificador). */
export const EAN_TESTE = '7891000000014';

export type ArquivoTeste = { name: string; mimeType: string; buffer: Buffer };

/** "Câmera" de teste: o setInputFiles do Playwright entrega este JPEG ao <input capture>. */
export async function fotoDeTeste(nome = 'foto.jpg'): Promise<ArquivoTeste> {
  const buffer = await sharp({ create: { width: 1200, height: 900, channels: 3, background: { r: 90, g: 140, b: 120 } } })
    .jpeg({ quality: 80 })
    .toBuffer();
  return { name: nome, mimeType: 'image/jpeg', buffer };
}

export function temFfmpegE2e(): boolean {
  try {
    execFileSync(process.env.FFMPEG_PATH || 'ffmpeg', ['-version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** 2 s de vídeo de verdade quando há ffmpeg; senão, bytes quaisquer (o envio funciona; o worker é que vai falhar). */
export function videoDeTeste(): ArquivoTeste {
  const destino = resolve('.dados-e2e/fixtures/prova.mp4');
  if (temFfmpegE2e()) {
    if (!existsSync(destino)) {
      mkdirSync(dirname(destino), { recursive: true });
      execFileSync(process.env.FFMPEG_PATH || 'ffmpeg', [
        '-y', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=640x360:rate=15',
        '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-shortest',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', destino,
      ], { stdio: 'ignore' });
    }
    return { name: 'prova.mp4', mimeType: 'video/mp4', buffer: readFileSync(destino) };
  }
  return { name: 'prova.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(64 * 1024, 7) };
}

/**
 * (extra, E34) Leva a devolução pendente da fábrica (sempre no fluxo 1) ao fluxo da chave FLUXO_DAS_NOVAS do e2e, como uma
 * devolução nova na produção: sem a chave fica no 1; com `npm run test:e2e:v2`, vai ao 2. Para as jornadas que atravessam
 * as fases (fiscal, lotes, dossiê) rodarem nos dois fluxos.
 */
export async function levarAoFluxoDaChave(db: Db, devolucaoId: string): Promise<void> {
  await db.update(devolucoes).set({ fluxoVersao: FLUXO_DAS_NOVAS }).where(eq(devolucoes.id, devolucaoId));
}

/**
 * Devolução que chegou (Aguardando conferência), com `unidades` do mesmo produto; opcionalmente já em conferência.
 * `daChave`: no fluxo da chave FLUXO_DAS_NOVAS (ver `levarAoFluxoDaChave`); sem ele, no fluxo 1 (as anteriores à chave).
 */
export async function prepararConferencia(
  p: { unidades?: number; canal?: Canal; emConferenciaCom?: keyof typeof USUARIOS_E2E; daChave?: boolean } = {},
) {
  return comBanco(async (db) => {
    const operador = await usuarioPorEmail(db, USUARIOS_E2E.operador.email);
    const sku = codigoUnico('SKU');
    await criarProdutoTeste(db, { sku, ean: EAN_TESTE, descricao: 'Fone Bluetooth de teste' });
    const rastreio = codigoUnico('CF');
    const criada = await criarDevolucaoTeste(db, operador, { rastreio, ...(p.canal ? { canal: p.canal } : {}), itens: [{ sku, quantidade: p.unidades ?? 1 }] });
    if (p.daChave) await levarAoFluxoDaChave(db, criada.id);
    await receberPorRastreio(db, rastreio, operador);
    if (p.emConferenciaCom) await iniciarConferencia(db, criada.id, await usuarioPorEmail(db, USUARIOS_E2E[p.emConferenciaCom].email));
    return { id: criada.id, codigo: criada.codigo, rastreio, sku };
  });
}

/** A vaga mostra "Enviada" ou "Pronta" (o envio terminou e o servidor registrou). */
export async function esperarEnviada(page: Page, nome: string) {
  await expect(page.getByRole('group', { name: nome, exact: true })).toContainText(/Enviada|Pronta/, { timeout: 30_000 });
}

/** O que fazer com cada unidade, na ordem (Unidade 1, 2...). */
export type UnidadeE2e = 'BOM' | 'AUSENTE' | { problema: Exclude<MotivoItem, 'AUSENTE'> };

/**
 * Conferência inteira pela tela (contrato §7.3 e §10, E11). As integrações das Fases 3 e 4 usam esta função depois
 * do merge da Fase 2. Antes de chamar, a devolução já chegou (Aguardando conferência ou já em conferência com o
 * Operador) e a `page` está logada como Operador. O EAN não é lido: concluir confirma o produto esperado (decisão 9).
 * O Vídeo de Prova é sempre enviado (padrão SEMPRE). (E29) No fim, o Operador volta à Bancada com o aviso "DEV-…
 * conferida."; depois a função abre o detalhe da devolução, onde quem chamou continua.
 * `aoConferirUnidade` (melhoria 2): roda no passo de cada unidade presente, depois das Fotos 3 e 4.
 * (extra, E34) A devolução do fluxo novo (nascida com `FLUXO_DAS_NOVAS=2` pelo servidor ou pelo worker) segue o caminho
 * novo, com o mesmo destino por unidade: ver `conferirDevolucaoV2`.
 */
export async function conferirDevolucao(
  page: Page,
  codigo: string,
  unidades: UnidadeE2e[],
  opcoes: { aoConferirUnidade?: (page: Page, indice: number) => Promise<void> } = {},
): Promise<void> {
  const fluxo = await comBanco(async (db) => {
    const [d] = await db.select({ id: devolucoes.id, status: devolucoes.status, fluxo: devolucoes.fluxoVersao }).from(devolucoes).where(eq(devolucoes.codigo, codigo));
    if (d.status === 'AGUARDANDO_CONFERENCIA') await iniciarConferencia(db, d.id, await usuarioPorEmail(db, USUARIOS_E2E.operador.email));
    return d.fluxo;
  });
  if (fluxo === FLUXO_E34) {
    if (opcoes.aoConferirUnidade) throw new Error('aoConferirUnidade (fotos da avaria) é do fluxo antigo; no novo, a vaga "Defeito" faz esse papel.');
    return conferirDevolucaoV2(page, codigo, unidades);
  }
  await page.goto(`/fluxo/devolucoes/${codigo}/conferencia`);
  // Espera a hidratação: sem isso o setInputFiles pode disparar antes de o onChange existir.
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Tirar Foto 1', { exact: true }).setInputFiles(await fotoDeTeste('foto-1.jpg'));
  await page.getByLabel('Tirar Foto 2', { exact: true }).setInputFiles(await fotoDeTeste('foto-2.jpg'));
  await esperarEnviada(page, 'Foto 1');
  await esperarEnviada(page, 'Foto 2');
  await page.getByRole('button', { name: 'Continuar' }).click();
  for (const [i, u] of unidades.entries()) {
    await expect(page.getByText(`Passo ${i + 2} de `)).toBeVisible();
    if (u === 'AUSENTE') {
      await page.getByRole('button', { name: 'Não veio no pacote (ausente)' }).click();
    } else {
      await page.getByLabel('Tirar Foto 3', { exact: true }).setInputFiles(await fotoDeTeste(`foto-3-${i + 1}.jpg`));
      await page.getByLabel('Tirar Foto 4', { exact: true }).setInputFiles(await fotoDeTeste(`foto-4-${i + 1}.jpg`));
      await esperarEnviada(page, 'Foto 3');
      await esperarEnviada(page, 'Foto 4');
      await opcoes.aoConferirUnidade?.(page, i);
    }
    await page.getByRole('button', { name: 'Continuar' }).click();
  }
  await page.getByLabel('Escolher arquivo de vídeo').setInputFiles(videoDeTeste());
  await esperarEnviada(page, 'Vídeo de Prova');
  await page.getByRole('button', { name: 'Continuar' }).click();
  for (const [i, u] of unidades.entries()) {
    if (u === 'AUSENTE') continue;
    const grupo = page.getByRole('group', { name: new RegExp(`^Unidade ${i + 1}\\b`) });
    if (u === 'BOM') {
      await grupo.getByLabel('Estoque Bom').check();
    } else {
      await grupo.getByLabel('Estoque Problema').check();
      await page.getByLabel(`Motivo da unidade ${i + 1}`).selectOption(u.problema);
    }
  }
  await expect(page.getByText('Tudo pronto para concluir.')).toBeVisible();
  await page.getByRole('button', { name: 'Concluir conferência' }).click();
  // (revisão da E29) O ?conferida= sai da URL depois de mostrado; o aviso fica na tela.
  await expect(page).toHaveURL(/\/bancada$/);
  await expect(page.getByRole('status').filter({ hasText: `${codigo} conferida.` })).toBeVisible();
  await page.goto(`/fluxo/devolucoes/${codigo}`);
  await expect(page.getByRole('heading', { level: 1, name: codigo })).toBeVisible();
}

// --- (extra, E34) Fluxo novo: 12 fotos, envio para o Gestor e "Guardei". ---

/** Os rótulos das 12 vagas do pacote, na ordem da tela. */
export const ROTULOS_DAS_12_FOTOS = ['Frente', 'Verso', 'Lado E', 'Lado D', 'Topo', 'Base', 'Embalagem', 'Defeito', 'Etiq. 1', 'Etiq. 2', 'Etiq. 3', 'Código'] as const;

/**
 * `conferirDevolucao` no fluxo novo. Pela tela, o Operador tira as 12 fotos, marca as ausentes, envia o Vídeo de Prova e
 * envia ao Gestor; o Gestor decide pelo serviço da análise (`decidirAnalise`, com as mesmas checagens da tela dele, que tem
 * os próprios e2e: `analise` e `jornada-v2`), com o destino pedido para cada unidade; pela tela, o Operador tira a foto do
 * guardado e toca em "Guardei no estoque" (é aqui que a resposta vai ao ML). No fim, abre o detalhe, como a v1.
 * A trava já está com o Operador (`conferirDevolucao` inicia a conferência).
 */
async function conferirDevolucaoV2(page: Page, codigo: string, unidades: UnidadeE2e[]): Promise<void> {
  // 12 fotos, cada uma processada pelo worker antes do envio: mais tempo que os 30 s padrão do teste.
  test.setTimeout(Math.max(test.info().timeout, 240_000));
  await page.goto(`/fluxo/devolucoes/${codigo}/conferencia`);
  await page.waitForLoadState('networkidle'); // hidratação: o onChange das vagas precisa existir
  for (const rotulo of ROTULOS_DAS_12_FOTOS) await tirarFotoV2(page, rotulo);
  for (const [i, u] of unidades.entries()) {
    if (u !== 'AUSENTE') continue;
    const unidade = page.getByRole('region', { name: `Unidade ${i + 1}`, exact: true });
    await unidade.getByRole('button', { name: 'Não veio no pacote (ausente)' }).click();
    await expect(unidade.getByText('Unidade marcada como ausente')).toBeVisible();
  }
  await page.getByLabel('Escolher arquivo de vídeo').setInputFiles(videoDeTeste());
  await esperarEnviada(page, 'Vídeo de Prova');
  const enviar = page.getByRole('button', { name: 'Enviar para o Gestor analisar' });
  // O envio só vai com as 12 fotos processadas pelo worker do e2e (a tela pede os dados de novo).
  await expect(enviar).toBeEnabled({ timeout: 120_000 });
  await enviar.click();
  await expect(page).toHaveURL(/\/bancada/);
  await expect(page.getByRole('status').filter({ hasText: `${codigo} enviada para o Gestor analisar.` })).toBeVisible();

  await comBanco(async (db) => {
    const gestor = await usuarioPorEmail(db, USUARIOS_E2E.gestor.email);
    const [d] = await db.select({ id: devolucoes.id, dadosVersao: devolucoes.dadosVersao }).from(devolucoes).where(eq(devolucoes.codigo, codigo));
    const itens = await db.select({ id: itensDevolucao.id }).from(itensDevolucao).where(eq(itensDevolucao.devolucaoId, d.id)).orderBy(asc(itensDevolucao.unidade));
    const porUnidade = itens.flatMap((item, i) => {
      const u = unidades[i];
      if (u === undefined || u === 'AUSENTE') return [];
      return [u === 'BOM' ? { itemId: item.id, destino: 'BOM' as const, motivo: null } : { itemId: item.id, destino: 'PROBLEMA' as const, motivo: u.problema }];
    });
    await decidirAnalise(db, { devolucaoId: d.id, dadosVersao: d.dadosVersao, geral: null, porUnidade, observacao: null }, gestor);
  });

  await page.goto(`/fluxo/devolucoes/${codigo}/conferencia`);
  await expect(page.getByRole('region', { name: 'O Gestor decidiu' })).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Tirar Foto do guardado', { exact: true }).setInputFiles(await fotoDeTeste('guardado.jpg'));
  await esperarEnviada(page, 'Foto do guardado');
  const guardei = page.getByRole('button', { name: 'Guardei no estoque' });
  await expect(guardei).toBeEnabled();
  await guardei.click();
  await expect(page).toHaveURL(/\/bancada/);
  await expect(page.getByRole('status').filter({ hasText: `${codigo} guardada no estoque.` })).toBeVisible();
  await page.goto(`/fluxo/devolucoes/${codigo}`);
  await expect(page.getByRole('heading', { level: 1, name: codigo })).toBeVisible();
}

/** Chegada antiga (`naFrenteDaFila`): antes de todas as que a bateria registra. */
const CHEGADA_ANTIGA = new Date('2020-01-01T12:00:00Z');

/** Os estados do fluxo novo que os e2e da Frente A preparam direto no banco. */
export type EstadoV2E2e = 'AGUARDANDO_CONFERENCIA' | 'EM_CONFERENCIA' | 'AGUARDANDO_ANALISE' | 'AGUARDANDO_GUARDAR';

/**
 * Devolução do fluxo NOVO (2) já no estado pedido, na empresa padrão dos e2e (a do Operador do e2e). Criada pela fábrica
 * antiga e levada ao fluxo 2 antes dos estados novos (a fábrica `criarDevolucaoV2` grava o fluxo do interruptor
 * FLUXO_DAS_NOVAS, ainda 1 até o integrador virar). Unidades do mesmo produto, com destino quando já decidida.
 * `naFrenteDaFila`: chegada antiga, para aparecer entre as 50 primeiras de "Esperando conferência" (a fila vai pela ordem
 * de chegada e o banco do e2e acumula as pendentes da bateria inteira, nos dois projetos).
 */
export async function prepararDevolucaoV2(
  p: { status: EstadoV2E2e; unidades?: number; destino?: 'BOM' | 'PROBLEMA'; empresaId?: string; fotosProntas?: boolean; naFrenteDaFila?: boolean } = {
    status: 'AGUARDANDO_CONFERENCIA',
  },
) {
  return comBanco(async (db) => {
    const operador = await usuarioPorEmail(db, USUARIOS_E2E.operador.email);
    const gestor = await usuarioPorEmail(db, USUARIOS_E2E.gestor.email);
    const sku = codigoUnico('SKU');
    await criarProdutoTeste(db, { sku, ean: EAN_TESTE, descricao: 'Mouse sem fio de teste' });
    const rastreio = codigoUnico('V2');
    const criada = await criarDevolucaoTeste(db, operador, { rastreio, itens: [{ sku, quantidade: p.unidades ?? 1 }] }, p.empresaId);
    const agora = new Date();
    const ordem: EstadoV2E2e[] = ['AGUARDANDO_CONFERENCIA', 'EM_CONFERENCIA', 'AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR'];
    const chegou = (e: EstadoV2E2e) => ordem.indexOf(p.status) >= ordem.indexOf(e);
    await db.update(devolucoes).set({ fluxoVersao: 2 }).where(eq(devolucoes.id, criada.id));
    await db
      .update(devolucoes)
      .set({
        status: p.status,
        recebidaEm: p.naFrenteDaFila ? CHEGADA_ANTIGA : agora,
        recebidaPor: operador.id,
        ...(chegou('EM_CONFERENCIA') ? { conferenciaIniciadaEm: agora, conferenteId: p.status === 'EM_CONFERENCIA' ? operador.id : null } : {}),
        ...(chegou('AGUARDANDO_ANALISE') ? { enviadaAnaliseEm: agora, enviadaAnalisePor: operador.id, dadosVersao: 1 } : {}),
        ...(chegou('AGUARDANDO_GUARDAR') ? { analisadaEm: agora, analisadaPor: gestor.id, decisaoVersao: 1, analiseObservacao: 'Sem uso' } : {}),
      })
      .where(eq(devolucoes.id, criada.id));
    if (chegou('AGUARDANDO_GUARDAR')) {
      const destino = p.destino ?? 'BOM';
      await db
        .update(itensDevolucao)
        .set({ destino, motivo: destino === 'PROBLEMA' ? 'AVARIADO' : null })
        .where(eq(itensDevolucao.devolucaoId, criada.id));
    }
    if (p.fotosProntas) {
      for (const tipo of FOTOS_DO_PACOTE_V2) await criarEvidenciaTeste(db, { devolucaoId: criada.id, tipo, situacao: 'PRONTA', usuarioId: operador.id });
    }
    return { id: criada.id, codigo: criada.codigo, rastreio, sku };
  });
}

/** O Gestor decide (direto no banco, como a fábrica): AGUARDANDO_ANALISE → AGUARDANDO_GUARDAR, com a decisão por unidade. */
export async function decidirPelaFabrica(devolucaoId: string, destino: 'BOM' | 'PROBLEMA', decisaoVersao = 1) {
  await comBanco(async (db) => {
    const gestor = await usuarioPorEmail(db, USUARIOS_E2E.gestor.email);
    await db
      .update(itensDevolucao)
      .set({ destino, motivo: destino === 'PROBLEMA' ? 'AVARIADO' : null })
      .where(eq(itensDevolucao.devolucaoId, devolucaoId));
    await db
      .update(devolucoes)
      .set({ status: 'AGUARDANDO_GUARDAR', analisadaEm: new Date(), analisadaPor: gestor.id, decisaoVersao })
      .where(eq(devolucoes.id, devolucaoId));
  });
}

/** Tira uma das 12 fotos pela vaga ("Tirar a foto Frente") e espera ela subir. */
export async function tirarFotoV2(page: Page, rotulo: string, opcoes: { esperar?: boolean } = {}) {
  const vaga = page.getByRole('group', { name: `Foto ${rotulo}`, exact: true });
  await vaga.getByLabel(new RegExp(`^(Tirar|Refazer) a foto ${rotulo}$`)).setInputFiles(await fotoDeTeste(`${rotulo}.jpg`));
  if (opcoes.esperar !== false) await expect(vaga).toContainText(/Enviada|Pronta/, { timeout: 30_000 });
}
