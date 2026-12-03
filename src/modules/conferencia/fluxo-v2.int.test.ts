import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, asc, eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { configuracoes, devolucoes, eventosHistorico, evidencias, itensDevolucao } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { definirFilaParaTestes, FilaMemoria } from '@/modules/fila/fila';
import { ErroEnvio, registrarRecebida, type MetadadosEnvio } from '@/modules/midia/recepcao';
import { registrarEnvio } from '@/modules/midia/registro-envio';
import { FOTOS_DO_PACOTE_V2, type SituacaoProcessamento, type TipoEvidencia } from '@/modules/midia/dominio';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarDevolucaoV2, criarEmpresaTeste, criarUsuarioDaEmpresa, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { criarEvidenciaTeste } from '../../../tests/helpers/fabricas-conferencia';
import { concluirConferencia } from './concluir';
import { aoMudarPacote } from './dados-versao';
import { editarUnidadeDepoisDoEnvio, salvarItemV2, type EntradaItemV2 } from './edicao';
import { enviarParaAnalise } from './enviar-analise';
import { ErroConclusao } from './erros';
import { autorizarEnvioFluxo } from './fluxo-fotos';
import { guardarNoEstoque, MENSAGEM_AGUARDE_GESTOR, MENSAGEM_DECISAO_MUDOU, MENSAGEM_FALTA_FOTO_GUARDADO } from './guardar';
import { iniciarConferencia } from './trava';

// A fábrica `criarDevolucaoV2` cria pela `criarDevolucao`, que grava o fluxo do interruptor FLUXO_DAS_NOVAS (ainda 1 até o
// integrador virar): aqui as novas nascem no fluxo 2, como depois da virada.
vi.mock('@/modules/devolucoes/dominio', async (original) => ({ ...(await original<typeof import('@/modules/devolucoes/dominio')>()), FLUXO_DAS_NOVAS: 2 }));

const { db, sql } = criarDbTeste();
let fila: FilaMemoria;
let empresa: string;
let outra: string;
let operador: UsuarioSessao;
let colega: UsuarioSessao;
let deFora: UsuarioSessao;
let gestor: UsuarioSessao;

beforeEach(async () => {
  await limparTabelas(sql);
  fila = new FilaMemoria();
  definirFilaParaTestes(fila);
  empresa = await criarEmpresaTeste(db, { nome: 'Empresa X' });
  outra = await criarEmpresaTeste(db, { nome: 'Empresa Y' });
  operador = await criarUsuarioDaEmpresa(db, 'OPERADOR', empresa);
  colega = await criarUsuarioDaEmpresa(db, 'OPERADOR', empresa);
  deFora = await criarUsuarioDaEmpresa(db, 'OPERADOR', outra);
  gestor = await criarUsuarioTeste(db, 'GESTOR');
});
afterAll(async () => {
  await sql.end();
});

const VAZIA: EntradaItemV2 = { serial: '', loteFabricacao: '', validade: '', observacao: '', ausente: false };

function meta(devolucaoId: string, tipo: TipoEvidencia, extra: Partial<MetadadosEnvio> = {}): MetadadosEnvio {
  return { idCliente: randomUUID(), devolucaoId, retiradaId: null, itemId: null, tipo, tipoConteudo: 'image/jpeg', nome: 'foto.jpg', ...extra };
}
async function fotos(devolucaoId: string, tipos: readonly TipoEvidencia[], situacao: SituacaoProcessamento = 'PRONTA') {
  for (const tipo of tipos) await criarEvidenciaTeste(db, { devolucaoId, tipo, situacao });
}
async function linha(id: string) {
  const [d] = await db.select().from(devolucoes).where(eq(devolucoes.id, id));
  return d;
}
async function acoes(id: string) {
  return (await db.select({ acao: eventosHistorico.acao }).from(eventosHistorico).where(eq(eventosHistorico.entidadeId, id)).orderBy(asc(eventosHistorico.id))).map(
    (e) => e.acao,
  );
}
async function emConferencia(opcoes: { unidades?: number } = {}) {
  return criarDevolucaoV2(db, {
    status: 'EM_CONFERENCIA',
    empresaId: empresa,
    criador: gestor,
    operador,
    dados: { itens: [{ sku: 'SKU-V2', quantidade: opcoes.unidades ?? 1 }] },
  });
}
async function falha(p: Promise<unknown>): Promise<Error> {
  const e = await p.then(
    () => null,
    (erro: unknown) => erro,
  );
  if (!(e instanceof Error)) throw new Error('era para falhar');
  return e;
}

