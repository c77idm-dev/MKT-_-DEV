import { describe, expect, it } from 'vitest';
import { codigoConferido, destinoDepoisDaConferencia, mensagemConferida } from './dominio';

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
