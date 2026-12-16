import { afterEach, describe, expect, it, vi } from 'vitest';
import { enviar, erroDaResposta } from './envio';

describe('envio do suporte (extra, E39)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('413 em HTML (o nginx recusa antes do sistema): mensagem das fotos, não "tente de novo"', async () => {
    expect(await erroDaResposta(new Response('<html>413 Request Entity Too Large</html>', { status: 413 }))).toBe(
      'As fotos passam de 6 MB juntas. Mande menos fotos.',
    );
  });

  it('o envio tem prazo: rede que não responde não deixa a tela em "Enviando…" para sempre', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    await enviar('/api/suporte/pedidos', { method: 'POST' });
    const init = (fetchMock.mock.calls[0] as unknown[] | undefined)?.[1] as RequestInit | undefined;
    expect(init?.signal).toBeInstanceOf(AbortSignal);
  });

  it('prazo estourado vira null (a tela mostra o aviso e guarda o texto)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new DOMException('tempo', 'TimeoutError'))));
    expect(await enviar('/x', {})).toBeNull();
  });
});