describe('autorizarEnvioFluxo (contrato §8.2 e R5)', () => {
  it('na conferência, só quem tem a trava; tipos v2 e o pacote (sem unidade)', async () => {
    const d = await emConferencia();
    await expect(autorizarEnvioFluxo(db, meta(d.id, 'PROD_FRENTE'), 1000, operador)).resolves.toBeUndefined();
    expect(await falha(autorizarEnvioFluxo(db, meta(d.id, 'PROD_FRENTE'), 1000, colega))).toMatchObject({ status: 409 });
    expect(await falha(autorizarEnvioFluxo(db, meta(d.id, 'PROD_FRENTE', { itemId: d.itemIds[0] }), 1000, operador))).toMatchObject({ status: 400 });
    expect(await falha(autorizarEnvioFluxo(db, meta(d.id, 'PROD_FRENTE', { tipoConteudo: 'image/svg+xml' }), 1000, operador))).toMatchObject({ status: 415 });
    expect(await falha(autorizarEnvioFluxo(db, meta(d.id, 'PROD_FRENTE'), undefined, operador))).toMatchObject({ status: 400 });
    expect(await falha(autorizarEnvioFluxo(db, meta(d.id, 'PROD_FRENTE'), 16 * 1024 * 1024, operador))).toMatchObject({ status: 413 });
    expect(await falha(autorizarEnvioFluxo(db, meta(d.id, 'GUARDADO'), 1000, operador))).toMatchObject({ status: 409 });
  });

  it('Operador de outra empresa: "não encontrada" (404), sem vazar', async () => {
    const d = await criarDevolucaoV2(db, { status: 'AGUARDANDO_ANALISE', empresaId: empresa, criador: gestor, operador });
    const erro = await falha(autorizarEnvioFluxo(db, meta(d.id, 'PROD_FRENTE'), 1000, deFora));
    expect(erro).toBeInstanceOf(ErroEnvio);
    expect(erro).toMatchObject({ status: 404, message: 'Devolução não encontrada.' });
  });

  it('depois do envio, qualquer Operador da empresa refaz; o GUARDADO só para guardar', async () => {
    const analise = await criarDevolucaoV2(db, { status: 'AGUARDANDO_ANALISE', empresaId: empresa, criador: gestor, operador });
    await expect(autorizarEnvioFluxo(db, meta(analise.id, 'ETIQ_1'), 1000, colega)).resolves.toBeUndefined();
    expect(await falha(autorizarEnvioFluxo(db, meta(analise.id, 'GUARDADO'), 1000, colega))).toMatchObject({ status: 409 });
    const guardar = await criarDevolucaoV2(db, { status: 'AGUARDANDO_GUARDAR', empresaId: empresa, criador: gestor, operador, gestor });
    await expect(autorizarEnvioFluxo(db, meta(guardar.id, 'GUARDADO'), 1000, colega)).resolves.toBeUndefined();
    const guardada = await criarDevolucaoV2(db, { status: 'AGUARDANDO_NF', empresaId: empresa, criador: gestor, operador, gestor });
    expect(await falha(autorizarEnvioFluxo(db, meta(guardada.id, 'PROD_FRENTE'), 1000, operador))).toMatchObject({ status: 409 });
  });

  it('o fluxo antigo não aceita as fotos novas (lista fechada por versão)', async () => {
    const d = await emConferencia();
    await db.update(devolucoes).set({ fluxoVersao: 1 }).where(eq(devolucoes.id, d.id));
    expect(await falha(autorizarEnvioFluxo(db, meta(d.id, 'PROD_FRENTE'), 1000, operador))).toMatchObject({ status: 409 });
  });
});

