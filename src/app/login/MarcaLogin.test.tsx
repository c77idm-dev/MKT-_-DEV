// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MarcaLogin } from './MarcaLogin';

describe('MarcaLogin: emblema do Bitbrain (extra)', () => {
  it('sem endereço do Bitbrain, a tela fica como sempre foi: nenhum link', () => {
    const { container } = render(<MarcaLogin />);
    expect(screen.queryByRole('link')).toBeNull();
    // Sem o embrulho novo: o primeiro elemento é o próprio emblema das Devoluções, como era.
    expect(container.children).toHaveLength(1);
    expect(container.firstElementChild?.className).toMatch(/size-12/);
    expect(container.firstElementChild?.className).not.toMatch(/relative h-12/);
  });

  it('com endereço, o emblema é um link para o Bitbrain com o nome acessível certo', () => {
    render(<MarcaLogin urlBitbrain="https://app.bitbrain.com.br/entrar-devolucoes?destino=%2Ffluxo" />);
    const link = screen.getByRole('link', { name: 'Entrar pelo Bitbrain' });
    expect(link.getAttribute('href')).toBe('https://app.bitbrain.com.br/entrar-devolucoes?destino=%2Ffluxo');
    expect(link.getAttribute('aria-label')).toBe('Entrar pelo Bitbrain');
  });

  it('o alvo de toque tem 44 px e a animação respeita prefers-reduced-motion', () => {
    render(<MarcaLogin urlBitbrain="https://app.bitbrain.com.br" />);
    const link = screen.getByRole('link', { name: 'Entrar pelo Bitbrain' });
    expect(link.className).toMatch(/size-11/);
    expect(link.className).toMatch(/left-12/); // começa onde acaba o emblema das Devoluções (48 px)
    expect(link.className).toMatch(/outline-hidden/); // anel visível em alto contraste (forced-colors)
    expect(link.innerHTML).toMatch(/motion-reduce:transition-none/);
  });
});
