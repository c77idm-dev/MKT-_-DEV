import { Readable } from 'node:stream';
import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { evidencias, retiradasFull } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { listarEventos } from '@/modules/historico/eventos';
import { definirArmazenamentoParaTestes } from '@/modules/midia/armazenamento';
import { ArmazenamentoMemoria } from '@/modules/midia/armazenamento-memoria';
import { escopoPadraoTeste } from '../../../tests/apoio-e34e/escopo';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { criarRetiradaTeste, criarRetiradaV2, fotoRetiradaTeste } from '../../../tests/helpers/fabricas-retiradas';
import { espacoMidiaDaEmpresa } from './espaco-midia';
import { aplicarRetencao, apagarMidiasDaRetirada, retiradasParaRetencao } from './retencao';

const { db, sql } = criarDbTeste();
const AGORA = new Date('2027-12-01T12:00:00Z');
const HA_13_MESES = new Date('2026-11-01T12:00:00Z');
const HA_2_MESES = new Date('2027-10-01T12:00:00Z');
let armazenamento: ArmazenamentoMemoria;
let operador: UsuarioSessao;

beforeEach(async () => {
  await limparTabelas(sql);
  armazenamento = new ArmazenamentoMemoria();
  definirArmazenamentoParaTestes(armazenamento);
  operador = await criarUsuarioTeste(db, 'OPERADOR');
});
afterAll(() => sql.end());

/** Retirada v2 guardada em `concluidaEm`, com as fotos no armazenamento em memória. */
async function guardadaEm(concluidaEm: Date, decisao: 'BOM' | 'PROBLEMA' = 'BOM') {
  const r = await criarRetiradaV2(db, operador, { situacao: 'CONFERIDA', decisao, itens: [{ descricao: 'Fone', eanLido: '789', quantidade: 1 }] });
  await db.update(retiradasFull).set({ concluidaEm, guardadaEm: concluidaEm }).where(eq(retiradasFull.id, r.id));
  const fotos = await db.select().from(evidencias).where(eq(evidencias.retiradaId, r.id));
  for (const f of fotos) {
    await armazenamento.salvar(f.caminho!, Readable.from(Buffer.from('conteudo')));
    await db.update(evidencias).set({ provedor: 'memoria' }).where(eq(evidencias.id, f.id));
  }
  return { r, caminhos: fotos.map((f) => f.caminho!) };
}

async function situacoes(retiradaId: string) {
  return [...new Set((await db.select({ s: evidencias.situacaoProcessamento }).from(evidencias).where(eq(evidencias.retiradaId, retiradaId))).map((l) => l.s))];
}

describe('(E35; D20) retenção das fotos das retiradas do fluxo 2', () => {
  it('apaga as fotos da retirada Conferida há mais de 12 meses (mesmo com item no Problema), guarda os hashes e grava o evento', async () => {
    const { r, caminhos } = await guardadaEm(HA_13_MESES, 'PROBLEMA');
    // Etiqueta + 12 do item + GUARDADO.
    expect(caminhos).toHaveLength(14);
    expect(await aplicarRetencao(db, { agora: AGORA })).toEqual({ devolucoes: 0, retiradas: 1, evidencias: 14 });
    for (const c of caminhos) expect(await armazenamento.existe(c)).toBe(false);
    const linhas = await db.select().from(evidencias).where(eq(evidencias.retiradaId, r.id));
    expect(linhas.every((l) => l.situacaoProcessamento === 'APAGADA' && l.caminho === null && l.sha256Original !== null)).toBe(true);
    const ev = (await listarEventos(db, 'retirada_full', r.id)).filter((e) => e.acao === 'midia_apagada_retencao');
    expect(ev).toHaveLength(1);
    expect(ev[0].dados).toEqual({ evidencias: 14 });
    expect(await aplicarRetencao(db, { agora: AGORA })).toEqual({ devolucoes: 0, retiradas: 0, evidencias: 0 });
  });

  it('fica de fora: dentro do prazo, ainda não guardada, fluxo 1 e foto ainda processando', async () => {
    const { r: recente } = await guardadaEm(HA_2_MESES);
    const guardar = await criarRetiradaV2(db, operador, { situacao: 'AGUARDANDO_GUARDAR' });
    const v1 = await criarRetiradaTeste(db, operador, { itens: [{ descricao: 'Fone', quantidade: 1 }], concluidaEm: HA_13_MESES });
    await fotoRetiradaTeste(db, { retiradaId: v1.id, tipo: 'FOTO_1_ETIQUETA' });
    expect(await retiradasParaRetencao(db, AGORA, 12, 50)).toEqual([]);
    expect(await apagarMidiasDaRetirada(db, recente.id, AGORA, 12)).toBe(0);
    expect(await situacoes(recente.id)).toEqual(['PRONTA']);
    expect(await situacoes(guardar.id)).toEqual(['PRONTA']);
    expect(await situacoes(v1.id)).toEqual(['PRONTA']);

    const { r: velha } = await guardadaEm(HA_13_MESES);
    const processando = await fotoRetiradaTeste(db, { retiradaId: velha.id, tipo: 'CHAT', situacao: 'PROCESSANDO' });
    expect(await apagarMidiasDaRetirada(db, velha.id, AGORA, 12)).toBe(14);
    const [p] = await db.select().from(evidencias).where(eq(evidencias.id, processando));
    expect(p.situacaoProcessamento).toBe('PROCESSANDO');
  });

  it('o tempo máximo vale para as duas: acabou nas devoluções, as retiradas esperam a próxima rodada', async () => {
    await guardadaEm(HA_13_MESES);
    let t = 0;
    const relogio = () => (t += 1000);
    expect(await aplicarRetencao(db, { agora: AGORA, tempoMaximoMs: 500, relogio })).toEqual({ devolucoes: 0, retiradas: 0, evidencias: 0 });
    expect((await aplicarRetencao(db, { agora: AGORA })).retiradas).toBe(1);
  });
});

describe('(E35; D20) estimativa de espaço com as retiradas', () => {
  it('soma as fotos guardadas das retiradas da empresa (as apagadas pela retenção não contam)', async () => {
    const escopo = await escopoPadraoTeste(db);
    await guardadaEm(HA_2_MESES);
    await guardadaEm(HA_13_MESES);
    const antes = await espacoMidiaDaEmpresa(db, escopo);
    // fotoRetiradaTeste grava 900 bytes em cada foto pronta: 14 por retirada.
    expect(antes).toMatchObject({ retiradas: 2, bytesRetiradas: 2 * 14 * 900, bytes: 2 * 14 * 900, devolucoes: 0, mediaPorDevolucao: 0 });
    expect(antes.porTipo.find((t) => t.tipo === 'GUARDADO')).toEqual({ tipo: 'GUARDADO', arquivos: 2, bytes: 1800 });
    await aplicarRetencao(db, { agora: AGORA });
    expect(await espacoMidiaDaEmpresa(db, escopo)).toMatchObject({ retiradas: 1, bytesRetiradas: 14 * 900 });
  });
});
