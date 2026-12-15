// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { PedidoResumo } from '@/modules/suporte/contrato';
import { ListaPedidosSuporte, quandoMudou } from './ListaPedidosSuporte';

const pedido = (extra: Partial<PedidoResumo> = {}): PedidoResumo => ({
  id: 7,
  tipo: 'melhoria',
  titulo: 'Botão de filtrar por data',
  status: 'andamento',
  referencia: 'DEV-000874',
  tela: 'fluxo/devolucoes',
  nao_lidas: 1,
  atualizada_em: '2026-12-15T10:00:00.000Z',
  ...extra,
});

describe('ListaPedidosSuporte (extra, E39)', () => {
  it('mostra tipo, título, "Em andamento", o código e o selo "1 nova", com link para a conversa', () => {
    render(<ListaPedidosSuporte pedidos={[pedido()]} />);
    const link = screen.getByRole('link', { name: /Melhoria · Botão de filtrar por data/ });
    expect(link.getAttribute('href')).toBe('/suporte/7');
    expect(link.textContent).toContain('Em andamento');
    expect(link.textContent).toContain('DEV-000874');
    expect(screen.getByText('1 nova')).toBeTruthy();
  });

  it('plural "2 novas"; sem selo quando não há novas', () => {
    render(<ListaPedidosSuporte pedidos={[pedido({ nao_lidas: 2 }), pedido({ id: 8, nao_lidas: 0, status: 'resolvida' })]} />);
    expect(screen.getByText('2 novas')).toBeTruthy();
    expect(screen.getAllByText(/novas?$/)).toHaveLength(1);
    expect(screen.getByText('Resolvido')).toBeTruthy();
  });

  it('vazio: "Você ainda não pediu nada ao suporte"', () => {
    render(<ListaPedidosSuporte pedidos={[]} />);
    expect(screen.getByText('Você ainda não pediu nada ao suporte')).toBeTruthy();
  });

  it('vazio na aba de um registro fala do código', () => {
    render(<ListaPedidosSuporte pedidos={[]} referencia="RF-000013" />);
    expect(screen.getByText('Nenhum pedido sobre RF-000013 ainda.')).toBeTruthy();
  });
});

describe('quandoMudou', () => {
  const agora = new Date('2026-12-15T12:00:00.000Z').getTime();
  it('minutos, horas e data', () => {
    expect(quandoMudou('2026-12-15T11:59:40.000Z', agora)).toBe('agora');
    expect(quandoMudou('2026-12-15T11:55:00.000Z', agora)).toBe('há 5 min');
    expect(quandoMudou('2026-12-15T10:00:00.000Z', agora)).toBe('há 2 h');
    expect(quandoMudou('2026-12-12T10:00:00.000Z', agora)).toBe('12/12');
  });
});