describe('aoMudarPacote: a versão dos dados e o aviso ao Gestor', () => {
  it('na conferência só sobe a versão; aguardando o Gestor, grava o evento; depois da decisão, marca a edição', async () => {
    const d = await emConferencia();
    await db.transaction((tx) => aoMudarPacote(tx, d.id, operador, { campo: 'foto:PROD_FRENTE' }));
    expect((await linha(d.id)).dadosVersao).toBe(1);
    expect(await acoes(d.id)).not.toContain('pacote_editado_pelo_operador');

    const analise = await criarDevolucaoV2(db, { status: 'AGUARDANDO_ANALISE', empresaId: empresa, criador: gestor, operador });
    await db.transaction((tx) => aoMudarPacote(tx, analise.id, colega, { campo: 'foto:ETIQ_1' }));
    const a = await linha(analise.id);
    expect(a.dadosVersao).toBe(2);
    expect(a.editadaAposDecisaoEm).toBeNull();
    const [ev] = await db.select().from(eventosHistorico).where(and(eq(eventosHistorico.entidadeId, analise.id), eq(eventosHistorico.acao, 'pacote_editado_pelo_operador')));
    expect(ev.dados).toEqual({ campos: ['foto:ETIQ_1'], aposDecisao: false, dadosVersao: 2 });
    expect(ev.usuarioId).toBe(colega.id);

    const guardar = await criarDevolucaoV2(db, { status: 'AGUARDANDO_GUARDAR', empresaId: empresa, criador: gestor, operador, gestor });
    await db.transaction((tx) => aoMudarPacote(tx, guardar.id, operador, { campo: 'foto:CODIGO_BARRAS' }));
    expect((await linha(guardar.id)).editadaAposDecisaoEm).not.toBeNull();
  });

  it('a foto do guardado e o fluxo antigo não contam como edição', async () => {
    const guardar = await criarDevolucaoV2(db, { status: 'AGUARDANDO_GUARDAR', empresaId: empresa, criador: gestor, operador, gestor });
    await db.transaction((tx) => aoMudarPacote(tx, guardar.id, operador, { campo: 'foto:GUARDADO' }));
    expect((await linha(guardar.id)).editadaAposDecisaoEm).toBeNull();
    const d = await emConferencia();
    await db.update(devolucoes).set({ fluxoVersao: 1 }).where(eq(devolucoes.id, d.id));
    await db.transaction((tx) => aoMudarPacote(tx, d.id, operador, { campo: 'foto:FOTO_1_ETIQUETA' }));
    expect((await linha(d.id)).dadosVersao).toBe(0);
  });

  it('o registro da foto (callback do tus) chama o hook: refazer depois da decisão bloqueia o "Guardei"', async () => {
    const guardar = await criarDevolucaoV2(db, { status: 'AGUARDANDO_GUARDAR', empresaId: empresa, criador: gestor, operador, gestor });
    const m = meta(guardar.id, 'PROD_FRENTE');
    await registrarRecebida(db, { meta: m, caminhoTemporario: '/tmp/x', tamanho: 1000, sha256: 'b'.repeat(64), usuario: colega });
    // Repetido (o mesmo idCliente): idempotente, não sobe de novo.
    await registrarRecebida(db, { meta: m, caminhoTemporario: '/tmp/x', tamanho: 1000, sha256: 'b'.repeat(64), usuario: colega });
    const g = await linha(guardar.id);
    expect(g.dadosVersao).toBe(2);
    expect(g.editadaAposDecisaoEm).not.toBeNull();
  });
});

