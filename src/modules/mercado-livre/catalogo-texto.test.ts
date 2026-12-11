import { describe, expect, it } from 'vitest';
import { textoDaSituacao, textoDoResultado } from './catalogo-texto';

const base = { criados: 12, completados: 3, semSku: 2, erros: 0, ausentes: 0, vinculos: 40, semEanRepetido: 0 };

describe('textos da importação do catálogo (extra)', () => {
  it('o resultado, com o plural', () => {
    expect(textoDoResultado(base)).toBe('12 novos · 3 atualizados · 2 sem SKU · 0 erros');
  });
  it('o singular: 1 novo, 1 atualizado, 1 erro; "sem SKU" não muda; "sumiu" só quando há', () => {
    expect(textoDoResultado({ ...base, criados: 1, completados: 1, semSku: 1, erros: 1, ausentes: 1 })).toBe('1 novo · 1 atualizado · 1 sem SKU · 1 erro · 1 sumiu');
    expect(textoDoResultado({ ...base, ausentes: 4 })).toBe('12 novos · 3 atualizados · 2 sem SKU · 0 erros · 4 sumiram');
  });
  it('as situações', () => {
    const agora = new Date('2026-12-11T17:32:00Z');
    expect(textoDaSituacao({ situacao: null, parada: false, total: null, lidos: 0, mensagem: null, terminadaEm: null })).toBe('Ainda não importado');
    expect(textoDaSituacao({ situacao: 'NA_FILA', parada: false, total: null, lidos: 0, mensagem: null, terminadaEm: null })).toBe('Na fila');
    expect(textoDaSituacao({ situacao: 'RODANDO', parada: false, total: null, lidos: 0, mensagem: null, terminadaEm: null })).toBe('Importando: buscando os anúncios');
    expect(textoDaSituacao({ situacao: 'RODANDO', parada: false, total: 1200, lidos: 340, mensagem: null, terminadaEm: null })).toBe('Importando: 340 de 1.200 anúncios');
    expect(textoDaSituacao({ situacao: 'RODANDO', parada: false, total: 1, lidos: 0, mensagem: null, terminadaEm: null })).toBe('Importando: 0 de 1 anúncio');
    expect(textoDaSituacao({ situacao: 'CONCLUIDA', parada: false, total: 5, lidos: 5, mensagem: null, terminadaEm: agora })).toBe('Concluída em 11/12 às 14:32');
    expect(textoDaSituacao({ situacao: 'ERRO', parada: false, total: null, lidos: 0, mensagem: 'Falhou', terminadaEm: agora })).toBe('Erro: Falhou');
    expect(textoDaSituacao({ situacao: 'RODANDO', parada: true, total: 9, lidos: 1, mensagem: 'A importação parou. Toque em Importar de novo.', terminadaEm: null })).toBe('Erro: A importação parou. Toque em Importar de novo.');
  });
});
