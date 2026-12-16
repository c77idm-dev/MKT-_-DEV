// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MeusPedidosSuporte } from './MeusPedidosSuporte';

const resposta = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });
const pedido = {
  id: 3,
  tipo: 'duvida',
  titulo: 'Como exporto?',
  status: 'aberta',
  referencia: null,
  tela: 'suporte',
  nao_lidas: 1,
  atualizada_em: '2026-12-15T10:00:00.000Z',
};

describe('MeusPedidosSuporte (extra, E39)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('busca a lista pela rota e mostra o selo "1 nova"', async () => {
    const fetchMock = vi.fn().mockResolvedValue(resposta(200, { pedidos: [pedido], naoLidas: 1 }));
    vi.stubGlobal('fetch', fetchMock);
    render(<MeusPedidosSuporte />);
    expect(await screen.findByText('1 nova')).toBeTruthy();
    expect(fetchMock.mock.calls[0][0]).toBe('/api/suporte/pedidos');
  });

  it('vazio: "Você ainda não pediu nada ao suporte"', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(resposta(200, { pedidos: [], naoLidas: 0 })));
    render(<MeusPedidosSuporte />);
    expect(await screen.findByText('Você ainda não pediu nada ao suporte')).toBeTruthy();
  });

  it('Bitbrain fora do ar: a mensagem num alerta', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(resposta(502, { erro: 'O suporte não respondeu. Tente de novo em instantes.' })));
    render(<MeusPedidosSuporte />);
    expect((await screen.findByRole('alert')).textContent).toBe('O suporte não respondeu. Tente de novo em instantes.');
  });
});
