import { describe, expect, it } from 'vitest';
import { atalhoPeriodo, diasDoMes, escolherDia, hojeIso, mesVizinho, nomeDoMes, somarDias } from './calendario';

describe('calendário do período (E33)', () => {
  it('somarDias atravessa mês e ano', () => {
    expect(somarDias('2026-12-30', 3)).toBe('2027-01-02');
    expect(somarDias('2026-03-01', -1)).toBe('2026-02-28');
    expect(somarDias('2028-03-01', -1)).toBe('2028-02-29');
  });

  it('hojeIso usa o dia de São Paulo, não o do servidor', () => {
    // 02:30 UTC de 1/12 ainda é 30/11 em São Paulo (UTC-3).
    expect(hojeIso(new Date('2026-12-01T02:30:00Z'))).toBe('2026-11-30');
    expect(hojeIso(new Date('2026-12-01T12:00:00Z'))).toBe('2026-12-01');
  });

  it('atalhos de 7, 30 e 90 dias contam o dia de hoje', () => {
    expect(atalhoPeriodo('7', '2026-12-10')).toEqual({
      de: '2026-12-04',
      ate: '2026-12-10',
    });
    expect(atalhoPeriodo('30', '2026-12-10')).toEqual({
      de: '2026-11-11',
      ate: '2026-12-10',
    });
    expect(atalhoPeriodo('90', '2026-12-10')).toEqual({
      de: '2026-09-12',
      ate: '2026-12-10',
    });
  });

  it('"Este mês" vai do dia 1 ao último dia', () => {
    expect(atalhoPeriodo('mes', '2026-02-10')).toEqual({
      de: '2026-02-01',
      ate: '2026-02-28',
    });
    expect(atalhoPeriodo('mes', '2026-12-31')).toEqual({
      de: '2026-12-01',
      ate: '2026-12-31',
    });
  });

  it('diasDoMes monta semanas de domingo a sábado, com vazios nas pontas', () => {
    const semanas = diasDoMes(2026, 11); // dezembro de 2026 começa numa terça
    expect(semanas.every((s) => s.length === 7)).toBe(true);
    expect(semanas[0]).toEqual([null, null, '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']);
    expect(semanas.at(-1)?.[4]).toBe('2026-12-31');
    expect(semanas.flat().filter(Boolean)).toHaveLength(31);
  });

  it('mesVizinho vira o ano', () => {
    expect(mesVizinho({ ano: 2026, mes: 11 }, 1)).toEqual({
      ano: 2027,
      mes: 0,
    });
    expect(mesVizinho({ ano: 2026, mes: 0 }, -1)).toEqual({
      ano: 2025,
      mes: 11,
    });
  });

  it('nomeDoMes em português', () => {
    expect(nomeDoMes({ ano: 2026, mes: 2 })).toBe('março de 2026');
  });

  it('escolherDia: primeiro clique começa, segundo fecha, inverte se vier antes, terceiro recomeça', () => {
    expect(escolherDia({}, '2026-11-10')).toEqual({ de: '2026-11-10' });
    expect(escolherDia({ de: '2026-11-10' }, '2026-11-15')).toEqual({
      de: '2026-11-10',
      ate: '2026-11-15',
    });
    expect(escolherDia({ de: '2026-11-10' }, '2026-11-05')).toEqual({
      de: '2026-11-05',
      ate: '2026-11-10',
    });
    expect(escolherDia({ de: '2026-11-10' }, '2026-11-10')).toEqual({
      de: '2026-11-10',
      ate: '2026-11-10',
    });
    expect(escolherDia({ de: '2026-11-10', ate: '2026-11-15' }, '2026-11-20')).toEqual({ de: '2026-11-20' });
  });
});
