import { describe, expect, it } from 'vitest';
import { selosDaDevolucao } from './selos';

const AGORA = new Date('2026-11-12T12:00:00Z');
const BASE = {
  canal: 'MERCADO_LIVRE' as const,
  status: 'PENDENTE_CHEGADA' as const,
  naoIdentificada: false,
  entregueSegundoCanalEm: null,
  prazoConferenciaCanal: null,
};

describe('selosDaDevolucao (cartão do protótipo C)', () => {
  it('sem nada a destacar', () => {
    expect(selosDaDevolucao(BASE, AGORA)).toEqual([]);
  });

  it('pacote não identificado', () => {
    expect(selosDaDevolucao({ ...BASE, canal: null, naoIdentificada: true, status: 'AGUARDANDO_CONFERENCIA' }, AGORA)).toEqual([
      { texto: 'Não identificada', tom: 'erro' },
    ]);
  });

  it('"Entregue (ML)" só enquanto o pacote não chegou fisicamente (spec §5.2)', () => {
    const entregue = { ...BASE, entregueSegundoCanalEm: new Date('2026-11-11T10:00:00Z') };
    expect(selosDaDevolucao(entregue, AGORA)).toEqual([{ texto: 'Entregue (ML)', tom: 'atencao' }]);
    expect(selosDaDevolucao({ ...entregue, status: 'AGUARDANDO_CONFERENCIA' }, AGORA)).toEqual([]);
  });

  it('prazo do canal: vermelho quando falta 1 dia ou menos', () => {
    expect(selosDaDevolucao({ ...BASE, prazoConferenciaCanal: new Date('2026-11-13T06:00:00Z') }, AGORA)).toEqual([
      { texto: 'Prazo 13/11', tom: 'erro' },
    ]);
    expect(selosDaDevolucao({ ...BASE, prazoConferenciaCanal: new Date('2026-11-20T12:00:00Z') }, AGORA)).toEqual([
      { texto: 'Prazo 20/11', tom: 'neutro' },
    ]);
  });
});

describe('(E34) selos dos status novos', () => {
  it('o prazo do ML continua valendo em Aguardando análise e Aguardando guardar (a resposta ao ML só sai no "Guardei")', () => {
    const prazo = new Date('2026-11-13T06:00:00Z');
    for (const status of ['AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR'] as const) {
      expect(selosDaDevolucao({ ...BASE, status, prazoConferenciaCanal: prazo }, AGORA)).toEqual([{ texto: 'Prazo 13/11', tom: 'erro' }]);
    }
  });

  it('decidida e não guardada no mesmo dia: selo vermelho; no dia da decisão, nada', () => {
    const base = { ...BASE, status: 'AGUARDANDO_GUARDAR' as const };
    // Agora: 12/11 09:00 em São Paulo. Decidida às 08:00 do mesmo dia: nada.
    expect(selosDaDevolucao({ ...base, analisadaEm: new Date('2026-11-12T11:00:00Z') }, AGORA)).toEqual([]);
    expect(selosDaDevolucao({ ...base, analisadaEm: new Date('2026-11-11T20:00:00Z') }, AGORA)).toEqual([{ texto: 'Guardar: venceu', tom: 'erro' }]);
    // Fora de Aguardando guardar a data da decisão não gera selo.
    expect(selosDaDevolucao({ ...BASE, status: 'AGUARDANDO_NF', analisadaEm: new Date('2026-11-01T20:00:00Z') }, AGORA)).toEqual([]);
  });
});

describe('selos da NF de devolução (Fase 4)', () => {
  const aguardando = { ...BASE, canal: 'SHOPEE' as const, status: 'AGUARDANDO_NF' as const };

  it('em processamento, rejeitada e autorizada; sem NF ativa, nada', () => {
    expect(selosDaDevolucao({ ...aguardando, situacaoNota: 'PROCESSANDO' }, AGORA)).toEqual([{ texto: 'NF em processamento', tom: 'destaque' }]);
    expect(selosDaDevolucao({ ...aguardando, situacaoNota: 'REJEITADA' }, AGORA)).toEqual([{ texto: 'NF rejeitada', tom: 'erro' }]);
    expect(selosDaDevolucao({ ...aguardando, status: 'CONCLUIDA', situacaoNota: 'AUTORIZADA' }, AGORA)).toEqual([{ texto: 'NF autorizada', tom: 'bom' }]);
    expect(selosDaDevolucao({ ...aguardando, situacaoNota: null }, AGORA)).toEqual([]);
  });
});

it('urgente do ML: o selo "Urgente · até dd/mm" substitui o "Prazo dd/mm" (D7)', () => {
  const base = {
    canal: 'MERCADO_LIVRE' as const,
    status: 'PENDENTE_CHEGADA' as const,
    naoIdentificada: false,
    entregueSegundoCanalEm: null,
    prazoConferenciaCanal: new Date('2026-11-25T15:00:00Z'),
  };
  const agora = new Date('2026-11-18T15:00:00Z');
  expect(selosDaDevolucao(base, agora).map((s) => s.texto)).toEqual(['Prazo 25/11']);
  expect(selosDaDevolucao({ ...base, ml: { urgente: true, afetaReputacao: 'AFETA', ehFull: true } }, agora).map((s) => s.texto)).toEqual([
    'Urgente · até 25/11',
    'Afeta reputação',
    'Full',
  ]);
});