describe('enviarParaAnalise (contrato §8.2, R4, R9)', () => {
  it('com 11 de 12 recusa e diz o que falta; com as 12 prontas e o vídeo, vai para o Gestor e solta a trava', async () => {
    const d = await emConferencia();
    await fotos(d.id, FOTOS_DO_PACOTE_V2.filter((t) => t !== 'ETIQ_3'));
    await fotos(d.id, ['VIDEO_PROVA']);
    const erro = await falha(enviarParaAnalise(db, d.id, operador));
    expect(erro).toBeInstanceOf(ErroConclusao);
    expect((erro as ErroConclusao).pendencias).toEqual(['Foto da etiqueta: Etiq. 3']);
    expect((await linha(d.id)).status).toBe('EM_CONFERENCIA');

    await fotos(d.id, ['ETIQ_3']);
    const agora = new Date('2026-12-03T13:00:00Z');
    expect(await enviarParaAnalise(db, d.id, operador, agora)).toEqual({ dadosVersao: 1 });
    const depois = await linha(d.id);
    expect(depois).toMatchObject({ status: 'AGUARDANDO_ANALISE', conferenteId: null, enviadaAnalisePor: operador.id, dadosVersao: 1 });
    expect(depois.enviadaAnaliseEm).toEqual(agora);
    const [ev] = await db.select().from(eventosHistorico).where(and(eq(eventosHistorico.entidadeId, d.id), eq(eventosHistorico.acao, 'enviada_para_analise')));
    expect(ev).toMatchObject({ de: 'EM_CONFERENCIA', para: 'AGUARDANDO_ANALISE', dados: { fotos: 12, unidades: 1, ausentes: 0, dadosVersao: 1 } });
  });

  it('é idempotente: o segundo toque devolve sucesso sem mudar nada', async () => {
    const d = await emConferencia();
    await fotos(d.id, [...FOTOS_DO_PACOTE_V2, 'VIDEO_PROVA']);
    await enviarParaAnalise(db, d.id, operador);
    expect(await enviarParaAnalise(db, d.id, operador)).toEqual({ dadosVersao: 1 });
    expect((await acoes(d.id)).filter((a) => a === 'enviada_para_analise')).toHaveLength(1);
  });

  it('espera as fotos processarem; a que falhou não conta', async () => {
    const d = await emConferencia();
    await fotos(d.id, [...FOTOS_DO_PACOTE_V2.filter((t) => t !== 'PROD_TOPO'), 'VIDEO_PROVA']);
    await fotos(d.id, ['PROD_TOPO'], 'PROCESSANDO');
    expect((await falha(enviarParaAnalise(db, d.id, operador))).message).toBe('Aguarde: 1 foto ainda está sendo processada. Tente de novo em instantes.');
    await db.update(evidencias).set({ situacaoProcessamento: 'FALHOU' }).where(and(eq(evidencias.devolucaoId, d.id), eq(evidencias.tipo, 'PROD_TOPO')));
    expect((await falha(enviarParaAnalise(db, d.id, operador)) as ErroConclusao).pendencias).toEqual(['Foto do produto: Topo']);
  });

  it('"Sem defeito" dispensa a foto Defeito e fica no evento', async () => {
    const d = await emConferencia();
    await fotos(d.id, [...FOTOS_DO_PACOTE_V2.filter((t) => t !== 'PROD_DEFEITO'), 'VIDEO_PROVA']);
    expect((await falha(enviarParaAnalise(db, d.id, operador)) as ErroConclusao).pendencias).toEqual(['Foto do produto: Defeito (ou marque "Sem defeito")']);
    await enviarParaAnalise(db, d.id, operador, new Date(), { semDefeito: true });
    const [ev] = await db.select().from(eventosHistorico).where(and(eq(eventosHistorico.entidadeId, d.id), eq(eventosHistorico.acao, 'enviada_para_analise')));
    expect(ev.dados).toMatchObject({ semDefeito: true, fotos: 11 });
  });

  it('pacote todo ausente vai só com o vídeo; o vídeo segue a configuração', async () => {
    const d = await emConferencia();
    await salvarItemV2(db, d.id, d.itemIds[0], { ...VAZIA, ausente: true }, operador);
    expect((await falha(enviarParaAnalise(db, d.id, operador)) as ErroConclusao).pendencias).toEqual(['Vídeo de Prova']);
    await fotos(d.id, ['VIDEO_PROVA']);
    await enviarParaAnalise(db, d.id, operador);
    expect((await linha(d.id)).status).toBe('AGUARDANDO_ANALISE');

    const semVideo = await emConferencia();
    await db.insert(configuracoes).values({ id: 1, videoObrigatorio: 'SO_PROBLEMA' });
    await fotos(semVideo.id, FOTOS_DO_PACOTE_V2);
    await enviarParaAnalise(db, semVideo.id, operador);
    expect((await linha(semVideo.id)).status).toBe('AGUARDANDO_ANALISE');
  });

  it('recusa quem não tem a trava, o fluxo antigo e o Operador de outra empresa', async () => {
    const d = await emConferencia();
    await fotos(d.id, [...FOTOS_DO_PACOTE_V2, 'VIDEO_PROVA']);
    expect((await falha(enviarParaAnalise(db, d.id, colega))).message).toMatch(/não está aberta por você/);
    expect((await falha(enviarParaAnalise(db, d.id, deFora))).message).toBe('Devolução não encontrada.');
    await db.update(devolucoes).set({ fluxoVersao: 1 }).where(eq(devolucoes.id, d.id));
    expect((await falha(enviarParaAnalise(db, d.id, operador))).message).toMatch(/fluxo antigo/);
  });

  it('zera o pedido de correção do Gestor ao reenviar; quem abre a correção assume a trava', async () => {
    const d = await emConferencia();
    await db
      .update(devolucoes)
      .set({ conferenteId: null, correcaoPedidaMotivo: 'Etiqueta desfocada', correcaoPedidaEm: new Date(), enviadaAnaliseEm: new Date() })
      .where(eq(devolucoes.id, d.id));
    await iniciarConferencia(db, d.id, colega);
    expect((await linha(d.id)).conferenteId).toBe(colega.id);
    await fotos(d.id, [...FOTOS_DO_PACOTE_V2, 'VIDEO_PROVA']);
    await enviarParaAnalise(db, d.id, colega);
    expect(await linha(d.id)).toMatchObject({ correcaoPedidaMotivo: null, correcaoPedidaEm: null, status: 'AGUARDANDO_ANALISE' });
  });

  it('a conclusão antiga não vale para o fluxo novo', async () => {
    const d = await emConferencia();
    expect((await falha(concluirConferencia(db, d.id, operador))).message).toMatch(/fluxo novo/);
  });
});

