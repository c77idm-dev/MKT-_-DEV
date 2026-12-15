/**
 * (extra, 14/12) O chat do pós-venda do pedido: GET /messages/packs/{pack_id}/sellers/{seller_id}?tag=post_sale&mark_as_read=false
 * (caminho 16, pedido ao Bitbrain). Mapeamento puro, o ConectorML sobre o ML falso e sobre o Bitbrain falso, e a leitura
 * tolerante (o 403 da rota sem o caminho é "ainda não disponível").
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import chatDoc from '../../../../tests/fixtures/ml/doc/mensagens-pos-venda.json';
import { TOKEN_BITBRAIN_FALSO, URL_BITBRAIN_FALSO } from '@/lib/env';
import { lerChatPosVenda, PAUSA_CHAT_MS, reiniciarAvisoRotaSemMensagens } from '@/modules/mercado-livre/mensagens-comprador';
import { criarClienteViaBitbrain, ErroBitbrain } from '../bitbrain/cliente';
import { caminhoPermitido, EMPRESA_FALSA_SEM_CATALOGO, EMPRESAS_FALSAS, fetchBitbrainFalso, SELLER_FALSO_SEM_CATALOGO, semDadosPessoais } from '../bitbrain/falso';
import { API_ML, criarClienteML, ErroML } from './cliente';
import { ConectorML } from './conector';
import { fetchFalsoML, PREFIXO_TOKEN_FALSO, vendedorFalso } from './falso';
import { ErroFormatoML, MAX_MENSAGENS_COMPRADOR, mensagensDoChatPosVenda } from './mapeamento';
import type { MensagemCompradorML } from './tipos';

const SELLER_DOC = '123456789';

afterEach(() => {
  vi.restoreAllMocks();
  reiniciarAvisoRotaSemMensagens();
});

describe('mensagensDoChatPosVenda (mapeamento puro)', () => {
  it('formato do ML: só as do comprador (pelo user_id), sem a da loja e sem a barrada pela moderação', () => {
    expect(mensagensDoChatPosVenda(chatDoc, SELLER_DOC)).toEqual([
      { texto: 'Oi, a máquina chegou mas não liga. Testei em duas tomadas.', enviadaEm: '2026-11-16T13:00:00.000Z', papel: 'comprador' },
      { texto: 'Segue a foto. Meu telefone é 11 99999-0000.', enviadaEm: '2026-11-16T15:00:00.000Z', papel: 'comprador' },
    ]);
  });

  it('formato do Bitbrain: o papel vem em from_role (sem user_id); lista solta ou em data também serve', () => {
    const lista = [
      { from_role: 'seller', to_role: 'buyer', text: 'Da loja', message_date: { created: '2026-11-16T10:00:00Z' } },
      { from_role: 'buyer', to_role: 'seller', text: ' Do cliente ', message_date: { created: '2026-11-16T11:00:00Z' } },
    ];
    const esperado = [{ texto: 'Do cliente', enviadaEm: '2026-11-16T11:00:00.000Z', papel: 'comprador' }];
    expect(mensagensDoChatPosVenda({ messages: lista }, SELLER_DOC)).toEqual(esperado);
    expect(mensagensDoChatPosVenda(lista, SELLER_DOC)).toEqual(esperado);
    expect(mensagensDoChatPosVenda({ data: lista }, SELLER_DOC)).toEqual(esperado);
  });

  it('no máximo as 10 mais recentes; formato estranho lança ErroFormatoML', () => {
    const muitas = Array.from({ length: 13 }, (_, i) => ({ from_role: 'buyer', text: `m${i}`, message_date: { created: `2026-11-${String(i + 10)}T10:00:00Z` } }));
    const lidas = mensagensDoChatPosVenda({ messages: muitas }, SELLER_DOC);
    expect(lidas).toHaveLength(MAX_MENSAGENS_COMPRADOR);
    expect(lidas.at(-1)?.texto).toBe('m12');
    for (const ruim of [null, 'x', { messages: 'x' }]) expect(() => mensagensDoChatPosVenda(ruim, SELLER_DOC)).toThrow(ErroFormatoML);
  });
});

describe('ConectorML.obterChatPosVenda', () => {
  it('modo api, sobre o ML falso: lê o pack_id do pedido (sem pacote, o próprio pedido) e manda mark_as_read=false', async () => {
    const fetchFn = vi.fn(fetchFalsoML);
    const conector = new ConectorML({ sellerId: vendedorFalso(), cliente: criarClienteML({ accessToken: `${PREFIXO_TOKEN_FALSO}T`, fetchFn }) });
    const lidas = await conector.obterChatPosVenda('2000008003035430');
    expect(lidas.map((m) => m.texto)).toEqual(['Oi, a máquina chegou mas não liga. Testei em duas tomadas.', 'Segue a foto. Meu telefone é 11 99999-0000.']);
    const urls = fetchFn.mock.calls.map((c) => new URL(String(c[0])));
    const chat = urls.find((u) => u.pathname.startsWith('/messages/'));
    expect(chat?.pathname).toBe(`/messages/packs/2000008003035430/sellers/${vendedorFalso()}`);
    expect(chat?.searchParams.get('mark_as_read')).toBe('false');
    expect(chat?.searchParams.get('tag')).toBe('post_sale');
  });
});

describe('Bitbrain: caminho 16 (pedido de 14/12)', () => {
  const pelo = (empresa: string, sellerId: string) =>
    new ConectorML({ sellerId, cliente: criarClienteViaBitbrain({ url: URL_BITBRAIN_FALSO, token: TOKEN_BITBRAIN_FALSO, empresa, fetchFn: fetchBitbrainFalso }) });

  it('o falso aceita só o vendedor da empresa, com tag=post_sale e mark_as_read=false', () => {
    const ok = (c: string) => caminhoPermitido(new URL(c, API_ML), '123');
    expect(ok('/messages/packs/5/sellers/123?tag=post_sale&mark_as_read=false')).toBe(true);
    expect(ok('/messages/packs/5/sellers/123?mark_as_read=false&tag=post_sale')).toBe(true);
    expect(ok('/messages/packs/5/sellers/123?tag=post_sale')).toBe(false);
    expect(ok('/messages/packs/5/sellers/123?tag=post_sale&mark_as_read=true')).toBe(false);
    expect(ok('/messages/packs/5/sellers/123?tag=post_sale&mark_as_read=false&limit=50')).toBe(false);
    expect(ok('/messages/packs/5/sellers/999?tag=post_sale&mark_as_read=false')).toBe(false);
    expect(ok('/messages/packs/5/sellers/123')).toBe(false);
  });

  it('o falso tira anexos, ids de usuário, e-mail e telefone; deixa papel, texto, data e moderação', () => {
    const limpo = semDadosPessoais(`/messages/packs/5/sellers/${SELLER_DOC}`, chatDoc) as { messages: Record<string, unknown>[] };
    expect(Object.keys(limpo)).toEqual(['messages']);
    expect(Object.keys(limpo.messages[0]).sort()).toEqual(['from_role', 'message_date', 'message_moderation', 'status', 'text', 'to_role']);
    expect(limpo.messages.map((m) => m.from_role)).toEqual(['buyer', 'seller', 'buyer', 'buyer']);
    expect(limpo.messages[2].text).toBe('Segue a foto. Meu telefone é [removido].');
    expect(JSON.stringify(limpo)).not.toMatch(/user_id|attachments|987654321|foto\.jpg/);
  });

  it('pelo Bitbrain falso, a conta de sempre lê o chat (só o comprador)', async () => {
    const [loja1] = EMPRESAS_FALSAS;
    const lidas = await pelo(loja1.empresa, loja1.seller_id).obterChatPosVenda('2000008003035430');
    expect(lidas.map((m) => m.texto)).toEqual(['Oi, a máquina chegou mas não liga. Testei em duas tomadas.', 'Segue a foto. Meu telefone é [removido].']);
    expect(lidas.every((m) => m.papel === 'comprador')).toBe(true);
  });

  it('a rota sem o caminho 16 dá ErroBitbrain "caminho"; a leitura tolerante devolve null com um só aviso', async () => {
    const conector = pelo(EMPRESA_FALSA_SEM_CATALOGO, SELLER_FALSO_SEM_CATALOGO);
    const erro = await conector.obterChatPosVenda('2000008003035430').catch((e: unknown) => e);
    expect(erro).toMatchObject({ motivo: 'caminho', status: 403 });
    const aviso = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await lerChatPosVenda(conector, '2000008003035430')).toBeNull();
    expect(await lerChatPosVenda(conector, '2000008003035431')).toBeNull();
    expect(aviso).toHaveBeenCalledTimes(1);
    expect(String(aviso.mock.calls[0][0])).toContain('caminho 16');
    // O pedido de mentira não existe nesta empresa (o pack_id cai no próprio pedido, linha "dado opcional"); o chat não loga erro.
    expect(log.mock.calls.map((c) => String(c[0])).join('\n')).not.toContain('chat do pós-venda');
  });
});

describe('lerChatPosVenda: a pausa depois do 403 da rota', () => {
  it('não pede o chat por 1 hora depois do 403 do caminho (cada leitura custa também o GET do pedido); depois, pede de novo', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const obterChatPosVenda = vi.fn(async (): Promise<MensagemCompradorML[]> => Promise.reject(new ErroBitbrain(403, 'caminho', 'loja', '/messages/packs/1/sellers/2')));
    const t0 = Date.parse('2026-12-14T10:00:00Z');
    expect(await lerChatPosVenda({ obterChatPosVenda }, '1', t0)).toBeNull();
    expect(await lerChatPosVenda({ obterChatPosVenda }, '2', t0 + PAUSA_CHAT_MS - 1)).toBeNull();
    expect(obterChatPosVenda).toHaveBeenCalledTimes(1);
    obterChatPosVenda.mockResolvedValueOnce([]);
    expect(await lerChatPosVenda({ obterChatPosVenda }, '3', t0 + PAUSA_CHAT_MS)).toEqual([]);
    expect(obterChatPosVenda).toHaveBeenCalledTimes(2);
  });
});

describe('lerChatPosVenda: outra falha', () => {
  it('ML, rede, formato, outra recusa do Bitbrain: null e uma linha de erro', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const falha of [new ErroML(404, '{}', '/messages/packs/1/sellers/2'), new TypeError('fetch failed'), new ErroFormatoML('chat do pós-venda', 'x'), new ErroBitbrain(504, 'fora_do_ar', 'loja')]) {
      expect(await lerChatPosVenda({ obterChatPosVenda: async () => Promise.reject(falha) }, '1')).toBeNull();
    }
    expect(log).toHaveBeenCalledTimes(4);
  });
});
