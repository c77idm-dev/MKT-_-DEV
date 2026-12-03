import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { devolucoes, itensDevolucao } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { buscarDevolucoes } from '@/modules/devolucoes/busca';
import { registrarEvento } from '@/modules/historico/eventos';
import { criarDevolucaoV2 } from '../../../tests/apoio-e34e/fabricas-v2';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import {
  criarDevolucaoTeste,
  criarEmpresaTeste,
  criarUsuarioDaEmpresa,
  criarUsuarioTeste,
  vincularUsuarioEmpresa,
} from '../../../tests/helpers/fabricas';
import { criarContestacaoTeste, criarDevolucaoConcluidaTeste, criarNotaRejeitadaTeste } from '../../../tests/helpers/fabricas-acabamento';
import { criarFornecedorCompletoTeste, criarLoteTeste } from '../../../tests/helpers/fabricas-lotes';
import type { Escopo } from '@/modules/empresas/tipos';
import { escopoPadraoTeste, escopoTeste } from '../../../tests/apoio-e34e/escopo';
import {
  contarRegistrosSemEmpresa, contarSemFornecedor, contestacoesComPrazoVencendo, devolucoesComAlertaLote, devolucoesComAnaliseParada,
  devolucoesComMLEncerradoAposChegada, devolucoesComPrazoVencendo, devolucoesDecididasNaoGuardadas, devolucoesEntreguesSemLeitura,
  lotesComAlertaNfCancelada, notasRejeitadas,
} from './alertas-devolucoes';
import { operadoresComTodasAsEmpresas } from './alertas-empresas';
import { HORAS_ANALISE_PARADA } from './alertas-regras';

const { db, sql } = criarDbTeste();
const AGORA = new Date('2026-11-17T12:00:00Z'); // terça
const horas = (n: number) => new Date(AGORA.getTime() + n * 3600_000);
let operador: UsuarioSessao;
let gestor: UsuarioSessao;
/** (E34) O escopo da empresa padrão dos testes (onde as fábricas antigas criam). */
let escopo: Escopo;
beforeEach(async () => {
  await limparTabelas(sql);
  operador = await criarUsuarioTeste(db, 'OPERADOR');
  gestor = await criarUsuarioTeste(db, 'GESTOR');
  escopo = await escopoPadraoTeste(db, gestor);
});
afterAll(() => sql.end());

async function devolucao(campos: Partial<typeof devolucoes.$inferInsert>) {
  const d = await criarDevolucaoTeste(db, operador);
  if (Object.keys(campos).length > 0) await db.update(devolucoes).set(campos).where(eq(devolucoes.id, d.id));
  return d;
}

