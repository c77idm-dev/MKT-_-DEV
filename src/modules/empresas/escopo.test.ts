import { describe, expect, it } from 'vitest';
import { sqlDevolucaoNoEscopo, sqlRetiradaNoEscopo } from './escopo';

describe('sqlDevolucaoNoEscopo', () => {
  it('gera o filtro parametrizado (nunca interpola valor)', () => {
    expect(sqlDevolucaoNoEscopo('d', '$2')).toBe('("d"."apagada_em" is null and "d"."empresa_id" = $2::uuid)');
  });
  it('no balde inclui o registro ainda sem empresa', () => {
    expect(sqlDevolucaoNoEscopo('dv', '$1', true)).toContain('"dv"."empresa_id" is null');
    expect(sqlRetiradaNoEscopo('r', '$1', true)).toContain('"r"."empresa_id" is null');
  });
  it.each(["d; drop table x", 'D', '1a', 'd"', "d' or '1'='1", ''])('recusa alias %j', (alias) => {
    expect(() => sqlDevolucaoNoEscopo(alias, '$1')).toThrow(/Alias/);
    expect(() => sqlRetiradaNoEscopo(alias, '$1')).toThrow(/Alias/);
  });
  it.each(['1', '$0', "$1; select 1", "'x'", '$', 'abc'])('recusa parâmetro %j', (p) => {
    expect(() => sqlDevolucaoNoEscopo('d', p)).toThrow(/Parâmetro/);
  });
});
