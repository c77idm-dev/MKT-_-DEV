import { describe, expect, it } from 'vitest';
import { avisoSemEntradaBitbrain, ativoSemEntradaBitbrain } from './sem-entrada-bitbrain';

describe('avisoSemEntradaBitbrain (extra, fase 2)', () => {
  it('nenhum: sem aviso', () => {
    expect(avisoSemEntradaBitbrain(0)).toBeNull();
  });
  it('singular e plural', () => {
    expect(avisoSemEntradaBitbrain(1)).toBe('1 usuário ativo ainda não entrou pelo Bitbrain. Confirme que cada um tem conta no Bitbrain com o mesmo e-mail daqui.');
    expect(avisoSemEntradaBitbrain(3)).toBe('3 usuários ativos ainda não entraram pelo Bitbrain. Confirme que cada um tem conta no Bitbrain com o mesmo e-mail daqui.');
  });
});

describe('ativoSemEntradaBitbrain', () => {
  it('só o ativo que nunca entrou pelo Bitbrain, e só com a entrada ligada', () => {
    const u = (ativo: boolean, entra: boolean) => ({ ativo, entraPeloBitbrain: entra });
    expect(ativoSemEntradaBitbrain(true, u(true, false))).toBe(true);
    expect(ativoSemEntradaBitbrain(true, u(true, true))).toBe(false);
    expect(ativoSemEntradaBitbrain(true, u(false, false))).toBe(false);
    expect(ativoSemEntradaBitbrain(false, u(true, false))).toBe(false);
  });
});
