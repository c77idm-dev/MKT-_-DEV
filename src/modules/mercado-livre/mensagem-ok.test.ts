import { describe, expect, it } from 'vitest';
import { mensagemContaErrada, mensagemOkConexao } from './mensagem-ok';

describe('mensagemContaErrada (extra)', () => {
  it('diz qual conta o Gestor queria ligar e com qual vendedor ele entrou', () => {
    expect(mensagemContaErrada('MEGADINO 2', '222')).toBe(
      'Você entrou no Mercado Livre com outra conta (vendedor 222). Para ligar a MEGADINO 2, saia do Mercado Livre neste navegador, entre com a conta dela e tente de novo.',
    );
  });
});

describe('mensagemOkConexao (?ok= da tela do Mercado Livre)', () => {
  it('devolve o texto das chaves conhecidas', () => {
    expect(mensagemOkConexao('conectada')).toBe('Conta do Mercado Livre conectada.');
    expect(mensagemOkConexao('conectada_direta')).toBe('Conta ligada direto no Mercado Livre. A primeira leitura já foi pedida.');
    expect(mensagemOkConexao('desconectada')).toBe('Conta do Mercado Livre desconectada.');
  });
  it('ignora chaves desconhecidas e as herdadas do protótipo', () => {
    for (const chave of ['', 'xyz', 'constructor', 'toString', '__proto__', 'hasOwnProperty']) {
      expect(mensagemOkConexao(chave)).toBeNull();
    }
  });
});
