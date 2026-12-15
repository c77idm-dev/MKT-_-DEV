// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));

import { AtualizarSozinho } from './AtualizarSozinho';

function visibilidade(valor: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { value: valor, configurable: true });
}

describe('AtualizarSozinho', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-11T12:00:00Z'));
    refresh.mockClear();
    visibilidade('visible');
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  const geradoEm = () => new Date().toISOString();

  it('atualiza depois de 20 s com a aba visível', () => {
    render(<AtualizarSozinho geradoEm={geradoEm()} />);
    act(() => { vi.advanceTimersByTime(20000); });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('não atualiza com a aba escondida', () => {
    visibilidade('hidden');
    render(<AtualizarSozinho geradoEm={geradoEm()} />);
    act(() => { vi.advanceTimersByTime(20000); });
    expect(refresh).not.toHaveBeenCalled();
  });

  it('não atualiza com um campo em foco', () => {
    render(
      <div>
        <input aria-label="busca" />
        <AtualizarSozinho geradoEm={geradoEm()} />
      </div>,
    );
    screen.getByLabelText('busca').focus();
    act(() => { vi.advanceTimersByTime(20000); });
    expect(refresh).not.toHaveBeenCalled();
  });

  it('atualiza ao voltar para a aba', () => {
    visibilidade('hidden');
    render(<AtualizarSozinho geradoEm={geradoEm()} />);
    visibilidade('visible');
    act(() => { fireEvent(document, new Event('visibilitychange')); });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('mostra há quanto tempo foi atualizado', () => {
    render(<AtualizarSozinho geradoEm={geradoEm()} />);
    expect(screen.getByText('atualizado há 0 s')).toBeTruthy();
    act(() => { vi.advanceTimersByTime(5000); });
    expect(screen.getByText('atualizado há 5 s')).toBeTruthy();
  });

  it('passa para minutos depois de 59 s', () => {
    render(<AtualizarSozinho geradoEm={geradoEm()} intervaloMs={600000} />);
    act(() => { vi.advanceTimersByTime(125000); });
    expect(screen.getByText('atualizado há 2 min')).toBeTruthy();
  });
});
