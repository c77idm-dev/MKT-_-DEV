import { describe, expect, it } from 'vitest';
import { diasParaSumir, textoDoLimite, mensagemApagada, PRAZO_APAGADAS_DIAS, textoSomeEm } from './dominio';

const DIA = 24 * 60 * 60 * 1000;
const AGORA = new Date('2026-11-27T15:00:00Z');

describe('Apagadas: o prazo de 90 dias (E29)', () => {
  it('o prazo é de 90 dias', () => {
    expect(PRAZO_APAGADAS_DIAS).toBe(90);
  });

  it('conta os dias que faltam, arredondando para cima, e nunca menos de 0', () => {
    expect(diasParaSumir(AGORA, AGORA)).toBe(90);
    expect(diasParaSumir(new Date(AGORA.getTime() - 1), AGORA)).toBe(90);
    expect(diasParaSumir(new Date(AGORA.getTime() - DIA), AGORA)).toBe(89);
    expect(diasParaSumir(new Date(AGORA.getTime() - 89.5 * DIA), AGORA)).toBe(1);
    expect(diasParaSumir(new Date(AGORA.getTime() - 91 * DIA), AGORA)).toBe(0);
  });

  it('o texto da lista e a confirmação depois de apagar', () => {
    expect(textoSomeEm(90)).toBe('Some de vez em 90 dias');
    expect(textoSomeEm(1)).toBe('Some de vez em 1 dia');
    expect(textoSomeEm(0)).toBe('Some de vez hoje');
    expect(mensagemApagada('DEV-000123')).toBe('DEV-000123 apagada. Ela fica em Apagadas por 90 dias.');
  });
});

describe('(revisão da E29) o limite da lista Apagadas', () => {
  it('avisa quando um dos tipos passa do limite (só as mais recentes aparecem); abaixo dele, nada', () => {
    expect(textoDoLimite({ devolucoes: 300, retiradas: 2 }, 300)).toBeNull();
    expect(textoDoLimite({ devolucoes: 412, retiradas: 2 }, 300)).toBe(
      'Mostrando as 300 devoluções apagadas mais recentes de 412. As outras continuam em Apagadas até a tarefa dos 90 dias (extra).',
    );
    expect(textoDoLimite({ devolucoes: 412, retiradas: 301 }, 300)).toBe(
      'Mostrando as 300 devoluções apagadas mais recentes de 412 e as 300 retiradas apagadas mais recentes de 301. As outras continuam em Apagadas até a tarefa dos 90 dias (extra).',
    );
  });
});
