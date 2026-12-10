// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./acoes', () => ({
  alterarPerfilAcao: vi.fn(async () => ({ erro: null, ok: 'perfil' })),
  definirAtivoAcao: vi.fn(async () => ({ erro: null, ok: 'desativado' })),
  desligarDoBitbrainAcao: vi.fn(async () => ({ erro: null, ok: 'desligado' })),
}));

import { AcoesUsuario } from './AcoesUsuario';

afterEach(cleanup);

const base = { id: 'u1', nome: 'Carla', perfil: 'OPERADOR' as const, ativo: true };

describe('AcoesUsuario: Desligar do Bitbrain (extra)', () => {
  it('só aparece quando o usuário entra pelo Bitbrain', () => {
    render(<AcoesUsuario usuario={base} />);
    expect(screen.queryByRole('button', { name: /Bitbrain/ })).toBeNull();
    cleanup();
    render(<AcoesUsuario usuario={{ ...base, entraPeloBitbrain: true }} />);
    expect(screen.getByRole('button', { name: 'Desligar do Bitbrain: Carla' })).toBeTruthy();
  });

  it('o primeiro toque só pede confirmação; o segundo envia', async () => {
    const { desligarDoBitbrainAcao } = await import('./acoes');
    render(<AcoesUsuario usuario={{ ...base, entraPeloBitbrain: true }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Desligar do Bitbrain: Carla' }));
    expect(desligarDoBitbrainAcao).not.toHaveBeenCalled();
    const confirmar = screen.getByRole('button', { name: 'Confirmar: desligar Carla do Bitbrain' });
    expect(confirmar.textContent).toBe('Toque de novo para desligar Carla do Bitbrain');
  });
});
