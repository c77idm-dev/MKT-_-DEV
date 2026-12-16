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
        { id: '3f2a9c0e5b1d4e7f8a6b2c9d0e1f3a4b', nome: 'relatorio.pdf', tipo: 'application/pdf', tamanho: 1_258_291 },
        { id: '0123456789abcdef0123456789abcdef', nome: 'video.mp4', tipo: 'video/mp4', tamanho: 10 },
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
    expect(baixar.getAttribute('href')).toBe('/api/suporte/anexos/3f2a9c0e5b1d4e7f8a6b2c9d0e1f3a4b');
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

  it('resolvido pela consulta periódica com texto no campo: o texto fica à vista para copiar', async () => {
    fetchMock.mockResolvedValueOnce(resposta(200, conversa())).mockResolvedValueOnce(resposta(200, conversa('resolvida')));
    render(<ConversaSuporte pedidoId={7} />);
    fireEvent.change(await screen.findByLabelText('Sua mensagem'), { target: { value: 'Texto longo pela metade' } });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(await screen.findByText('Pedido resolvido. Se precisar, abra um novo.')).toBeTruthy();
    expect((screen.getByLabelText('Seu texto que não foi enviado') as HTMLTextAreaElement).value).toBe('Texto longo pela metade');
  });

  it('resposta que não é JSON: mostra o aviso em vez de ficar em "Carregando"', async () => {
    fetchMock.mockResolvedValue(new Response('<html>erro</html>', { status: 200 }));
    render(<ConversaSuporte pedidoId={7} />);
    expect((await screen.findByRole('alert')).textContent).toBe('O suporte não respondeu. Tente de novo em instantes.');
  });

  it('409 com fotos: avisa que as fotos não foram e consulta a conversa de novo', async () => {
    fetchMock
      .mockResolvedValueOnce(resposta(200, conversa()))
      .mockResolvedValueOnce(resposta(409, { erro: 'Pedido resolvido. Se precisar, abra um novo.' }))
      .mockResolvedValueOnce(resposta(200, conversa('resolvida')));
    render(<ConversaSuporte pedidoId={7} />);
    fireEvent.change(await screen.findByLabelText('Sua mensagem'), { target: { value: 'Ainda não abre' } });
    fireEvent.change(screen.getByLabelText('Anexar foto'), { target: { files: [new File(['x'], 'a.jpg', { type: 'image/jpeg' })] } });
    await screen.findByRole('button', { name: 'Tirar a foto 1' });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect(await screen.findByText('As fotos também não foram enviadas.')).toBeTruthy();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
  });

  it('texto digitado durante o envio não é apagado quando o envio termina', async () => {
    let terminar: (r: Response) => void = () => undefined;
    fetchMock
      .mockResolvedValueOnce(resposta(200, conversa()))
      .mockReturnValueOnce(new Promise<Response>((ok) => (terminar = ok)))
      .mockResolvedValueOnce(resposta(200, conversa()));
    render(<ConversaSuporte pedidoId={7} />);
    const campo = (await screen.findByLabelText('Sua mensagem')) as HTMLTextAreaElement;
    fireEvent.change(campo, { target: { value: 'Primeira' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    await screen.findByRole('button', { name: 'Enviando…' });
    fireEvent.change(campo, { target: { value: 'Segunda, escrita durante o envio' } });
    terminar(resposta(201, {}));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(campo.value).toBe('Segunda, escrita durante o envio');
  });

  // (extra, E41, Suporte nº 133) "Poder colcar o print direto na mensagem para anexear no suporte".
  describe('colar um print com Ctrl+V (extra, E41)', () => {
    beforeEach(() => {
      Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:previa') });
      Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
    });
    afterEach(() => {
      Reflect.deleteProperty(URL, 'createObjectURL');
      Reflect.deleteProperty(URL, 'revokeObjectURL');
    });

    const arquivo = (f: File) => ({ kind: 'file', type: f.type, getAsFile: () => f });
    const textoCopiado = { kind: 'string', type: 'text/plain', getAsString: (cb: (t: string) => void) => cb('texto') };

    it('colar um print na mensagem vira anexo e vai junto com o texto', async () => {
      fetchMock.mockResolvedValueOnce(resposta(200, conversa())).mockResolvedValueOnce(resposta(201, {})).mockResolvedValueOnce(resposta(200, conversa()));
      render(<ConversaSuporte pedidoId={7} />);
      const campo = (await screen.findByLabelText('Sua mensagem')) as HTMLTextAreaElement;
      expect(campo.getAttribute('placeholder')).toBe('Escreva sua mensagem. Pode colar um print aqui (Ctrl+V).');
      fireEvent.change(campo, { target: { value: 'Segue o print' } });
      expect(fireEvent.paste(campo, { clipboardData: { items: [arquivo(new File(['png'], 'image.png', { type: 'image/png' }))] } })).toBe(false);
      expect(await screen.findByRole('img', { name: 'Foto 1' })).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
      const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
      expect(url).toBe('/api/suporte/pedidos/7/mensagens');
      const corpo = init.body as FormData;
      expect(corpo.get('texto')).toBe('Segue o print');
      expect(corpo.getAll('fotos')).toHaveLength(1);
      await waitFor(() => expect(screen.queryByRole('img', { name: 'Foto 1' })).toBeNull());
    });

    it('colar só texto não anexa; print com texto deixa o texto entrar', async () => {
      fetchMock.mockResolvedValue(resposta(200, conversa()));
      render(<ConversaSuporte pedidoId={7} />);
      const campo = await screen.findByLabelText('Sua mensagem');
      expect(fireEvent.paste(campo, { clipboardData: { items: [textoCopiado] } })).toBe(true);
      await Promise.resolve();
      expect(screen.queryByRole('button', { name: 'Tirar a foto 1' })).toBeNull();
      expect(fireEvent.paste(campo, { clipboardData: { items: [textoCopiado, arquivo(new File(['png'], 'image.png', { type: 'image/png' }))] } })).toBe(true);
      expect(await screen.findByRole('button', { name: 'Tirar a foto 1' })).toBeTruthy();
    });

    it('a quinta foto colada é recusada com a mesma mensagem do "Anexar foto"', async () => {
      fetchMock.mockResolvedValue(resposta(200, conversa()));
      render(<ConversaSuporte pedidoId={7} />);
      const campo = await screen.findByLabelText('Sua mensagem');
      const foto = (i: number) => new File(['x'], `f${i}.jpg`, { type: 'image/jpeg' });
      fireEvent.change(screen.getByLabelText('Anexar foto'), { target: { files: [foto(1), foto(2), foto(3), foto(4)] } });
      await screen.findByRole('button', { name: 'Tirar a foto 4' });
      fireEvent.paste(campo, { clipboardData: { items: [arquivo(new File(['png'], 'image.png', { type: 'image/png' }))] } });
      expect(await screen.findByText('Até 4 fotos por mensagem.')).toBeTruthy();
      expect(screen.queryByRole('button', { name: 'Tirar a foto 5' })).toBeNull();
    });
  });

  it('consulta periódica em andamento durante o envio: consulta de novo depois, para a mensagem nova aparecer', async () => {
    let terminarConsulta: (r: Response) => void = () => undefined;
    const comNova = conversa();
    comNova.mensagens = [...comNova.mensagens, { id: 9, autor: 'usuario', texto: 'Mensagem nova', criada_em: '2026-12-15T10:05:00.000Z', anexos: [] }];
    fetchMock
      .mockResolvedValueOnce(resposta(200, conversa()))
      .mockReturnValueOnce(new Promise<Response>((ok) => (terminarConsulta = ok)))
      .mockResolvedValueOnce(resposta(201, {}))
      .mockResolvedValueOnce(resposta(200, comNova));
    render(<ConversaSuporte pedidoId={7} />);
    fireEvent.change(await screen.findByLabelText('Sua mensagem'), { target: { value: 'Mensagem nova' } });
    document.dispatchEvent(new Event('visibilitychange'));
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    terminarConsulta(resposta(200, conversa()));
    expect(await screen.findByText('Mensagem nova', { selector: 'p' })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});