describe('edição pelo Operador', () => {
  it('na conferência: grava os dados sem destino e sobe a versão', async () => {
    const d = await emConferencia();
    await salvarItemV2(db, d.id, d.itemIds[0], { ...VAZIA, serial: 'SN-1', observacao: 'caixa amassada' }, operador);
    const [item] = await db.select().from(itensDevolucao).where(eq(itensDevolucao.id, d.itemIds[0]));
    expect(item).toMatchObject({ serial: 'SN-1', observacao: 'caixa amassada', destino: null, motivo: null, status: 'PENDENTE' });
    expect((await linha(d.id)).dadosVersao).toBe(1);
    expect((await falha(salvarItemV2(db, d.id, d.itemIds[0], VAZIA, colega))).message).toMatch(/não está aberta por você/);
  });

  it('aguardando o Gestor: qualquer Operador da empresa edita, com a versão que viu', async () => {
    const d = await criarDevolucaoV2(db, { status: 'AGUARDANDO_ANALISE', empresaId: empresa, criador: gestor, operador });
    const r = await editarUnidadeDepoisDoEnvio(db, { devolucaoId: d.id, itemId: d.itemIds[0], dadosVersao: 1, entrada: { ...VAZIA, observacao: 'riscado' } }, colega);
    expect(r).toEqual({ dadosVersao: 2, voltouParaAnalise: false });
    expect((await falha(editarUnidadeDepoisDoEnvio(db, { devolucaoId: d.id, itemId: d.itemIds[0], dadosVersao: 1, entrada: VAZIA }, operador))).message).toMatch(
      /Outra pessoa editou/,
    );
    expect(
      (await falha(editarUnidadeDepoisDoEnvio(db, { devolucaoId: d.id, itemId: d.itemIds[0], dadosVersao: 2, entrada: VAZIA }, deFora))).message,
    ).toBe('Devolução não encontrada.');
  });

  it('depois da decisão: mantém o destino, marca a edição e bloqueia o "Guardei"', async () => {
    const d = await criarDevolucaoV2(db, { status: 'AGUARDANDO_GUARDAR', empresaId: empresa, criador: gestor, operador, gestor, destino: 'PROBLEMA' });
    await editarUnidadeDepoisDoEnvio(db, { devolucaoId: d.id, itemId: d.itemIds[0], dadosVersao: 1, entrada: { ...VAZIA, serial: 'X9' } }, operador);
    const [item] = await db.select().from(itensDevolucao).where(eq(itensDevolucao.id, d.itemIds[0]));
    expect(item).toMatchObject({ serial: 'X9', destino: 'PROBLEMA', motivo: 'AVARIADO' });
    const depois = await linha(d.id);
    expect(depois.status).toBe('AGUARDANDO_GUARDAR');
    expect(depois.editadaAposDecisaoEm).not.toBeNull();
    await fotos(d.id, ['GUARDADO']);
    expect((await falha(guardarNoEstoque(db, { devolucaoId: d.id, dadosVersao: 2, decisaoVersao: 1 }, operador))).message).toBe(MENSAGEM_AGUARDE_GESTOR);
  });

  it('trocar o "Ausente" depois da decisão volta à análise e apaga os destinos', async () => {
    const d = await criarDevolucaoV2(db, {
      status: 'AGUARDANDO_GUARDAR',
      empresaId: empresa,
      criador: gestor,
      operador,
      gestor,
      dados: { itens: [{ sku: 'SKU-V2', quantidade: 2 }] },
    });
    const r = await editarUnidadeDepoisDoEnvio(db, { devolucaoId: d.id, itemId: d.itemIds[1], dadosVersao: 1, entrada: { ...VAZIA, ausente: true } }, operador);
    expect(r).toEqual({ dadosVersao: 2, voltouParaAnalise: true });
    const itens = await db.select({ destino: itensDevolucao.destino, motivo: itensDevolucao.motivo }).from(itensDevolucao).where(eq(itensDevolucao.devolucaoId, d.id)).orderBy(asc(itensDevolucao.unidade));
    expect(itens).toEqual([
      { destino: null, motivo: null },
      { destino: null, motivo: 'AUSENTE' },
    ]);
    expect((await linha(d.id)).status).toBe('AGUARDANDO_ANALISE');
    const [ev] = await db.select().from(eventosHistorico).where(and(eq(eventosHistorico.entidadeId, d.id), eq(eventosHistorico.acao, 'analise_reaberta_por_edicao')));
    expect(ev).toMatchObject({ de: 'AGUARDANDO_GUARDAR', para: 'AGUARDANDO_ANALISE' });
    expect((ev.dados as { decisaoAnterior: unknown[] }).decisaoAnterior).toHaveLength(2);
  });

  it('já guardada: "Peça ao Gestor para corrigir"', async () => {
    const d = await criarDevolucaoV2(db, { status: 'AGUARDANDO_NF', empresaId: empresa, criador: gestor, operador, gestor });
    expect((await falha(editarUnidadeDepoisDoEnvio(db, { devolucaoId: d.id, itemId: d.itemIds[0], dadosVersao: 1, entrada: VAZIA }, operador))).message).toBe(
      'Já guardada. Peça ao Gestor para corrigir.',
    );
  });
});

