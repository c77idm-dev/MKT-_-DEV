import { describe, expect, it } from 'vitest';
import {
  inicioDoDiaSP,
  intervaloDoPeriodo,
  lerPeriodo,
  mediaMinutos,
  ordenarNumeros,
  type NumerosOperador,
} from './dominio';

describe('(extra) Operador: regras puras', () => {
  it('inicioDoDiaSP é 00:00 de Brasília (UTC-3) do dia de Brasília', () => {
    expect(inicioDoDiaSP(new Date('2026-12-11T02:30:00Z')).toISOString()).toBe('2026-12-10T03:00:00.000Z');
    expect(inicioDoDiaSP(new Date('2026-12-11T15:00:00Z')).toISOString()).toBe('2026-12-11T03:00:00.000Z');
  });

  it('intervaloDoPeriodo 7d começa 6 dias antes do dia de hoje e termina em agora', () => {
    const agora = new Date('2026-12-11T15:00:00Z');
    const i = intervaloDoPeriodo('7d', agora);
    expect(i.de.toISOString()).toBe('2026-12-05T03:00:00.000Z');
    expect(i.ate.toISOString()).toBe(agora.toISOString());
  });

  it('intervaloDoPeriodo 30d começa 29 dias antes; hoje começa no início do dia', () => {
    const agora = new Date('2026-12-11T15:00:00Z');
    expect(intervaloDoPeriodo('30d', agora).de.toISOString()).toBe('2026-11-12T03:00:00.000Z');
    expect(intervaloDoPeriodo('hoje', agora).de.toISOString()).toBe('2026-12-11T03:00:00.000Z');
  });

  it('lerPeriodo aceita os 3 valores e cai em hoje para o resto', () => {
    expect(lerPeriodo('xyz')).toBe('hoje');
    expect(lerPeriodo('7d')).toBe('7d');
    expect(lerPeriodo('30d')).toBe('30d');
    expect(lerPeriodo('hoje')).toBe('hoje');
  });

  it('mediaMinutos: vazio é null; arredonda para minuto inteiro', () => {
    expect(mediaMinutos([])).toBeNull();
    expect(mediaMinutos([6 * 60000, 9 * 60000])).toBe(8);
  });

  it('ordenarNumeros: mais enviadas primeiro, empate pelo nome', () => {
    const base = (nome: string, enviadas: number): NumerosOperador => ({
      operadorId: nome,
      nome,
      enviadas,
      guardadas: 0,
      minutosMedioConferencia: null,
    });
    const ordenados = ordenarNumeros([base('Zé', 2), base('Ana', 5), base('Bia', 2)]).map((n) => n.nome);
    expect(ordenados).toEqual(['Ana', 'Bia', 'Zé']);
  });
});
