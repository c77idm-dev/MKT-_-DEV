import { describe, expect, it } from 'vitest';
import { codigoConferido, destinoDepoisDaConferencia, destinoDepoisDeDesistir, mensagemConferida, selosDaBancada, voltarPara } from './dominio';

describe('destinoDepoisDaConferencia (E29, extra)', () => {
  it('o Operador volta à Bancada, com o código para o aviso', () => {
    expect(destinoDepoisDaConferencia('OPERADOR', 'DEV-000123')).toBe('/bancada?conferida=DEV-000123');
  });

  it('o Gestor e o Fiscal continuam indo ao detalhe da devolução', () => {
    expect(destinoDepoisDaConferencia('GESTOR', 'DEV-000123')).toBe('/fluxo/devolucoes/DEV-000123');
    expect(destinoDepoisDaConferencia('FISCAL', 'DEV-000123')).toBe('/fluxo/devolucoes/DEV-000123');
  });
});

describe('aviso da Bancada depois da conferência', () => {
  it('o texto curto: "DEV-… conferida."', () => {
    expect(mensagemConferida('DEV-000123')).toBe('DEV-000123 conferida.');
  });

  it('só aceita um código de devolução vindo da URL (o texto da tela não vem da URL)', () => {
    expect(codigoConferido('DEV-000123')).toBe('DEV-000123');
    expect(codigoConferido(' dev-000123 ')).toBe('DEV-000123');
    expect(codigoConferido('')).toBeNull();
    expect(codigoConferido('RF-000001')).toBeNull();
    expect(codigoConferido('DEV-1 <b>x</b>')).toBeNull();
  });
});

describe('(revisão da E29) a Bancada do Operador', () => {
  it('a fila mostra só o selo "Urgente", sem a data do prazo (decisão de 27/11), e o "Não identificada"; o prazo, o Full e a reputação ficam com o Gestor', () => {
    expect(
      selosDaBancada([
        { texto: 'Não identificada', tom: 'erro' },
        { texto: 'Urgente · até 28/11', tom: 'erro' },
        { texto: 'Afeta reputação', tom: 'atencao' },
        { texto: 'Full', tom: 'destaque' },
        { texto: 'Prazo 29/11', tom: 'erro' },
      ]),
    ).toEqual([
      { texto: 'Não identificada', tom: 'erro' },
      { texto: 'Urgente', tom: 'erro' },
    ]);
  });

  it('"Desistir" da conferência leva o Operador de volta à Bancada; o Gestor e o Fiscal, ao detalhe', () => {
    expect(destinoDepoisDeDesistir('OPERADOR', 'DEV-000123')).toBe('/bancada');
    expect(destinoDepoisDeDesistir('GESTOR', 'DEV-000123')).toBe('/fluxo/devolucoes/DEV-000123');
    expect(destinoDepoisDeDesistir('FISCAL', 'DEV-000123')).toBe('/fluxo/devolucoes/DEV-000123');
  });

  it('o "voltar" de quem não acompanha o quadro (o Operador) é a Bancada, e não uma etapa que ele não abre', () => {
    expect(voltarPara('OPERADOR', { href: '/fluxo/etapa/2', rotulo: 'Pedidos Chegados - Aguardando Conferência' })).toEqual({ href: '/bancada', rotulo: 'Bancada' });
    expect(voltarPara('GESTOR', { href: '/fluxo/etapa/2', rotulo: 'Pedidos Chegados - Aguardando Conferência' })).toEqual({
      href: '/fluxo/etapa/2',
      rotulo: 'Pedidos Chegados - Aguardando Conferência',
    });
  });
});
