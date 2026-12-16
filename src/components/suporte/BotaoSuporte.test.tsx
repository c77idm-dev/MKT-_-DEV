// @vitest-environment jsdom
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BotaoSuporte } from './BotaoSuporte';

let caminho = '/suporte';
vi.mock('next/navigation', () => ({ usePathname: () => caminho }));

const resposta = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });

describe('BotaoSuporte (extra, E39)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    caminho = '/suporte';
  });

  it('com 2 não lidas: número e rótulo "Suporte, 2 respostas novas"; leva a /suporte', async () => {
    const fetchMock = vi.fn().mockResolvedValue(resposta(200, { naoLidas: 2 }));
    vi.stubGlobal('fetch', fetchMock);
    render(<BotaoSuporte />);
    const link = await screen.findByRole('link', { name: 'Suporte, 2 respostas novas' });
    expect(link.getAttribute('href')).toBe('/suporte');
    expect(link.textContent).toContain('2');
    expect(fetchMock.mock.calls[0][0]).toBe('/api/suporte/pedidos?so=contador');
  });

  it('singular: "Suporte, 1 resposta nova"', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(resposta(200, { naoLidas: 1 })));
    render(<BotaoSuporte />);
    expect(await screen.findByRole('link', { name: 'Suporte, 1 resposta nova' })).toBeTruthy();
  });

  it('fetch rejeitado: só "Suporte", sem número e sem alerta', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('rede'));
    vi.stubGlobal('fetch', fetchMock);
    render(<BotaoSuporte />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.getByRole('link', { name: 'Suporte' })).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('403 (sem conta do Bitbrain): só "Suporte"', async () => {
    const fetchMock = vi.fn().mockResolvedValue(resposta(403, { erro: 'Entre pelo Bitbrain para falar com o suporte.' }));
    vi.stubGlobal('fetch', fetchMock);
    render(<BotaoSuporte />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(screen.getByRole('link', { name: 'Suporte' })).toBeTruthy();
  });

  it('fora do suporte, leva a tela de origem junto (o pedido chega ao kanban com a tela certa)', async () => {
    caminho = '/fluxo/retiradas-full/RF-13';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(resposta(200, { naoLidas: 0 })));
    render(<BotaoSuporte />);
    expect(screen.getByRole('link', { name: 'Suporte' }).getAttribute('href')).toBe('/suporte?de=%2Ffluxo%2Fretiradas-full%2FRF-13');
  });

  it('dentro do suporte, leva só a /suporte', async () => {
    caminho = '/suporte/7';
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(resposta(200, { naoLidas: 0 })));
    render(<BotaoSuporte />);
    expect(screen.getByRole('link', { name: 'Suporte' }).getAttribute('href')).toBe('/suporte');
  });

  it('ao trocar de tela (por exemplo, depois de ler a resposta), consulta o número de novo', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(resposta(200, { naoLidas: 1 })).mockResolvedValueOnce(resposta(200, { naoLidas: 0 }));
    vi.stubGlobal('fetch', fetchMock);
    caminho = '/suporte/7';
    const { rerender } = render(<BotaoSuporte />);
    await screen.findByRole('link', { name: 'Suporte, 1 resposta nova' });
    caminho = '/suporte';
    rerender(<BotaoSuporte />);
    expect(await screen.findByRole('link', { name: 'Suporte' })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
