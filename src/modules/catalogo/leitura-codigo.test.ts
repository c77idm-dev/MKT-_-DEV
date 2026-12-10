import { describe, expect, it } from 'vitest';
import { eanLidoDeVerdade, pareceEan, rotuloDoCodigoLido, skuLido, tipoDaLeitura } from './leitura-codigo';

// (extra) Bipar pelo EAN ou pelo SKU: o que `ean_lido` guarda depende de `codigo_lido_tipo`.
describe('leitura-codigo', () => {
  const ean = { eanLido: '7891', codigoLidoTipo: 'EAN' };
  const antiga = { eanLido: '7891', codigoLidoTipo: null };
  const sku = { eanLido: 'FONE-01', codigoLidoTipo: 'SKU' };
  const desconhecido = { eanLido: 'CABO-99', codigoLidoTipo: 'DESCONHECIDO' };
  const nada = { eanLido: null, codigoLidoTipo: null };

  it('linha antiga (sem o tipo) vale EAN; sem leitura não há tipo', () => {
    expect([ean, antiga, sku, desconhecido, nada].map(tipoDaLeitura)).toEqual(['EAN', 'EAN', 'SKU', 'DESCONHECIDO', null]);
    expect(tipoDaLeitura({ eanLido: '7891' })).toBe('EAN');
  });
  it('eanLidoDeVerdade só devolve EAN; skuLido só devolve SKU', () => {
    expect([ean, antiga, sku, desconhecido, nada].map(eanLidoDeVerdade)).toEqual(['7891', '7891', null, null, null]);
    expect([ean, antiga, sku, desconhecido, nada].map(skuLido)).toEqual([null, null, 'FONE-01', null, null]);
  });
  it('só dígitos parece EAN; os rótulos', () => {
    expect([pareceEan('7891000000014'), pareceEan('555'), pareceEan('CABO-99'), pareceEan('78 91'), pareceEan('')]).toEqual([true, true, false, false, false]);
    expect(['EAN', 'SKU', 'DESCONHECIDO', null].map((t) => rotuloDoCodigoLido(t as never))).toEqual(['EAN lido', 'SKU lido', 'Código lido', 'EAN lido']);
  });
});
