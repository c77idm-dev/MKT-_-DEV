import { describe, expect, it } from 'vitest';
import { STATUS_DEVOLUCAO } from '../devolucoes/dominio';
import {
  DICA_GRUPO,
  GRUPOS,
  GRUPO_DA_SITUACAO,
  GRUPO_NA_URL,
  ROTULO_GRUPO,
  ROTULO_SITUACAO_PLANILHA,
  SITUACOES_PLANILHA,
  TOM_DA_SITUACAO,
  ehSituacaoPlanilha,
  situacoesDoGrupo,
} from './dominio';

describe('grupos dos cartões (E33)', () => {
  it('toda situação (status da devolução e da retirada) cai em exatamente um grupo, com rótulo e tom', () => {
    expect(SITUACOES_PLANILHA).toHaveLength(STATUS_DEVOLUCAO.length + 4);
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
    expect(situacoesDoGrupo('EM_ANDAMENTO')).toEqual(['EM_CONFERENCIA', 'AGUARDANDO_NF', 'AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR', 'RF_ABERTA', 'RF_AGUARDANDO_ANALISE', 'RF_AGUARDANDO_GUARDAR']);
    expect(situacoesDoGrupo('CONCLUIDAS')).toEqual(['CONCLUIDA', 'RF_CONFERIDA']);
    expect(situacoesDoGrupo('CANCELADAS')).toEqual(['CANCELADA', 'EXTRAVIADA']);
  });

  it('(extra, 11/12) cada situação está em um grupo só, e "Canceladas e extraviadas" tem rótulo, endereço e dica próprios', () => {
    for (const s of SITUACOES_PLANILHA) expect(GRUPOS.filter((g) => situacoesDoGrupo(g).includes(s))).toHaveLength(1);
    expect(GRUPOS).toEqual(['PENDENTES', 'EM_ANDAMENTO', 'CONCLUIDAS', 'CANCELADAS']);
    expect(ROTULO_GRUPO.CANCELADAS).toBe('Canceladas e extraviadas');
    expect(GRUPO_NA_URL.CANCELADAS).toBe('canceladas');
    expect(DICA_GRUPO.CONCLUIDAS).toBe('Concluídas e retiradas conferidas');
    expect(new Set(Object.values(GRUPO_NA_URL)).size).toBe(GRUPOS.length);
  });

  it('(extra, E35) as situações novas da retirada: rótulo próprio, grupo "Em andamento"', () => {
    expect(ROTULO_SITUACAO_PLANILHA.RF_AGUARDANDO_ANALISE).toBe('Retirada aguardando o Gestor');
    expect(ROTULO_SITUACAO_PLANILHA.RF_AGUARDANDO_GUARDAR).toBe('Retirada para guardar');
    expect(GRUPO_DA_SITUACAO.RF_AGUARDANDO_ANALISE).toBe('EM_ANDAMENTO');
    expect(GRUPO_DA_SITUACAO.RF_AGUARDANDO_GUARDAR).toBe('EM_ANDAMENTO');
  });

  it('reconhece só situações conhecidas', () => {
    expect(ehSituacaoPlanilha('RF_ABERTA')).toBe(true);
    expect(ehSituacaoPlanilha('ABERTA')).toBe(false);
    expect(ehSituacaoPlanilha('constructor')).toBe(false);
  });
});
