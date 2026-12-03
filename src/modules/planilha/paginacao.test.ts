import { describe, expect, it } from 'vitest';
import { paginasVisiveis, textoDaFaixa } from './paginacao';

describe('paginação da planilha (E33)', () => {
  it('texto da faixa', () => {
    expect(textoDaFaixa(1, 15, 120)).toBe('1-15 de 120 registros');
    expect(textoDaFaixa(2, 15, 17)).toBe('16-17 de 17 registros');
    expect(textoDaFaixa(1, 15, 1)).toBe('1-1 de 1 registro');
    expect(textoDaFaixa(1, 15, 0)).toBe('0 registros');
  });

  it('páginas visíveis com saltos', () => {
    expect(paginasVisiveis(1, 1)).toEqual([1]);
    expect(paginasVisiveis(1, 3)).toEqual([1, 2, 3]);
    expect(paginasVisiveis(1, 20)).toEqual([1, 2, 3, null, 20]);
    expect(paginasVisiveis(10, 20)).toEqual([1, null, 8, 9, 10, 11, 12, null, 20]);
    expect(paginasVisiveis(20, 20)).toEqual([1, null, 18, 19, 20]);
  });
});
