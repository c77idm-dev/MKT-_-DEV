import { describe, expect, it } from 'vitest';
import { rotuloDoItemRetirada } from './rotuloItem';

describe('rotuloDoItemRetirada', () => {
  it('usa o SKU do cadastro, ou a descrição do item sem cadastro', () => {
    expect(rotuloDoItemRetirada(2, { sku: '123', descricao: 'Fone' })).toBe('Item 2 (SKU 123)');
    expect(rotuloDoItemRetirada(1, { sku: null, descricao: ' Fone sem caixa ' })).toBe('Item 1 (Fone sem caixa)');
    expect(rotuloDoItemRetirada(3, { sku: null, descricao: '' })).toBe('Item 3 (sem descrição)');
  });
});
