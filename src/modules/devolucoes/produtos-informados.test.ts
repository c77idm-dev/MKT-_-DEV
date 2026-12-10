import { describe, expect, it } from 'vitest';
import { LIMITE_UNIDADES_DEVOLUCAO } from './dominio';
import { skuSemCadastro, validarProdutosInformados } from './produtos-informados';

const item = (ean: string, quantidade: string | number) => ({ ean, quantidade });

describe('validarProdutosInformados (E32)', () => {
  it('limpa o EAN (sem espaços, maiúsculas) e soma o mesmo EAN', () => {
    expect(validarProdutosInformados([item(' 789 1 ', '2'), item('abc', 1), item('7891', '3')])).toEqual([
      { ean: '7891', quantidade: 5 },
      { ean: 'ABC', quantidade: 1 },
    ]);
  });

  it('exige ao menos um produto', () => {
    expect(() => validarProdutosInformados([])).toThrow('Informe pelo menos um produto');
  });

  it.each(['0', '100', '-1', '1.5', 'a', ''])('recusa a quantidade %j', (q) => {
    expect(() => validarProdutosInformados([item('7891', q)])).toThrow('use um número de 1 a 99');
  });

  it('aceita 1 e 99; a soma do mesmo EAN também não passa de 99', () => {
    expect(validarProdutosInformados([item('7891', 1), item('7892', 99)])).toHaveLength(2);
    expect(() => validarProdutosInformados([item('7891', 60), item('7891', 60)])).toThrow('use um número de 1 a 99');
  });

  it('recusa EAN vazio ou com mais de 50 caracteres e o total acima do limite de unidades', () => {
    expect(() => validarProdutosInformados([item('  ', 1)])).toThrow('até 50 caracteres');
    expect(() => validarProdutosInformados([item('1'.repeat(51), 1)])).toThrow('até 50 caracteres');
    const muitos = Array.from({ length: Math.ceil(LIMITE_UNIDADES_DEVOLUCAO / 99) + 1 }, (_, i) => item(`78${i}`, 99));
    expect(() => validarProdutosInformados(muitos)).toThrow('no máximo');
  });

  it('o SKU sem cadastro é o EAN lido', () => {
    expect(skuSemCadastro('7890')).toBe('EAN 7890');
  });
});

// (extra) Bipar pelo EAN ou pelo SKU: a escolha do produto vai junto da linha e entra na soma.
describe('validarProdutosInformados com a escolha do produto (extra)', () => {
  it('guarda o produto escolhido; o mesmo código com escolhas diferentes não soma junto', () => {
    expect(
      validarProdutosInformados([
        { ean: 'dup-1', quantidade: 1, produtoEscolhidoId: 'A' },
        { ean: ' DUP-1 ', quantidade: 2, produtoEscolhidoId: 'A' },
        { ean: 'DUP-1', quantidade: 1, produtoEscolhidoId: 'B' },
        { ean: '7891', quantidade: 1, produtoEscolhidoId: '' },
      ]),
    ).toEqual([
      { ean: 'DUP-1', quantidade: 3, produtoEscolhidoId: 'A' },
      { ean: 'DUP-1', quantidade: 1, produtoEscolhidoId: 'B' },
      { ean: '7891', quantidade: 1 },
    ]);
  });
});
