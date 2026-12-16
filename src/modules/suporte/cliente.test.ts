import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchBitbrainFalso } from '@/conectores/marketplace/bitbrain/falso';
import { USUARIO_FALSO_SUPORTE_LIMITE, zerarSuporteFalso } from '@/conectores/marketplace/bitbrain/falso-suporte';
import { TOKEN_BITBRAIN_FALSO, URL_BITBRAIN_FALSO } from '@/lib/env';
import { abrirPedido, baixarAnexo, conversaDoPedido, ErroSuporte, listarPedidos, mensagemDoErro, responderPedido, type OpcoesSuporte } from './cliente';

const O: OpcoesSuporte = { url: URL_BITBRAIN_FALSO, token: TOKEN_BITBRAIN_FALSO, fetchFn: fetchBitbrainFalso };
const SEGREDO = 'texto-secreto-do-cliente';

beforeEach(() => zerarSuporteFalso());
afterEach(() => vi.restoreAllMocks());

async function erroDe(p: Promise<unknown>): Promise<ErroSuporte> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ErroSuporte) return e;
    throw e;
  }
  throw new Error('não lançou');
}

describe('cliente do suporte (extra, E39)', () => {
  it('abre, lista, conversa e responde', async () => {
    const { pedidoId } = await abrirPedido(O, '6', { tipo: 'melhoria', texto: 'Botão', referencia: 'DEV-000874', tela: 'fluxo', fotos: [] });
    expect(await listarPedidos(O, '6')).toEqual([expect.objectContaining({ id: pedidoId, referencia: 'DEV-000874' })]);
    expect(await listarPedidos(O, '6', { referencia: 'RF-000001' })).toEqual([]);
    await responderPedido(O, '6', pedidoId, { texto: 'mais uma', fotos: [] });
    const c = await conversaDoPedido(O, '6', pedidoId);
    expect(c.mensagens.map((m) => m.texto)).toEqual(['Botão', 'mais uma']);
  });

  it('conta desligada vira ErroSuporte conta_inativa, com a mensagem da tela', async () => {
    const e = await erroDe(listarPedidos(O, '999'));
    expect(e).toMatchObject({ status: 403, motivo: 'conta_inativa' });
    expect(mensagemDoErro(e)).toBe('Sua conta no Bitbrain não está ativa para o suporte.');
  });

  it('502 do Bitbrain vira fora_do_ar', async () => {
    const e = await erroDe(listarPedidos(O, '500'));
    expect(e.motivo).toBe('fora_do_ar');
    expect(mensagemDoErro(e)).toBe('O suporte não respondeu. Tente de novo em instantes.');
  });

  it('Bitbrain que não responde estoura no prazo com fora_do_ar', async () => {
    const parado: typeof fetch = (_u, init) =>
      new Promise((_ok, falha) => init?.signal?.addEventListener('abort', () => falha(init.signal?.reason)));
    const e = await erroDe(listarPedidos({ ...O, fetchFn: parado, timeoutMs: 50 }, '6'));
    expect(e.motivo).toBe('fora_do_ar');
  });

  it('resposta fora do contrato vira formato', async () => {
    const torto: typeof fetch = async () => Response.json({ pedidos: [{ id: 'x' }] });
    expect((await erroDe(listarPedidos({ ...O, fetchFn: torto }, '6'))).motivo).toBe('formato');
  });

  it('limite da pessoa e do token têm mensagens diferentes', async () => {
    expect(mensagemDoErro(await erroDe(listarPedidos(O, USUARIO_FALSO_SUPORTE_LIMITE)))).toBe('Muitos envios. Espere um minuto.');
    expect(mensagemDoErro(new ErroSuporte(429, 'limite_token'))).toBe('O suporte está ocupado. Tente de novo em instantes.');
    expect(mensagemDoErro(new ErroSuporte(409, 'resolvido'))).toBe('Pedido resolvido. Se precisar, abra um novo.');
    expect(mensagemDoErro(new ErroSuporte(413, 'arquivo_grande'))).toBe('Foto grande demais (até 5 MB).');
    expect(mensagemDoErro(new ErroSuporte(404, 'nao_encontrado'))).toBe('Pedido não encontrado.');
    expect(mensagemDoErro(new ErroSuporte(400, 'campo'))).toBe('Não consegui enviar. Confira o texto e as fotos.');
  });

  it('o texto nunca vai na URL nem no log', async () => {
    const urls: string[] = [];
    const espiao: typeof fetch = (u, init) => {
      urls.push(String(u));
      return fetchBitbrainFalso(u, init);
    };
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    await abrirPedido({ ...O, fetchFn: espiao }, '6', { tipo: 'duvida', texto: SEGREDO, fotos: [] });
    await erroDe(abrirPedido({ ...O, fetchFn: espiao }, '999', { tipo: 'duvida', texto: SEGREDO, fotos: [] }));
    expect(urls.join(' ')).not.toContain(SEGREDO);
    const tudo = JSON.stringify([...log.mock.calls, ...info.mock.calls]);
    expect(tudo).not.toContain(SEGREDO);
    expect(tudo).not.toContain('usuario_id');
  });

  it('token errado (401) ou barreira de Origin: "o suporte não respondeu" e registro no log, sem culpar o texto', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const recusa = (status: number, motivo: string): typeof fetch => async () => Response.json({ erro: 'x', motivo }, { status });
    const e401 = await erroDe(listarPedidos({ ...O, fetchFn: recusa(401, 'campo') }, '6'));
    expect(e401).toMatchObject({ status: 401, motivo: 'fora_do_ar' });
    const eOrigem = await erroDe(abrirPedido({ ...O, fetchFn: recusa(403, 'origem') }, '6', { tipo: 'duvida', texto: 'oi', fotos: [] }));
    expect(eOrigem.motivo).toBe('fora_do_ar');
    expect(log).toHaveBeenCalledWith('Suporte do Bitbrain recusou', expect.objectContaining({ status: 401 }));
    expect(log).toHaveBeenCalledWith('Suporte do Bitbrain recusou', expect.objectContaining({ status: 403, motivo: 'origem' }));
  });

  it('"campo" só culpa o texto quando a pessoa enviou algo; numa consulta é falha do sistema', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const campo: typeof fetch = async () => Response.json({ erro: 'x', motivo: 'campo' }, { status: 400 });
    expect((await erroDe(listarPedidos({ ...O, fetchFn: campo }, '6'))).motivo).toBe('fora_do_ar');
    expect((await erroDe(responderPedido({ ...O, fetchFn: campo }, '6', 1, { texto: 'oi', fotos: [] }))).motivo).toBe('campo');
  });

  it('413 em HTML (nginx do Bitbrain corta em 25 MB): arquivo_grande', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const nginx: typeof fetch = async () => new Response('<html>413 Request Entity Too Large</html>', { status: 413, headers: { 'content-type': 'text/html' } });
    expect((await erroDe(responderPedido({ ...O, fetchFn: nginx }, '6', 1, { texto: 'oi', fotos: [] }))).motivo).toBe('arquivo_grande');
  });

  it('o falso segue o Bitbrain: anexo com id hex de 32 e datas em UTC cortadas no segundo', async () => {
    const jpeg = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0])], 'f.jpg', { type: 'image/jpeg' });
    const { pedidoId } = await abrirPedido(O, '6', { tipo: 'duvida', texto: 'com foto', fotos: [jpeg] });
    const c = await conversaDoPedido(O, '6', pedidoId);
    expect(c.mensagens[0].anexos[0].id).toMatch(/^[0-9a-f]{32}$/);
    expect(c.mensagens[0].criada_em).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(c.pedido.atualizada_em).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect((await baixarAnexo(O, '6', c.mensagens[0].anexos[0].id)).status).toBe(200);
  });

  it('o anexo baixa pelo id recebido, com o tipo conferido; o mesmo id com outra pessoa dá nao_encontrado', async () => {
    const jpeg = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0])], 'f.jpg', { type: 'image/jpeg' });
    const { pedidoId } = await abrirPedido(O, '6', { tipo: 'duvida', texto: 'com foto', fotos: [jpeg] });
    const id = (await conversaDoPedido(O, '6', pedidoId)).mensagens[0].anexos[0].id;
    const r = await baixarAnexo(O, '6', id);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('image/jpeg');
    expect((await erroDe(baixarAnexo(O, '7', id))).motivo).toBe('nao_encontrado');
  });

  it('baixarAnexo de outro dono vira nao_encontrado', async () => {
    expect((await erroDe(baixarAnexo(O, '6', '0123456789abcdef0123456789abcdef'))).motivo).toBe('nao_encontrado');
  });
});
