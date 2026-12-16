// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PainelSuporteRegistro } from './PainelSuporteRegistro';

const resposta = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });
const pedido = {
  id: 9,
  tipo: 'problema',
  titulo: 'Nota não sai',
  status: 'aberta',
  referencia: 'DEV-000874',
  tela: 'fluxo/devolucoes',
  nao_lidas: 0,
  atualizada_em: '2026-12-15T10:00:00.000Z',
};

describe('PainelSuporteRegistro (extra, E39)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('busca os pedidos do código e mostra a lista e o "Novo pedido sobre DEV-000874"', async () => {
    const fetchMock = vi.fn().mockResolvedValue(resposta(200, { pedidos: [pedido], naoLidas: 0 }));
    vi.stubGlobal('fetch', fetchMock);
    render(<PainelSuporteRegistro codigo="DEV-000874" />);
    expect(await screen.findByRole('link', { name: /Problema · Nota não sai/ })).toBeTruthy();
    expect(fetchMock.mock.calls[0][0]).toBe('/api/suporte/pedidos?referencia=DEV-000874');
    const novo = screen.getByRole('link', { name: 'Novo pedido sobre DEV-000874' });
    const href = new URL(novo.getAttribute('href')!, 'http://x');
    expect(href.pathname).toBe('/suporte/novo');
    expect(href.searchParams.get('referencia')).toBe('DEV-000874');
    expect(href.searchParams.get('de')).toBe(window.location.pathname);
  });

  it('sem pedidos: "Nenhum pedido sobre DEV-000874 ainda."', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(resposta(200, { pedidos: [], naoLidas: 0 })));
    render(<PainelSuporteRegistro codigo="DEV-000874" />);
    expect(await screen.findByText('Nenhum pedido sobre DEV-000874 ainda.')).toBeTruthy();
  });

  it('sem conta do Bitbrain (403): só a mensagem, sem "Novo pedido"', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(resposta(403, { erro: 'Entre pelo Bitbrain para falar com o suporte.' })));
    render(<PainelSuporteRegistro codigo="DEV-000874" />);
    expect((await screen.findByRole('alert')).textContent).toBe('Entre pelo Bitbrain para falar com o suporte.');
    await waitFor(() => expect(screen.queryByRole('link', { name: /Novo pedido/ })).toBeNull());
  });
});