describe('guardarNoEstoque (o "Guardei", contrato §8.2, R4, R11-a, decisão 7)', () => {
  async function paraGuardar(destino: 'BOM' | 'PROBLEMA' = 'BOM', canal: 'SHOPEE' | 'MERCADO_LIVRE' = 'SHOPEE') {
    return criarDevolucaoV2(db, { status: 'AGUARDANDO_GUARDAR', empresaId: empresa, criador: gestor, operador, gestor, destino, dados: { canal } });
  }

  it('exige a foto do guardado; com ela, as unidades vão ao estoque e a devolução a Aguardando NF', async () => {
    const d = await paraGuardar();
    expect((await falha(guardarNoEstoque(db, { devolucaoId: d.id, dadosVersao: 1, decisaoVersao: 1 }, colega))).message).toBe(MENSAGEM_FALTA_FOTO_GUARDADO);
    await fotos(d.id, ['GUARDADO'], 'FALHOU');
    expect((await falha(guardarNoEstoque(db, { devolucaoId: d.id, dadosVersao: 1, decisaoVersao: 1 }, colega))).message).toBe(MENSAGEM_FALTA_FOTO_GUARDADO);
    await db.delete(evidencias).where(eq(evidencias.devolucaoId, d.id));
    await fotos(d.id, ['GUARDADO'], 'RECEBIDA');
    const agora = new Date('2026-12-03T15:00:00Z');
    expect(await guardarNoEstoque(db, { devolucaoId: d.id, dadosVersao: 1, decisaoVersao: 1 }, colega, agora)).toEqual({ status: 'AGUARDANDO_NF' });
    const depois = await linha(d.id);
    expect(depois).toMatchObject({ status: 'AGUARDANDO_NF', guardadaPor: colega.id });
    expect(depois.guardadaEm).toEqual(agora);
    expect(depois.conferidaEm).toEqual(agora);
    const [item] = await db.select().from(itensDevolucao).where(eq(itensDevolucao.id, d.itemIds[0]));
    expect(item.status).toBe('AGUARDANDO_NF');
    expect(item.entrouNaPlanilhaEm).toEqual(agora);
    const [ev] = await db.select().from(eventosHistorico).where(and(eq(eventosHistorico.entidadeId, d.id), eq(eventosHistorico.acao, 'guardada_no_estoque')));
    expect(ev).toMatchObject({ de: 'AGUARDANDO_GUARDAR', para: 'AGUARDANDO_NF', dados: { decisaoVersao: 1, unidadesBom: 1, unidadesProblema: 0, ausentes: 0 } });
    expect(await acoes(d.id)).not.toContain('conferencia_concluida');
    // Idempotente: o segundo toque devolve o status.
    expect(await guardarNoEstoque(db, { devolucaoId: d.id, dadosVersao: 1, decisaoVersao: 1 }, operador)).toEqual({ status: 'AGUARDANDO_NF' });
  });

  it('a decisão que mudou (ou a edição de outra pessoa) é recusada', async () => {
    const d = await paraGuardar();
    await fotos(d.id, ['GUARDADO']);
    await db.update(devolucoes).set({ decisaoVersao: 2 }).where(eq(devolucoes.id, d.id));
    expect((await falha(guardarNoEstoque(db, { devolucaoId: d.id, dadosVersao: 1, decisaoVersao: 1 }, operador))).message).toBe(MENSAGEM_DECISAO_MUDOU);
    expect((await falha(guardarNoEstoque(db, { devolucaoId: d.id, dadosVersao: 0, decisaoVersao: 2 }, operador))).message).toMatch(/editada/);
    expect((await falha(guardarNoEstoque(db, { devolucaoId: d.id, dadosVersao: 1, decisaoVersao: 2 }, deFora))).message).toBe('Devolução não encontrada.');
  });

  it('Mercado Livre: a resposta vai só no "Guardei", com a decisão na chave da fila', async () => {
    const d = await paraGuardar('PROBLEMA', 'MERCADO_LIVRE');
    await fotos(d.id, ['GUARDADO']);
    expect(fila.enviadas.filter((t) => t.nome === 'ml.enviar-resultado')).toHaveLength(0);
    await guardarNoEstoque(db, { devolucaoId: d.id, dadosVersao: 1, decisaoVersao: 1 }, operador);
    expect(fila.enviadas.filter((t) => t.nome === 'ml.enviar-resultado')).toEqual([
      expect.objectContaining({ dados: { devolucaoId: d.id }, opcoes: expect.objectContaining({ chaveUnica: `${d.id}:guardada:1:0` }) }),
    ]);
  });

  it('tudo ausente: o sistema conclui', async () => {
    const d = await paraGuardar();
    await db.update(itensDevolucao).set({ destino: null, motivo: 'AUSENTE' }).where(eq(itensDevolucao.devolucaoId, d.id));
    await fotos(d.id, ['GUARDADO']);
    expect(await guardarNoEstoque(db, { devolucaoId: d.id, dadosVersao: 1, decisaoVersao: 1 }, operador)).toEqual({ status: 'CONCLUIDA' });
  });

  it('o Gestor decidindo ao mesmo tempo: um dos dois vence, sem estado misto', async () => {
    const d = await paraGuardar();
    await fotos(d.id, ['GUARDADO']);
    const trocaDoGestor = db.transaction(async (tx) => {
      await tx.select({ id: devolucoes.id }).from(devolucoes).where(eq(devolucoes.id, d.id)).for('update');
      await tx.update(devolucoes).set({ decisaoVersao: 2 }).where(eq(devolucoes.id, d.id));
    });
    const [g, t] = await Promise.allSettled([guardarNoEstoque(db, { devolucaoId: d.id, dadosVersao: 1, decisaoVersao: 1 }, operador), trocaDoGestor]);
    expect(t.status).toBe('fulfilled');
    const depois = await linha(d.id);
    if (g.status === 'fulfilled') expect(depois.status).toBe('AGUARDANDO_NF');
    else expect(depois).toMatchObject({ status: 'AGUARDANDO_GUARDAR', decisaoVersao: 2 });
  });
});

