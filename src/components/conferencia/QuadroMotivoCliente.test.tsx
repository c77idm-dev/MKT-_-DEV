// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { QuadroMotivoCliente, SEM_MOTIVO } from './QuadroMotivoCliente';

afterEach(cleanup);

const quadro = () => screen.getByRole('region', { name: 'Motivo do cliente' });

describe('QuadroMotivoCliente (extra, 11/12)', () => {
  it('sem nada: "O cliente não informou o motivo."', () => {
    render(<QuadroMotivoCliente motivo={{ motivoReclamacao: null, motivoAnotado: null, mensagens: [] }} />);
    expect(quadro().textContent).toContain(SEM_MOTIVO);
    expect(within(quadro()).queryByText(/O que o cliente disse/)).toBeNull();
  });

  it('o motivo do ML, o anotado e as mensagens curtas já abertas, com a data curta', () => {
    render(
      <QuadroMotivoCliente
        motivo={{ motivoReclamacao: 'O produto tem defeito', motivoAnotado: 'Tela trincada', mensagens: [{ texto: 'Não liga.', enviadaEm: '2026-11-17T13:05:00.000Z' }] }}
      />,
    );
    expect(quadro().textContent).toContain('O produto tem defeito');
    expect(quadro().textContent).toContain('Anotado na devolução: Tela trincada');
    expect(quadro().textContent).not.toContain(SEM_MOTIVO);
    const detalhes = quadro().querySelector('details');
    expect(detalhes?.open).toBe(true);
    expect(within(quadro()).getByRole('list', { name: 'Mensagens do cliente na reclamação do ML' }).textContent).toContain('17/11Não liga.');
  });

  it('mensagens longas: recolhidas', () => {
    const mensagens = [1, 2, 3].map((i) => ({ texto: `Mensagem ${i}`, enviadaEm: null }));
    render(<QuadroMotivoCliente motivo={{ motivoReclamacao: 'Defeito', motivoAnotado: null, mensagens }} />);
    expect(quadro().querySelector('details')?.open).toBe(false);
    expect(quadro().textContent).toContain('O que o cliente disse (3 mensagens)');
  });
});
