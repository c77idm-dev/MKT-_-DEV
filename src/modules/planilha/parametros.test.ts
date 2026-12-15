import { describe, expect, it } from 'vitest';
import { contarFiltros, lerParametrosPlanilha, urlPlanilha, urlSemVisao } from './parametros';

describe('lerParametrosPlanilha (E33)', () => {
  it('sem nada na URL: padrões', () => {
    expect(lerParametrosPlanilha({})).toEqual({
      ordem: 'data_desc',
      pagina: 1,
      porPagina: 15,
    });
  });

  it('aceita os valores válidos', () => {
    const p = lerParametrosPlanilha({
      grupo: 'andamento',
      q: '  DEV-000012 ',
      tipo: 'retirada',
      canal: 'SHOPEE',
      etapa: '3',
      status: 'RF_ABERTA',
      reputacao: '1',
      de: '2026-11-01',
      ate: '2026-11-30',
      ordem: 'data_asc',
      pagina: '4',
      por_pagina: '50',
    });
    expect(p).toEqual({
      grupo: 'EM_ANDAMENTO',
      q: 'DEV-000012',
      tipo: 'RETIRADA_FULL',
      canal: 'SHOPEE',
      etapa: 3,
      status: 'RF_ABERTA',
      reputacao: true,
      de: '2026-11-01',
      ate: '2026-11-30',
      ordem: 'data_asc',
      pagina: 4,
      porPagina: 50,
    });
  });

  it('descarta valores inválidos em vez de falhar', () => {
    const p = lerParametrosPlanilha({
      grupo: 'x',
      tipo: 'outro',
      canal: 'ORKUT',
      etapa: '9',
      status: 'constructor',
      reputacao: '0',
      de: '2026-02-31',
      ate: 'ontem',
      ordem: 'preco',
      pagina: '-3',
      por_pagina: '1000',
    });
    expect(p).toEqual({ ordem: 'data_desc', pagina: 1, porPagina: 15 });
  });

  it('limita o tamanho da busca, a página e usa o primeiro valor de listas', () => {
    const p = lerParametrosPlanilha({
      q: 'a'.repeat(500),
      pagina: '999999999',
      canal: ['AMAZON', 'SHEIN'],
    });
    expect(p.q).toHaveLength(100);
    expect(p.pagina).toBe(10_000);
    expect(p.canal).toBe('AMAZON');
  });

  it('busca só de espaços é ignorada', () => {
    expect(lerParametrosPlanilha({ q: '   ' }).q).toBeUndefined();
  });

  it('(E34) remove caracteres de controle da busca (o NUL derrubava a consulta no Postgres)', () => {
    const nul = String.fromCharCode(0);
    expect(lerParametrosPlanilha({ q: `DEV${nul}-1${String.fromCharCode(31)}${String.fromCharCode(127)}` }).q).toBe('DEV-1');
    expect(lerParametrosPlanilha({ q: nul }).q).toBeUndefined();
  });

  it('troca início e fim quando vêm invertidos', () => {
    const p = lerParametrosPlanilha({ de: '2026-12-10', ate: '2026-12-01' });
    expect([p.de, p.ate]).toEqual(['2026-12-01', '2026-12-10']);
  });

  it('(extra, 11/12) o Quadro saiu: ?visao= vai para o mesmo endereço sem ele, com os filtros intactos', () => {
    expect(urlSemVisao({})).toBeNull();
    expect(urlSemVisao({ q: 'abc' })).toBeNull();
    expect(urlSemVisao({ visao: 'quadro' })).toBe('/fluxo');
    expect(urlSemVisao({ visao: 'planilha' })).toBe('/fluxo');
    expect(urlSemVisao({ q: 'abc', tipo: 'retirada', visao: 'quadro' })).toBe('/fluxo?q=abc&tipo=retirada');
    expect(urlSemVisao({ visao: ['quadro', 'x'], empresa: 'e1', etapa: ['2', '3'] })).toBe('/fluxo?empresa=e1&etapa=2&etapa=3');
  });
});

describe('urlPlanilha e contarFiltros (E33)', () => {
  const base = lerParametrosPlanilha({
    q: 'abc',
    tipo: 'devolucao',
    pagina: '3',
  });

  it('omite os padrões e volta à página 1 ao mudar um filtro', () => {
    expect(urlPlanilha(base, { canal: 'AMAZON' })).toBe('/fluxo?q=abc&tipo=devolucao&canal=AMAZON');
    expect(urlPlanilha(lerParametrosPlanilha({}), {})).toBe('/fluxo');
  });

  it('mudar só a página mantém o resto; null limpa', () => {
    expect(urlPlanilha(base, { pagina: 4 })).toBe('/fluxo?q=abc&tipo=devolucao&pagina=4');
    expect(urlPlanilha(base, { q: null, tipo: null })).toBe('/fluxo');
  });

  it('codifica o texto da busca', () => {
    expect(urlPlanilha(base, { q: 'a&b=c' })).toContain('q=a%26b%3Dc');
  });

  it('o contador de filtros soma tipo, canal, etapa, status e reputação (não busca, período, grupo)', () => {
    expect(contarFiltros(lerParametrosPlanilha({ q: 'x', grupo: 'pendentes', de: '2026-11-01' }))).toBe(0);
    expect(
      contarFiltros(
        lerParametrosPlanilha({
          tipo: 'retirada',
          canal: 'MAGALU',
          etapa: '2',
          status: 'CONCLUIDA',
          reputacao: '1',
        }),
      ),
    ).toBe(5);
  });
});
