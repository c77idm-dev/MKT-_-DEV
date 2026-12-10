// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const estado = vi.hoisted(() => ({ segredo: '', entradaUrl: '', chave: false }));
vi.mock('@/modules/auth/config-bitbrain', async (original) => ({
  ...(await original<typeof import('@/modules/auth/config-bitbrain')>()),
  configEntradaBitbrain: () => ({ segredo: estado.segredo, entradaUrl: estado.entradaUrl, consultaUrl: '', consultaToken: '', chaveSoBitbrain: estado.chave }),
}));

import { AvisoEntrada } from './AvisoEntrada';

const SEGREDO = 's'.repeat(32);
beforeEach(() => {
  estado.segredo = SEGREDO;
  estado.entradaUrl = 'https://app.bitbrain.com.br/devolucoes/entrar';
  estado.chave = false;
});

describe('AvisoEntrada: botão de volta (extra)', () => {
  it('entrada ligada e com endereço: Voltar ao Bitbrain', () => {
    render(<AvisoEntrada titulo="T" texto="x" />);
    expect(screen.getByRole('link', { name: 'Voltar ao Bitbrain' }).getAttribute('href')).toBe('https://app.bitbrain.com.br/devolucoes/entrar');
    expect(screen.queryByRole('link', { name: 'Ir para o login' })).toBeNull();
  });

  it('entrada desligada (sem segredo), mesmo com o endereço preenchido: Ir para o login', () => {
    estado.segredo = '';
    render(<AvisoEntrada titulo="T" texto="x" />);
    expect(screen.queryByRole('link', { name: 'Voltar ao Bitbrain' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Ir para o login' }).getAttribute('href')).toBe('/login');
  });

  it('ligada, mas sem endereço: Ir para o login', () => {
    estado.entradaUrl = '';
    render(<AvisoEntrada titulo="T" texto="x" />);
    expect(screen.getByRole('link', { name: 'Ir para o login' })).toBeTruthy();
  });

  it('só pelo Bitbrain (fase 2): o botão é sempre Voltar ao Bitbrain, nunca o login', () => {
    estado.chave = true;
    render(<AvisoEntrada titulo="T" texto="x" />);
    expect(screen.getByRole('link', { name: 'Voltar ao Bitbrain' }).getAttribute('href')).toBe('https://app.bitbrain.com.br/devolucoes/entrar');
    expect(screen.queryByRole('link', { name: 'Ir para o login' })).toBeNull();
  });
});
