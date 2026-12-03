import { beforeEach, describe, expect, it } from 'vitest';
import { consultaPermitida, zerarLimiteDeConsultas } from './limite-consulta';

describe('consultaPermitida (429 do polling)', () => {
  beforeEach(() => zerarLimiteDeConsultas());

  it('deixa até o limite na janela de um minuto e depois pede para esperar', () => {
    for (let i = 0; i < 3; i += 1) expect(consultaPermitida('u1', 1000 + i, 3)).toEqual({ ok: true });
    expect(consultaPermitida('u1', 2000, 3)).toEqual({ ok: false, esperarSegundos: 59 });
    // Outra pessoa não é afetada.
    expect(consultaPermitida('u2', 2000, 3)).toEqual({ ok: true });
    // Passado um minuto da primeira, volta a deixar.
    expect(consultaPermitida('u1', 61_001, 3)).toEqual({ ok: true });
  });
});
