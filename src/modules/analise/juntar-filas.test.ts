import { describe, expect, it } from 'vitest';
import type { CartaoAnalise, FilaAnalise } from './consultas';
import type { CartaoAnaliseRetirada, FilaAnaliseRetiradas } from './consultas-retiradas';
import { juntarFilasDeAnalise } from './juntar-filas';

const d = (h: number) => new Date(Date.UTC(2026, 11, 4, h));

function dev(codigo: string, o: Partial<CartaoAnalise> = {}): CartaoAnalise {
  return {
    id: codigo,
    codigo,
    canal: 'MERCADO_LIVRE',
    status: 'AGUARDANDO_ANALISE',
    recebidaEm: d(1),
    enviadaAnaliseEm: d(2),
    enviadaPorId: null,
    enviadaPorNome: null,
    analisadaEm: null,
    analisadaPorId: null,
    analisadaPorNome: null,
    produto: null,
    unidades: 1,
    fotosProntas: 12,
    urgenteML: false,
    guardaVencida: false,
    editada: false,
    decisao: null,
    observacao: null,
    dadosVersao: 1,
    decisaoVersao: 0,
    ...o,
  };
}

function ret(codigo: string, o: Partial<CartaoAnaliseRetirada> = {}): CartaoAnaliseRetirada {
  return {
    id: codigo,
    codigo,
    situacao: 'AGUARDANDO_ANALISE',
    recebidaEm: d(1),
    enviadaAnaliseEm: d(2),
    enviadaPorId: null,
    enviadaPorNome: null,
    analisadaEm: null,
    analisadaPorId: null,
    analisadaPorNome: null,
    itens: 2,
    unidades: 3,
    editada: false,
    guardaVencida: false,
    decisao: null,
    dadosVersao: 1,
    decisaoVersao: 0,
    fotosProntas: 24,
    fotosEsperadas: 24,
    observacao: null,
    ...o,
  };
}

const vazia = <T>(): { paraDecidir: T[]; revisar: T[]; aguardandoGuardar: T[] } => ({ paraDecidir: [], revisar: [], aguardandoGuardar: [] });

describe('juntarFilasDeAnalise (E35, puro)', () => {
  it('Para decidir: as urgentes do ML primeiro, depois a enviada há mais tempo, misturando devoluções e retiradas', () => {
    const devs: FilaAnalise = {
      ...vazia<CartaoAnalise>(),
      paraDecidir: [dev('DEV-000002', { urgenteML: true, enviadaAnaliseEm: d(9) }), dev('DEV-000001', { enviadaAnaliseEm: d(5) })],
    };
    const rets: FilaAnaliseRetiradas = { ...vazia<CartaoAnaliseRetirada>(), paraDecidir: [ret('RF-000001', { enviadaAnaliseEm: d(3) }), ret('RF-000002', { enviadaAnaliseEm: d(7) })] };
    const f = juntarFilasDeAnalise(devs, rets);
    expect(f.paraDecidir.map((c) => c.codigo)).toEqual(['DEV-000002', 'RF-000001', 'DEV-000001', 'RF-000002']);
    expect(f.paraDecidir.map((c) => c.tipo)).toEqual(['DEVOLUCAO', 'RETIRADA', 'DEVOLUCAO', 'RETIRADA']);
  });

  it('decididas: a guarda vencida antes de tudo, depois a urgente do ML, depois a decidida há mais tempo', () => {
    const devs: FilaAnalise = {
      ...vazia<CartaoAnalise>(),
      aguardandoGuardar: [dev('DEV-000010', { status: 'AGUARDANDO_GUARDAR', analisadaEm: d(1), urgenteML: true }), dev('DEV-000011', { status: 'AGUARDANDO_GUARDAR', analisadaEm: d(2) })],
      revisar: [dev('DEV-000020', { status: 'AGUARDANDO_GUARDAR', analisadaEm: d(5), editada: true })],
    };
    const rets: FilaAnaliseRetiradas = {
      paraDecidir: [],
      aguardandoGuardar: [
        ret('RF-000010', { situacao: 'AGUARDANDO_GUARDAR', analisadaEm: d(4), guardaVencida: true }),
        ret('RF-000011', { situacao: 'AGUARDANDO_GUARDAR', analisadaEm: d(0) }),
      ],
      revisar: [ret('RF-000020', { situacao: 'AGUARDANDO_GUARDAR', analisadaEm: d(3), editada: true })],
    };
    const f = juntarFilasDeAnalise(devs, rets);
    expect(f.aguardandoGuardar.map((c) => c.codigo)).toEqual(['RF-000010', 'DEV-000010', 'RF-000011', 'DEV-000011']);
    expect(f.revisar.map((c) => c.codigo)).toEqual(['RF-000020', 'DEV-000020']);
  });

  it('sem retiradas, a fila da devolução sai igual (mesma ordem, cartão marcado DEVOLUCAO)', () => {
    const devs: FilaAnalise = { ...vazia<CartaoAnalise>(), paraDecidir: [dev('DEV-000001'), dev('DEV-000002')] };
    const f = juntarFilasDeAnalise(devs, vazia<CartaoAnaliseRetirada>());
    expect(f.paraDecidir).toEqual([
      { tipo: 'DEVOLUCAO', ...dev('DEV-000001') },
      { tipo: 'DEVOLUCAO', ...dev('DEV-000002') },
    ]);
    expect(f.revisar).toEqual([]);
    expect(f.aguardandoGuardar).toEqual([]);
  });
});