describe('alertas das devoluções', () => {
  it('prazo do ML vencendo: até 24 h ou vencido, só antes da conferência', async () => {
    const a = await devolucao({ prazoConferenciaCanal: horas(2) });
    const b = await devolucao({ status: 'AGUARDANDO_CONFERENCIA', prazoConferenciaCanal: horas(-1) });
    await devolucao({ prazoConferenciaCanal: horas(48) });
    await devolucao({ status: 'AGUARDANDO_NF', prazoConferenciaCanal: horas(1) });
    expect((await devolucoesComPrazoVencendo(db, escopo, AGORA)).sort()).toEqual([a.id, b.id].sort());
  });

  it('contestações com prazo vencendo: AGUARDANDO_GESTOR e FALHOU', async () => {
    const a = await devolucao({});
    const c = await criarContestacaoTeste(db, a.id, { status: 'AGUARDANDO_GESTOR', prazo: horas(3) });
    await criarContestacaoTeste(db, (await devolucao({})).id, { status: 'ENVIADA', prazo: horas(3) });
    await criarContestacaoTeste(db, (await devolucao({})).id, { status: 'FALHOU', prazo: horas(72) });
    expect(await contestacoesComPrazoVencendo(db, escopo, AGORA)).toEqual([{ id: c.id, devolucaoCodigo: a.codigo }]);
  });

  it('NF rejeitada: de devolução e de remessa', async () => {
    const d = await devolucao({ status: 'AGUARDANDO_NF' });
    await criarNotaRejeitadaTeste(db, { devolucaoId: d.id });
    const f = await criarFornecedorCompletoTeste(db);
    const lote = await criarLoteTeste(db, { fornecedorId: f.id, status: 'FECHADO', tipo: 'CONSERTO' });
    await criarNotaRejeitadaTeste(db, { loteId: lote.id });
    expect(await notasRejeitadas(db, escopo)).toEqual({ devolucaoIds: [d.id], lotes: [{ codigo: lote.codigo }] });
  });

  it('itens SEM_FORNECEDOR', async () => {
    const d = await criarDevolucaoConcluidaTeste(db, operador, { concluidaEm: AGORA, unidades: [{ destino: 'PROBLEMA', motivo: 'AVARIADO' }, { destino: 'PROBLEMA', motivo: 'USADO' }] });
    for (const i of d.itens) await db.update(itensDevolucao).set({ status: 'SEM_FORNECEDOR' }).where(eq(itensDevolucao.id, i.id));
    expect(await contarSemFornecedor(db, escopo)).toBe(2);
  });

  it('(extra) Entregue (ML) sem leitura física há 2 dias úteis', async () => {
    const sexta = await devolucao({ canal: 'MERCADO_LIVRE', entregueSegundoCanalEm: new Date('2026-11-13T13:00:00Z') });
    await devolucao({ canal: 'MERCADO_LIVRE', entregueSegundoCanalEm: new Date('2026-11-16T13:00:00Z') });
    await devolucao({ canal: 'MERCADO_LIVRE', status: 'AGUARDANDO_CONFERENCIA', entregueSegundoCanalEm: new Date('2026-11-13T13:00:00Z') });
    expect(await devolucoesEntreguesSemLeitura(db, escopo, AGORA)).toEqual([sexta.id]);
  });

  it('status do ML depois da chegada: só cancelamento ou extravio, nos últimos 7 dias (decisão 10)', async () => {
    const cancelada = await devolucao({ status: 'AGUARDANDO_CONFERENCIA' });
    const extraviada = await devolucao({ status: 'AGUARDANDO_CONFERENCIA' });
    const entregue = await devolucao({ status: 'AGUARDANDO_CONFERENCIA' });
    const antiga = await devolucao({ status: 'AGUARDANDO_CONFERENCIA' });
    const evento = (entidadeId: string, statusCanal: string, em: Date) =>
      registrarEvento(db, { entidade: 'devolucao', entidadeId, acao: 'ml_status_apos_chegada', usuarioId: null, em, dados: { statusCanalAnterior: 'shipped/shipped', statusCanal } });
    await evento(cancelada.id, 'cancelled/cancelled', horas(-24));
    await evento(extraviada.id, 'not_delivered/not_delivered', horas(-24));
    // A vida normal de quase toda devolução do ML: "delivered" depois da leitura física NÃO alerta.
    await evento(entregue.id, 'delivered/delivered', horas(-24));
    await evento(antiga.id, 'cancelled/cancelled', horas(-24 * 8));
    expect((await devolucoesComMLEncerradoAposChegada(db, escopo, AGORA)).sort()).toEqual([cancelada.id, extraviada.id].sort());
  });

  it('NF cancelada com o lote adiante: devolução e lote, nos últimos 7 dias', async () => {
    const recente = await devolucao({ status: 'CONCLUIDA' });

    const f = await criarFornecedorCompletoTeste(db);
    const lote = await criarLoteTeste(db, { fornecedorId: f.id, status: 'ENVIADO', tipo: 'CONSERTO' });
    await registrarEvento(db, { entidade: 'lote', entidadeId: lote.id, acao: 'lote_alerta_nf_cancelada', usuarioId: null, em: horas(-2) });
    await registrarEvento(db, { entidade: 'devolucao', entidadeId: recente.id, acao: 'lote_alerta_nf_cancelada', usuarioId: null, em: horas(-2) });
    expect(await lotesComAlertaNfCancelada(db, AGORA)).toEqual([{ codigo: lote.codigo }]);
    expect(await devolucoesComAlertaLote(db, escopo, AGORA)).toEqual([recente.id]);
  });

  it('(E34) os alertas por devolução são da empresa do escopo', async () => {
    const outra = await criarEmpresaTeste(db, { nome: 'Outra' });
    const daOutra = await criarDevolucaoTeste(db, operador, {}, outra);
    await db.update(devolucoes).set({ prazoConferenciaCanal: horas(2) }).where(eq(devolucoes.id, daOutra.id));
    const minha = await devolucao({ prazoConferenciaCanal: horas(2) });
    expect(await devolucoesComPrazoVencendo(db, escopo, AGORA)).toEqual([minha.id]);
    expect(await devolucoesComPrazoVencendo(db, await escopoTeste(db, outra, gestor), AGORA)).toEqual([daOutra.id]);
  });

  it('(E34) prazo do ML vale também em Aguardando análise e Aguardando guardar', async () => {
    const analise = await criarDevolucaoV2(db, { status: 'AGUARDANDO_ANALISE', criador: gestor, empresaId: escopo.empresaId });
    await db.update(devolucoes).set({ prazoConferenciaCanal: horas(1) }).where(eq(devolucoes.id, analise.id));
    expect(await devolucoesComPrazoVencendo(db, escopo, AGORA)).toEqual([analise.id]);
  });

  it(`(E34) análise parada há mais de ${HORAS_ANALISE_PARADA} horas`, async () => {
    const parada = await criarDevolucaoV2(db, { status: 'AGUARDANDO_ANALISE', criador: gestor, empresaId: escopo.empresaId });
    const recente = await criarDevolucaoV2(db, { status: 'AGUARDANDO_ANALISE', criador: gestor, empresaId: escopo.empresaId });
    await db.update(devolucoes).set({ enviadaAnaliseEm: horas(-(HORAS_ANALISE_PARADA + 1)) }).where(eq(devolucoes.id, parada.id));
    await db.update(devolucoes).set({ enviadaAnaliseEm: horas(-1) }).where(eq(devolucoes.id, recente.id));
    expect(await devolucoesComAnaliseParada(db, escopo, AGORA)).toEqual([parada.id]);
  });

  it('(E34) decidida e não guardada no dia: o corte é o fim do dia da decisão em São Paulo', async () => {
    const ontem = await criarDevolucaoV2(db, { status: 'AGUARDANDO_GUARDAR', criador: gestor, empresaId: escopo.empresaId });
    const hoje = await criarDevolucaoV2(db, { status: 'AGUARDANDO_GUARDAR', criador: gestor, empresaId: escopo.empresaId });
    // AGORA = 17/11 09:00 em São Paulo. 16/11 23:30 (SP) = 17/11 02:30Z: venceu; 17/11 00:10 (SP) = 03:10Z: ainda é hoje.
    await db.update(devolucoes).set({ analisadaEm: new Date('2026-11-17T02:30:00Z') }).where(eq(devolucoes.id, ontem.id));
    await db.update(devolucoes).set({ analisadaEm: new Date('2026-11-17T03:10:00Z') }).where(eq(devolucoes.id, hoje.id));
    expect(await devolucoesDecididasNaoGuardadas(db, escopo, AGORA)).toEqual([ontem.id]);
  });

  it('(E34) registros sem empresa: devoluções e retiradas com empresa nula, sem escopo', async () => {
    const d = await devolucao({});
    expect(await contarRegistrosSemEmpresa(db)).toBe(0);
    await db.update(devolucoes).set({ empresaId: null }).where(eq(devolucoes.id, d.id));
    expect(await contarRegistrosSemEmpresa(db)).toBe(1);
  });

  it('(E34) Operadores com acesso a todas as empresas: só com duas ou mais ativas; o balde e as inativas não contam', async () => {
    const a = escopo.empresaId;
    const b = await criarEmpresaTeste(db, { nome: 'Empresa B' });
    await criarEmpresaTeste(db, { nome: 'Antiga', ativa: false });
    await criarEmpresaTeste(db, { nome: 'A classificar', aClassificar: true });
    const todas = await criarUsuarioDaEmpresa(db, 'OPERADOR', a);
    await vincularUsuarioEmpresa(db, todas.id, b);
    await criarUsuarioDaEmpresa(db, 'OPERADOR', b);
    expect((await operadoresComTodasAsEmpresas(db)).map((o) => o.id)).toEqual([todas.id]);
  });

  it('buscarDevolucoes com ids traz só essas (a página dos alertas usa)', async () => {
    const a = await devolucao({});
    await devolucao({});
    expect((await buscarDevolucoes(db, escopo, {}, { ids: [a.id] })).devolucoes.map((d) => d.id)).toEqual([a.id]);
    expect((await buscarDevolucoes(db, escopo, {}, { ids: [] })).total).toBe(0);
  });
});