describe('registrarEnvio: o conteúdo das fotos do fluxo novo é conferido no servidor (R5)', () => {
  it('recusa o que não é foto (e apaga o temporário); aceita a foto de verdade', async () => {
    const d = await emConferencia();
    const pasta = await mkdtemp(join(tmpdir(), 'r5-'));
    try {
      const subir = async (conteudo: Buffer) => {
        const caminho = join(pasta, randomUUID());
        await writeFile(caminho, conteudo);
        const metadata = { usuarioId: operador.id, idCliente: randomUUID(), devolucaoId: d.id, tipo: 'PROD_FRENTE', tipoConteudo: 'image/jpeg', nome: 'frente.jpg' };
        const armazem = { getUpload: async () => ({ size: conteudo.length, offset: conteudo.length, metadata, storage: { path: caminho } }) };
        return { caminho, registro: registrarEnvio(db, armazem, 'a'.repeat(32), operador) };
      };
      const falsa = await subir(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'));
      await expect(falsa.registro).rejects.toMatchObject({ status: 415 });
      expect(existsSync(falsa.caminho)).toBe(false);
      const foto = await sharp({ create: { width: 1200, height: 900, channels: 3, background: { r: 1, g: 2, b: 3 } } }).jpeg().toBuffer();
      const boa = await subir(foto);
      const { evidenciaId } = await boa.registro;
      const [e] = await db.select({ tipo: evidencias.tipo }).from(evidencias).where(eq(evidencias.id, evidenciaId));
      expect(e.tipo).toBe('PROD_FRENTE');
    } finally {
      await rm(pasta, { recursive: true, force: true });
    }
  });
});
