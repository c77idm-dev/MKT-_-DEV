import { describe, expect, it } from 'vitest';
import { mesmoProdutoComV, skuSemV } from './sku-com-v';

describe('SKU com "V" no fim (extra)', () => {
  it('tira o V só do SKU feito de dígitos', () => {
    expect(skuSemV('101308V')).toBe('101308');
    expect(skuSemV(' 101308v ')).toBe('101308');
    expect(skuSemV('101308')).toBe('101308');
    expect(skuSemV('FONE-110V')).toBe('FONE-110V');
    expect(skuSemV('V')).toBe('V');
    expect(skuSemV('101308VV')).toBe('101308VV');
  });

  it('o número e o número com V são o mesmo produto, nos dois sentidos', () => {
    expect(mesmoProdutoComV('101308', '101308V')).toBe(true);
    expect(mesmoProdutoComV('102665v', '102665')).toBe(true);
    expect(mesmoProdutoComV('101308', '101308')).toBe(true);
  });

  it('SKUs diferentes, SKU com letras e SKU vazio não são o mesmo produto', () => {
    expect(mesmoProdutoComV('101308', '101708V')).toBe(false);
    expect(mesmoProdutoComV('FONE-110', 'FONE-110V')).toBe(false);
    expect(mesmoProdutoComV('', '')).toBe(false);
    expect(mesmoProdutoComV('  ', 'V')).toBe(false);
  });
});
