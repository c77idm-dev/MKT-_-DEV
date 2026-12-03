import { describe, expect, it } from 'vitest';
import { STATUS_DEVOLUCAO } from '../devolucoes/dominio';
import {
  GRUPOS,
  GRUPO_DA_SITUACAO,
  ROTULO_SITUACAO_PLANILHA,
  SITUACOES_PLANILHA,
  TOM_DA_SITUACAO,
  ehSituacaoPlanilha,
  situacoesDoGrupo,
} from './dominio';

describe('grupos dos cartões (E33)', () => {
  it('toda situação (status da devolução e da retirada) cai em exatamente um grupo, com rótulo e tom', () => {
    expect(SITUACOES_PLANILHA).toHaveLength(STATUS_DEVOLUCAO.length + 2);
    for (const s of SITUACOES_PLANILHA) {
      expect(GRUPOS).toContain(GRUPO_DA_SITUACAO[s]);
      expect(ROTULO_SITUACAO_PLANILHA[s]).toBeTruthy();
      expect(TOM_DA_SITUACAO[s]).toBeTruthy();
    }
    const todas = GRUPOS.flatMap((g) => situacoesDoGrupo(g));
    expect([...todas].sort()).toEqual([...SITUACOES_PLANILHA].sort());
  });

  it('mapeia como documentado', () => {
    expect(situacoesDoGrupo('PENDENTES')).toEqual(['PENDENTE_CHEGADA', 'AGUARDANDO_CONFERENCIA', 'NO_CD_MARKETPLACE']);
    expect(situacoesDoGrupo('EM_ANDAMENTO')).toEqual(['EM_CONFERENCIA', 'AGUARDANDO_NF', 'AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR', 'RF_ABERTA']);
    expect(situacoesDoGrupo('CONCLUIDAS')).toEqual(['CONCLUIDA', 'CANCELADA', 'EXTRAVIADA', 'RF_CONFERIDA']);
  });

  it('reconhece só situações conhecidas', () => {
    expect(ehSituacaoPlanilha('RF_ABERTA')).toBe(true);
    expect(ehSituacaoPlanilha('ABERTA')).toBe(false);
    expect(ehSituacaoPlanilha('constructor')).toBe(false);
  });
});
