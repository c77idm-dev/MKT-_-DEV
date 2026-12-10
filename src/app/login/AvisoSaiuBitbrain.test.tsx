// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AvisoSaiuBitbrain, mostrarAvisoBitbrain } from './AvisoSaiuBitbrain';

describe('AvisoSaiuBitbrain (extra)', () => {
  it('mostra o texto e o link Abrir o Bitbrain', () => {
    render(<AvisoSaiuBitbrain urlBitbrain="https://app.bitbrain.com.br" />);
    expect(screen.getByRole('note').textContent).toContain(
      'Você saiu das Devoluções, mas continua logado no Bitbrain neste aparelho. Se outra pessoa vai usar, saia do Bitbrain também.',
    );
    expect(screen.getByRole('link', { name: 'Abrir o Bitbrain' }).getAttribute('href')).toBe('https://app.bitbrain.com.br');
  });

  it('sem endereço do Bitbrain, mostra o texto sem o link', () => {
    render(<AvisoSaiuBitbrain urlBitbrain={null} />);
    expect(screen.getByRole('note')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('só aparece com aviso=bitbrain e a entrada ligada', () => {
    expect(mostrarAvisoBitbrain('bitbrain', true)).toBe(true);
    expect(mostrarAvisoBitbrain('bitbrain', false)).toBe(false);
    expect(mostrarAvisoBitbrain(undefined, true)).toBe(false);
    expect(mostrarAvisoBitbrain('outro', true)).toBe(false);
    expect(mostrarAvisoBitbrain(['bitbrain'], true)).toBe(false);
  });
});
