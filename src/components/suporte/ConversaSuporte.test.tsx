// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversaSuporte as Conversa } from '@/modules/suporte/contrato';
import { ConversaSuporte } from './ConversaSuporte';

vi.mock('@/components/midia/comprimirFoto', () => ({ comprimirFoto: vi.fn(async (b: Blob) => b) }));

const resposta = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });

const conversa = (status: Conversa['pedido']['status'] = 'andamento'): Conversa => ({
  pedido: { id: 7, tipo: 'problema', titulo: 'Foto não abre', status, referencia: null, tela: null, nao_lidas: 0, atualizada_em: '2026-12-15T10:00:00.000Z' },
  mensagens: [
    { id: 1, autor: 'usuario', texto: 'A foto não abre', criada_em: '2026-12-15T09:00:00.000Z', anexos: [] },
    {
      id: 2,
      autor: 'suporte',
      texto: 'Veja o relatório',
      criada_em: '2026-12-15T09:30:00.000Z',
      anexos: [
        { id: 3, nome: 'relatorio.pdf', tipo: 'application/pdf', tamanho: 1_258_291 },
        { id: 4, nome: 'video.mp4', tipo: 'video/mp4', tamanho: 10 },
      ],
    },
    { id: 3, autor: 'sistema', texto: 'Pedido em andamento', criada_em: '2026-12-15T09:31:00.000Z', anexos: [] },
  ],
});

describe('ConversaSuporte (extra, E39)', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('balões: a equipe aparece como "Suporte"; PDF vira "Baixar"; tipo fora da lista fica no Bitbrain', async () => {
    fetchMock.mockResolvedValue(resposta(200, conversa()));
    render(<ConversaSuporte pedidoId={7} />);
    expect(await screen.findByText('A foto não abre')).toBeTruthy();
    expect(screen.getByText('Suporte')).toBeTruthy();
    expect(screen.getByText('Pedido em andamento')).toBeTruthy();
    const baixar = screen.getByRole('link', { name: 'Baixar relatorio.pdf (PDF, 1,2 MB)' });
    expect(baixar.getAttribute('href')).toBe('/api/suporte/anexos/3');
    expect(screen.getByText('Anexo disponível só no Bitbrain')).toBeTruthy();
    expect(fetchMock.mock.calls[0][0]).toBe('/api/suporte/pedidos/7/mensagens');
  });

  it('pedido resolvido: sem campo, com o aviso', async () => {
    fetchMock.mockResolvedValue(resposta(200, conversa('resolvida')));
    render(<ConversaSuporte pedidoId={7} />);
    expect(await screen.findByText('Pedido resolvido. Se precisar, abra um novo.')).toBeTruthy();
    expect(screen.queryByLabelText('Sua mensagem')).toBeNull();
  });

  it('409 ao responder: o campo vira o aviso de resolvido e o rascunho fica visível para copiar', async () => {
    fetchMock.mockResolvedValueOnce(resposta(200, conversa())).mockResolvedValueOnce(resposta(409, { erro: 'Pedido resolvido. Se precisar, abra um novo.' }));
    render(<ConversaSuporte pedidoId={7} />);
    fireEvent.change(await screen.findByLabelText('Sua mensagem'), { target: { value: 'Ainda não abre' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect(await screen.findByText('Pedido resolvido. Se precisar, abra um novo.')).toBeTruthy();
    expect(screen.queryByLabelText('Sua mensagem')).toBeNull();
    expect((screen.getByLabelText('Seu texto que não foi enviado') as HTMLTextAreaElement).value).toBe('Ainda não abre');
  });

  it('erro ao responder: a mensagem aparece e o texto fica no campo; sucesso consulta de novo', async () => {
    fetchMock
      .mockResolvedValueOnce(resposta(200, conversa()))
      .mockResolvedValueOnce(resposta(429, { erro: 'Muitos envios. Espere um minuto.' }))
      .mockResolvedValueOnce(resposta(201, {}))
      .mockResolvedValueOnce(resposta(200, conversa()));
    render(<ConversaSuporte pedidoId={7} />);
    const campo = (await screen.findByLabelText('Sua mensagem')) as HTMLTextAreaElement;
    fireEvent.change(campo, { target: { value: 'Ainda não abre' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Muitos envios. Espere um minuto.');
    expect(campo.value).toBe('Ainda não abre');
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4));
    await waitFor(() => expect(campo.value).toBe(''));
  });
});
