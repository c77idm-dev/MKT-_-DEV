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

  // (extra, E41, Suporte nº 133) "Poder colcar o print direto na mensagem para anexear no suporte".
  describe('colar um print com Ctrl+V (extra, E41)', () => {
    // O jsdom não tem `URL.createObjectURL`: sem ele a prévia não aparece. Aqui ele devolve um endereço de mentira.
    beforeEach(() => {
      vi.mocked(comprimirFoto).mockClear();
      Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:previa') });
      Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
    });
    afterEach(() => {
      Reflect.deleteProperty(URL, 'createObjectURL');
      Reflect.deleteProperty(URL, 'revokeObjectURL');
    });

    const print = (tipo = 'image/png') => new File(['png'], 'image.png', { type: tipo });
    const arquivo = (f: File) => ({ kind: 'file', type: f.type, getAsFile: () => f });
    const textoCopiado = { kind: 'string', type: 'text/plain', getAsString: (cb: (t: string) => void) => cb('texto') };
    /** Dispara o `paste` na caixa; devolve `false` quando a tela barrou a colagem normal do navegador. */
    const colar = (itens: unknown[]) => fireEvent.paste(screen.getByLabelText('Seu pedido'), { clipboardData: { items: itens } });

    it('a caixa avisa que dá para colar print', () => {
      render(<FormularioPedidoSuporte referencia={null} de="/suporte" />);
      expect(screen.getByLabelText('Seu pedido').getAttribute('placeholder')).toBe('Escreva seu pedido. Pode colar um print aqui (Ctrl+V).');
    });

    it('colar um print vira anexo: a prévia aparece e a foto vai no envio', async () => {
      fetchMock.mockResolvedValue(resposta(201, { pedidoId: 3 }));
      render(<FormularioPedidoSuporte referencia={null} de="/suporte" />);
      fireEvent.click(screen.getByRole('radio', { name: 'Problema' }));
      fireEvent.change(screen.getByLabelText('Seu pedido'), { target: { value: 'A tela travou' } });
      const f = print();
      // Só imagem: a tela barra a colagem normal (o navegador não tem o que pôr na caixa).
      expect(colar([arquivo(f)])).toBe(false);
      expect(await screen.findByRole('img', { name: 'Foto 1' })).toBeTruthy();
      expect(comprimirFoto).toHaveBeenCalledWith(f);
      expect((screen.getByLabelText('Seu pedido') as HTMLTextAreaElement).value).toBe('A tela travou');
      fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
      await waitFor(() => expect(push).toHaveBeenCalledWith('/suporte/3'));
      const corpo = (fetchMock.mock.calls[0] as [string, RequestInit])[1].body as FormData;
      expect(corpo.getAll('fotos')).toHaveLength(1);
    });

    it('print com texto junto: o texto entra normalmente e a imagem vira anexo', async () => {
      render(<FormularioPedidoSuporte referencia={null} de="/suporte" />);
      // Não barrada: o navegador põe o texto na caixa, como sempre.
      expect(colar([textoCopiado, arquivo(print())])).toBe(true);
      expect(await screen.findByRole('button', { name: 'Tirar a foto 1' })).toBeTruthy();
    });

    it('colar só texto continua igual: nada vira anexo', async () => {
      render(<FormularioPedidoSuporte referencia={null} de="/suporte" />);
      expect(colar([textoCopiado])).toBe(true);
      // Um arquivo que não é imagem (um PDF copiado no Windows) também não muda a colagem.
      expect(colar([arquivo(new File(['%PDF'], 'nota.pdf', { type: 'application/pdf' }))])).toBe(true);
      await Promise.resolve();
      expect(comprimirFoto).not.toHaveBeenCalled();
      expect(screen.queryByRole('button', { name: 'Tirar a foto 1' })).toBeNull();
      expect(screen.queryByText('Só fotos JPEG, PNG ou WebP.')).toBeNull();
    });

    it('a quinta foto colada é recusada com a mesma mensagem do "Anexar foto"', async () => {
      render(<FormularioPedidoSuporte referencia={null} de="/suporte" />);
      const foto = (i: number) => new File(['x'], `f${i}.jpg`, { type: 'image/jpeg' });
      fireEvent.change(screen.getByLabelText('Anexar foto'), { target: { files: [foto(1), foto(2), foto(3), foto(4)] } });
      await screen.findByRole('button', { name: 'Tirar a foto 4' });
      expect(screen.queryByLabelText('Anexar foto')).toBeNull();
      colar([arquivo(print())]);
      expect(await screen.findByText('Até 4 fotos por mensagem.')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Tirar a foto 5' })).toBeNull();
      expect(comprimirFoto).toHaveBeenCalledTimes(4);
    });

    it('tipo não aceito (GIF) é recusado, colado ou escolhido, com a mesma mensagem', async () => {
      render(<FormularioPedidoSuporte referencia={null} de="/suporte" />);
      const gif = () => new File(['GIF89a'], 'anima.gif', { type: 'image/gif' });
      colar([arquivo(gif())]);
      expect(await screen.findByText('Só fotos JPEG, PNG ou WebP.')).toBeTruthy();
      fireEvent.change(screen.getByLabelText('Anexar foto'), { target: { files: [gif()] } });
      expect(await screen.findByText('Só fotos JPEG, PNG ou WebP.')).toBeTruthy();
      expect(comprimirFoto).not.toHaveBeenCalled();
      expect(screen.queryByRole('button', { name: 'Tirar a foto 1' })).toBeNull();
    });

    it('JPEG e PNG com nome antigo de tipo (registro do Windows) ou sem tipo continuam aceitos no "Anexar foto"', async () => {
      render(<FormularioPedidoSuporte referencia={null} de="/suporte" />);
      const com = (tipo: string, nome: string) => new File(['x'], nome, { type: tipo });
      fireEvent.change(screen.getByLabelText('Anexar foto'), {
        target: { files: [com('image/pjpeg', 'a.jpg'), com('image/jpg', 'b.jpg'), com('image/x-png', 'c.png'), com('', 'd')] },
      });
      expect(await screen.findByRole('button', { name: 'Tirar a foto 4' })).toBeTruthy();
      expect(screen.queryByText('Só fotos JPEG, PNG ou WebP.')).toBeNull();
    });

    it('colar enquanto a foto anterior é preparada não faz nada (como o "Anexar foto", que fica desligado)', async () => {
      render(<FormularioPedidoSuporte referencia={null} de="/suporte" />);
      let pronta: (b: Blob) => void = () => undefined;
      vi.mocked(comprimirFoto).mockImplementationOnce(() => new Promise<Blob>((ok) => (pronta = ok)));
      const primeira = print();
      colar([arquivo(primeira)]);
      await screen.findByText('Preparando a foto…');
      colar([arquivo(print())]);
      pronta(primeira);
      expect(await screen.findByRole('button', { name: 'Tirar a foto 1' })).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Tirar a foto 2' })).toBeNull();
      expect(comprimirFoto).toHaveBeenCalledTimes(1);
    });
  });
});
