import { beforeEach, describe, expect, it } from 'vitest';
import { TOKEN_BITBRAIN_FALSO, URL_BITBRAIN_FALSO } from '@/lib/env';
import { CAMINHO_SUPORTE, esquemaConversa, esquemaCriado, esquemaErro, esquemaListaPedidos } from '@/modules/suporte/contrato';
import { fetchBitbrainFalso } from './falso';
import { GATILHO_RESPOSTA_FALSA, resolverPedidoFalso, responderComoSuporteFalso, USUARIO_FALSO_SUPORTE_LIMITE, zerarSuporteFalso } from './falso-suporte';

const AUT = { authorization: `Bearer ${TOKEN_BITBRAIN_FALSO}` };
const url = (caminho: string) => `${URL_BITBRAIN_FALSO}${CAMINHO_SUPORTE}${caminho}`;

function formulario(campos: Record<string, string>, anexos: Blob[] = []): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) f.set(k, v);
  for (const a of anexos) f.append('anexos', a, 'foto.jpg');
  return f;
}
const abrir = (campos: Record<string, string>, anexos: Blob[] = []) =>
  fetchBitbrainFalso(url('/pedidos'), { method: 'POST', headers: AUT, body: formulario(campos, anexos) });
const listar = (query: string) => fetchBitbrainFalso(url(`/pedidos?${query}`), { headers: AUT });
const conversa = (id: number, usuario: string) => fetchBitbrainFalso(url(`/pedidos/${id}/mensagens?usuario_id=${usuario}`), { headers: AUT });
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

beforeEach(() => zerarSuporteFalso());

describe('Bitbrain falso: rotas de suporte (extra, E39)', () => {
  it('abre um pedido e o lista só para o dono', async () => {
    const r = await abrir({ usuario_id: '6', tipo: 'melhoria', texto: 'Botão' });
    expect(r.status).toBe(201);
    const { pedido_id } = esquemaCriado.parse(await r.json());
    const lista = esquemaListaPedidos.parse(await (await listar('usuario_id=6')).json());
    expect(lista.pedidos).toEqual([expect.objectContaining({ id: pedido_id, titulo: 'Botão', status: 'aberta', tipo: 'melhoria', nao_lidas: 0 })]);
    expect(esquemaListaPedidos.parse(await (await listar('usuario_id=7')).json()).pedidos).toEqual([]);
  });

  it('pedido de outra pessoa dá 404 nao_encontrado', async () => {
    const { pedido_id } = esquemaCriado.parse(await (await abrir({ usuario_id: '6', tipo: 'duvida', texto: 'x' })).json());
    const r = await conversa(pedido_id, '7');
    expect(r.status).toBe(404);
    expect(esquemaErro.parse(await r.json()).motivo).toBe('nao_encontrado');
  });

  it('conta desligada dá 403 conta_inativa; a fora do ar dá 502', async () => {
    const r = await abrir({ usuario_id: '999', tipo: 'duvida', texto: 'x' });
    expect(r.status).toBe(403);
    expect(esquemaErro.parse(await r.json()).motivo).toBe('conta_inativa');
    expect((await listar('usuario_id=500')).status).toBe(502);
  });

  it('o usuário do limite sempre dá 429 limite_pessoa com Retry-After', async () => {
    const r = await abrir({ usuario_id: USUARIO_FALSO_SUPORTE_LIMITE, tipo: 'duvida', texto: 'x' });
    expect(r.status).toBe(429);
    expect(r.headers.get('retry-after')).toBe('60');
    expect(esquemaErro.parse(await r.json()).motivo).toBe('limite_pessoa');
  });

  it('pedido resolvido recusa mensagem nova com 409 resolvido', async () => {
    const { pedido_id } = esquemaCriado.parse(await (await abrir({ usuario_id: '6', tipo: 'duvida', texto: 'x' })).json());
    resolverPedidoFalso(pedido_id);
    const r = await fetchBitbrainFalso(url(`/pedidos/${pedido_id}/mensagens`), { method: 'POST', headers: AUT, body: formulario({ usuario_id: '6', texto: 'mais' }) });
    expect(r.status).toBe(409);
    expect(esquemaErro.parse(await r.json()).motivo).toBe('resolvido');
  });

  it('foto acima de 5 MB dá 413 arquivo_grande', async () => {
    const grande = new Blob([JPEG, new Uint8Array(5 * 1024 * 1024)], { type: 'image/jpeg' });
    const r = await abrir({ usuario_id: '6', tipo: 'duvida', texto: 'x' }, [grande]);
    expect(r.status).toBe(413);
    expect(esquemaErro.parse(await r.json()).motivo).toBe('arquivo_grande');
  });

  it('filtra pela referência e guarda a tela', async () => {
    await abrir({ usuario_id: '6', tipo: 'problema', texto: 'a', referencia: 'DEV-000874', tela: 'fluxo' });
    await abrir({ usuario_id: '6', tipo: 'problema', texto: 'b' });
    const lista = esquemaListaPedidos.parse(await (await listar('usuario_id=6&referencia=DEV-000874')).json());
    expect(lista.pedidos).toHaveLength(1);
    expect(lista.pedidos[0]).toMatchObject({ referencia: 'DEV-000874', tela: 'fluxo' });
  });

  it('a resposta do suporte soma não lida e abrir a conversa zera', async () => {
    const { pedido_id } = esquemaCriado.parse(await (await abrir({ usuario_id: '6', tipo: 'duvida', texto: 'x' })).json());
    responderComoSuporteFalso(pedido_id, 'Olá, vamos ver.');
    expect(esquemaListaPedidos.parse(await (await listar('usuario_id=6')).json()).pedidos[0].nao_lidas).toBe(1);
    const c = esquemaConversa.parse(await (await conversa(pedido_id, '6')).json());
    expect(c.mensagens.map((m) => m.autor)).toEqual(['usuario', 'suporte']);
    expect(c.pedido.nao_lidas).toBe(0);
    expect(esquemaListaPedidos.parse(await (await listar('usuario_id=6')).json()).pedidos[0].nao_lidas).toBe(0);
  });

  it(`texto com ${'#responder'} faz o suporte falso responder (usado pelo e2e)`, async () => {
    expect(GATILHO_RESPOSTA_FALSA).toBe('#responder');
    await abrir({ usuario_id: '6', tipo: 'duvida', texto: 'quero ver #responder' });
    expect(esquemaListaPedidos.parse(await (await listar('usuario_id=6')).json()).pedidos[0].nao_lidas).toBe(1);
  });

  it('o anexo só sai para o dono, com o tipo de verdade', async () => {
    await abrir({ usuario_id: '6', tipo: 'duvida', texto: 'x' }, [new Blob([JPEG], { type: 'image/jpeg' })]);
    const [p] = esquemaListaPedidos.parse(await (await listar('usuario_id=6')).json()).pedidos;
    const anexo = esquemaConversa.parse(await (await conversa(p.id, '6')).json()).mensagens[0].anexos[0];
    const dono = await fetchBitbrainFalso(url(`/anexos/${anexo.id}?usuario_id=6`), { headers: AUT });
    expect(dono.status).toBe(200);
    expect(dono.headers.get('content-type')).toBe('image/jpeg');
    expect((await fetchBitbrainFalso(url(`/anexos/${anexo.id}?usuario_id=7`), { headers: AUT })).status).toBe(404);
  });

  it('token errado dá 401', async () => {
    expect((await fetchBitbrainFalso(url('/pedidos?usuario_id=6'), { headers: { authorization: 'Bearer errado' } })).status).toBe(401);
  });
});
