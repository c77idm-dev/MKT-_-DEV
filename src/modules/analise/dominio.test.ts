import { describe, expect, it } from 'vitest';
import { fotosExigidasNaAnalise, resumoDaDecisao, textoDoTempo, validarDecisao, type EntradaDecisao } from './dominio';

const U1 = '00000000-0000-4000-8000-000000000001';
const U2 = '00000000-0000-4000-8000-000000000002';
const U3 = '00000000-0000-4000-8000-000000000003';
const unidades = [
  { id: U1, ausente: false },
  { id: U2, ausente: false },
  { id: U3, ausente: true },
];

function entrada(m: Partial<EntradaDecisao> = {}): EntradaDecisao {
  return { devolucaoId: 'x', dadosVersao: 1, geral: { destino: 'BOM', motivo: null }, porUnidade: [], observacao: null, ...m };
}

describe('validarDecisao', () => {
  it('Bom para o pacote todo decide toda unidade presente', () => {
    expect(validarDecisao(entrada(), unidades).erros).toEqual([]);
  });

  it('Problema exige motivo, e o motivo não pode ser Ausente', () => {
    expect(validarDecisao(entrada({ geral: { destino: 'PROBLEMA', motivo: null } }), unidades).erros).toEqual(['Escolha o motivo do problema.']);
    expect(validarDecisao(entrada({ geral: { destino: 'PROBLEMA', motivo: 'AUSENTE' } }), unidades).erros).toEqual(['Escolha o motivo do problema.']);
    expect(validarDecisao(entrada({ geral: { destino: 'PROBLEMA', motivo: 'AVARIADO' } }), unidades).erros).toEqual([]);
  });

  it('Bom não leva motivo', () => {
    expect(validarDecisao(entrada({ geral: { destino: 'BOM', motivo: 'USADO' } }), unidades).erros).toEqual(['Estoque Bom não leva motivo.']);
  });

  it('mista: o ajuste por unidade completa ou substitui o geral', () => {
    const mista = entrada({ geral: null, porUnidade: [{ itemId: U1, destino: 'BOM', motivo: null }, { itemId: U2, destino: 'PROBLEMA', motivo: 'USADO' }] });
    expect(validarDecisao(mista, unidades).erros).toEqual([]);
    const ajuste = entrada({ porUnidade: [{ itemId: U2, destino: 'PROBLEMA', motivo: 'COM_DEFEITO' }] });
    expect(validarDecisao(ajuste, unidades).erros).toEqual([]);
  });

  it('toda unidade presente decidida', () => {
    const falta = entrada({ geral: null, porUnidade: [{ itemId: U1, destino: 'BOM', motivo: null }] });
    expect(validarDecisao(falta, unidades).erros).toEqual(['Decida o estoque de todas as unidades.']);
  });

  it('unidade ausente não tem destino; unidade de fora é recusada; repetida também', () => {
    expect(validarDecisao(entrada({ porUnidade: [{ itemId: U3, destino: 'BOM', motivo: null }] }), unidades).erros).toEqual([
      'Unidade ausente não tem estoque.',
    ]);
    expect(validarDecisao(entrada({ porUnidade: [{ itemId: 'outra', destino: 'BOM', motivo: null }] }), unidades).erros).toEqual([
      'Unidade não encontrada nesta devolução.',
    ]);
    const repetida = entrada({ porUnidade: [{ itemId: U1, destino: 'BOM', motivo: null }, { itemId: U1, destino: 'BOM', motivo: null }] });
    expect(validarDecisao(repetida, unidades).erros).toEqual(['Unidade repetida na decisão.']);
  });

  it('todas ausentes: o Gestor só confirma (sem destino)', () => {
    const todas = [{ id: U3, ausente: true }];
    expect(validarDecisao(entrada({ geral: null }), todas).erros).toEqual([]);
    expect(validarDecisao(entrada(), todas).erros).toEqual([]);
  });

  it('observação até 500 caracteres', () => {
    expect(validarDecisao(entrada({ observacao: 'a'.repeat(500) }), unidades).erros).toEqual([]);
    expect(validarDecisao(entrada({ observacao: 'a'.repeat(501) }), unidades).erros).toEqual(['A observação tem no máximo 500 caracteres.']);
  });
});

describe('resumoDaDecisao', () => {
  it('Bom, Problema, Mista ou nada', () => {
    expect(resumoDaDecisao(['BOM', 'BOM', null])).toBe('BOM');
    expect(resumoDaDecisao(['PROBLEMA'])).toBe('PROBLEMA');
    expect(resumoDaDecisao(['BOM', 'PROBLEMA'])).toBe('MISTA');
    expect(resumoDaDecisao([null, null])).toBeNull();
  });
});

describe('fotosExigidasNaAnalise', () => {
  it('as 12, com o Defeito opcional', () => {
    const exigidas = fotosExigidasNaAnalise({ todasAusentes: false });
    expect(exigidas).toHaveLength(11);
    expect(exigidas).not.toContain('PROD_DEFEITO');
  });
  it('pacote todo ausente: só o código de barras é opcional também; produto e etiqueta dispensados', () => {
    expect(fotosExigidasNaAnalise({ todasAusentes: true })).toEqual([]);
  });
});

describe('textoDoTempo', () => {
  it('minutos, horas e dias', () => {
    expect(textoDoTempo(null)).toBe('—');
    expect(textoDoTempo(45 * 60_000)).toBe('45 min');
    expect(textoDoTempo(125 * 60_000)).toBe('2 h 5 min');
    expect(textoDoTempo(120 * 60_000)).toBe('2 h');
    expect(textoDoTempo(26 * 3_600_000)).toBe('1 dia');
    expect(textoDoTempo(80 * 3_600_000)).toBe('3 dias');
  });
});
