// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { comprimirFoto } from '@/components/midia/comprimirFoto';
import { FormularioPedidoSuporte } from './FormularioPedidoSuporte';

const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));
vi.mock('@/components/midia/comprimirFoto', () => ({ comprimirFoto: vi.fn(async (b: Blob) => b) }));

const resposta = (status: number, corpo: unknown) => new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });

describe('FormularioPedidoSuporte (extra, E39)', () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    push.mockReset();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('mostra o aviso de dados de cliente e a linha "Sobre DEV-000874"', () => {
    render(<FormularioPedidoSuporte referencia="DEV-000874" de="/fluxo/devolucoes/DEV-000874" />);
    expect(screen.getByText('Não mande dados de cliente (nome, CPF, endereço, telefone). Se mandar print, corte essas partes.')).toBeTruthy();
    expect(screen.getByText('Sobre DEV-000874')).toBeTruthy();
  });

  it('sem tipo não envia e mostra "Escolha o tipo"', async () => {
    render(<FormularioPedidoSuporte referencia={null} de="/suporte" />);
    fireEvent.change(screen.getByLabelText('Seu pedido'), { target: { value: 'O filtro não funciona' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Escolha o tipo');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('429: a mensagem aparece e o texto continua no campo', async () => {
    fetchMock.mockResolvedValue(resposta(429, { erro: 'Muitos envios. Espere um minuto.' }));
    render(<FormularioPedidoSuporte referencia={null} de="/suporte" />);
    fireEvent.click(screen.getByRole('radio', { name: 'Problema' }));
    fireEvent.change(screen.getByLabelText('Seu pedido'), { target: { value: 'O filtro não funciona' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Muitos envios. Espere um minuto.');
    expect((screen.getByLabelText('Seu pedido') as HTMLTextAreaElement).value).toBe('O filtro não funciona');
    expect(push).not.toHaveBeenCalled();
  });

  it('envia tipo, texto, referência e origem; com 201 vai para a conversa', async () => {
    fetchMock.mockResolvedValue(resposta(201, { pedidoId: 12 }));
    render(<FormularioPedidoSuporte referencia="DEV-000874" de="/fluxo/devolucoes/DEV-000874" />);
    fireEvent.click(screen.getByRole('radio', { name: 'Melhoria' }));
    fireEvent.change(screen.getByLabelText('Seu pedido'), { target: { value: 'Filtrar por data' } });
    expect(screen.getByText('16/4000')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/suporte/12'));
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/suporte/pedidos');
    const corpo = init.body as FormData;
    expect([corpo.get('tipo'), corpo.get('texto'), corpo.get('referencia'), corpo.get('de')]).toEqual([
      'melhoria',
      'Filtrar por data',
      'DEV-000874',
      '/fluxo/devolucoes/DEV-000874',
    ]);
  });

  it('fotos que passam de 6 MB juntas: avisa antes de enviar', async () => {
    render(<FormularioPedidoSuporte referencia={null} de="/suporte" />);
    fireEvent.click(screen.getByRole('radio', { name: 'Problema' }));
    fireEvent.change(screen.getByLabelText('Seu pedido'), { target: { value: 'Tela travada' } });
    const grande = () => new File([new Uint8Array(3.1 * 1024 * 1024)], 'print.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByLabelText('Anexar foto'), { target: { files: [grande(), grande()] } });
    await screen.findByRole('button', { name: 'Tirar a foto 2' });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect((await screen.findByRole('alert')).textContent).toBe('As fotos passam de 6 MB juntas. Mande menos fotos.');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('201 com corpo que não é JSON: vai para a lista em vez de travar em "Enviando…"', async () => {
    fetchMock.mockResolvedValue(new Response('ok', { status: 201 }));
    render(<FormularioPedidoSuporte referencia={null} de="/suporte" />);
    fireEvent.click(screen.getByRole('radio', { name: 'Problema' }));
    fireEvent.change(screen.getByLabelText('Seu pedido'), { target: { value: 'Tela travada' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() => expect(push).toHaveBeenCalledWith('/suporte'));
  });

  it('enquanto prepara uma foto, não dá para tirar outra (senão a foto tirada voltaria)', async () => {
    render(<FormularioPedidoSuporte referencia={null} de="/suporte" />);
    const foto = () => new File(['x'], 'a.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByLabelText('Anexar foto'), { target: { files: [foto()] } });
    const tirar = (await screen.findByRole('button', { name: 'Tirar a foto 1' })) as HTMLButtonElement;
    vi.mocked(comprimirFoto).mockImplementationOnce(() => new Promise<Blob>(() => undefined));
    fireEvent.change(screen.getByLabelText('Anexar foto'), { target: { files: [foto()] } });
    await waitFor(() => expect(tirar.disabled).toBe(true));
  });
});
