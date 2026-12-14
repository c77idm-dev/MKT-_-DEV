/**
 * (extra, 11/12) "O que o cliente disse": as mensagens do comprador na reclamação (GET /post-purchase/v1/claims/{id}/messages).
 * Mapeamento puro, o ConectorML sobre o ML falso e sobre o Bitbrain falso, e o 403 da rota do Bitbrain sem o caminho.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import mensagensDoc from '../../../../tests/fixtures/ml/doc/mensagens-reclamacao.json';
import { TOKEN_BITBRAIN_FALSO, URL_BITBRAIN_FALSO } from '@/lib/env';
import { lerMensagensComprador, reiniciarAvisoRotaSemMensagens, rotaSemMensagens } from '@/modules/mercado-livre/mensagens-comprador';
import { criarClienteViaBitbrain, ErroBitbrain } from '../bitbrain/cliente';
import { caminhoPermitido, EMPRESA_FALSA_SEM_CATALOGO, EMPRESAS_FALSAS, fetchBitbrainFalso, SELLER_FALSO_SEM_CATALOGO, semDadosPessoais } from '../bitbrain/falso';
import { API_ML, criarClienteML, ErroML } from './cliente';
import { ConectorML } from './conector';
import { fetchFalsoML, idReclamacaoFalsa, PREFIXO_TOKEN_FALSO, vendedorFalso } from './falso';
import type { MensagemCompradorML } from './tipos';
import { ErroFormatoML, MAX_MENSAGENS_COMPRADOR, MAX_TEXTO_MENSAGEM, mensagensDaReclamacao } from './mapeamento';

/** (extra, 14/12) O comprador e a mediação do ML, com o papel; a loja (respondent) fica de fora. */
const DO_COMPRADOR: MensagemCompradorML[] = [
  { texto: 'O fone liga, mas o lado esquerdo não sai som nenhum.', enviadaEm: '2026-11-17T13:05:00.000Z', papel: 'comprador' },
  { texto: 'Mensagem do Mercado Livre para as duas partes.', enviadaEm: '2026-11-17T16:00:00.000Z', papel: 'mediador' },
  { texto: 'Já tentei carregar de novo e continua sem som do lado esquerdo.', enviadaEm: '2026-11-18T12:30:00.000Z', papel: 'comprador' },
];

afterEach(() => {
  vi.restoreAllMocks();
  reiniciarAvisoRotaSemMensagens();
});

describe('mensagensDaReclamacao (mapeamento puro)', () => {
  it('fica com as do comprador (complainant) e da mediação do ML, só o texto, a data e o papel, em ordem: sem loja, anexos nem nome', () => {
    const lidas = mensagensDaReclamacao(mensagensDoc);
    expect(lidas).toEqual(DO_COMPRADOR);
    expect(JSON.stringify(lidas)).not.toMatch(/attachments|foto-fone|987654321|respondent/);
  });

  it('aceita `buyer`, a lista em `data` ou `messages`, e põe em ordem de data', () => {
    const lista = [
      { sender_role: 'BUYER', message: 'segunda', date_created: '2026-11-18T10:00:00Z' },
      { sender_role: 'complainant', message: 'primeira', message_date: '2026-11-17T10:00:00Z' },
    ];
    const esperado = [
      { texto: 'primeira', enviadaEm: '2026-11-17T10:00:00.000Z', papel: 'comprador' },
      { texto: 'segunda', enviadaEm: '2026-11-18T10:00:00.000Z', papel: 'comprador' },
    ];
    expect(mensagensDaReclamacao(lista)).toEqual(esperado);
    expect(mensagensDaReclamacao({ data: lista, paging: {} })).toEqual(esperado);
    expect(mensagensDaReclamacao({ messages: lista })).toEqual(esperado);
  });

  it('formato estranho: a mensagem estranha é pulada; sem data válida, a ordem da resposta', () => {
    expect(
      mensagensDaReclamacao([
        null,
        'texto solto',
        42,
        { sender_role: 'complainant' },
        { sender_role: 'complainant', message: '   ' },
        { sender_role: 'complainant', message: 7 },
        { sender_role: 7, message: 'sem papel' },
        { message: 'sem papel nenhum' },
        { sender_role: 'complainant', message: 'recusada', message_moderation: { status: 'rejected' } },
        { sender_role: 'complainant', message: ' b ', date_created: 'ontem' },
        { sender_role: 'complainant', message: 'a', date_created: '2026-11-17T10:00:00Z' },
      ]),
    ).toEqual([
      { texto: 'b', enviadaEm: null, papel: 'comprador' },
      { texto: 'a', enviadaEm: '2026-11-17T10:00:00.000Z', papel: 'comprador' },
    ]);
    expect(mensagensDaReclamacao([])).toEqual([]);
  });

  it('a lista fora do formato lança ErroFormatoML (quem chama decide)', () => {
    for (const ruim of [null, 'x', 42, { erro: 'x' }, { data: 'x' }]) expect(() => mensagensDaReclamacao(ruim)).toThrow(ErroFormatoML);
  });

  it('limita: as 10 mais recentes, cada uma em 2000 caracteres', () => {
    const muitas = Array.from({ length: 15 }, (_, i) => ({
      sender_role: 'complainant',
      message: i === 14 ? 'x'.repeat(5000) : `m${i}`,
      date_created: new Date(Date.UTC(2026, 10, 1 + i)).toISOString(),
    }));
    const lidas = mensagensDaReclamacao(muitas);
    expect(lidas).toHaveLength(MAX_MENSAGENS_COMPRADOR);
    expect(lidas[0].texto).toBe('m5');
    expect(lidas.at(-1)?.texto).toBe('x'.repeat(MAX_TEXTO_MENSAGEM));
  });

  it('o caso real (RF-000013, 14/12): só mediação e loja, nenhuma do comprador; fica o texto da mediação', () => {
    const lidas = mensagensDaReclamacao([
      {
        sender_role: 'mediator',
        receiver_role: 'respondent',
        message: 'Olá! O comprador diz que a máquina do kit não funciona, mesmo depois de conferir a tomada, o cabo e a lubrificação.',
        date_created: '2026-11-03T10:00:00.000-03:00',
      },
      { sender_role: 'respondent', receiver_role: 'mediator', message: 'Vamos analisar o produto.', date_created: '2026-11-04T10:00:00.000-03:00' },
      { sender_role: 'mediator', receiver_role: 'respondent', message: 'Aguardamos a devolução.', date_created: '2026-12-11T10:00:00.000-03:00' },
    ]);
    expect(lidas.map((m) => [m.papel, m.texto.slice(0, 30)])).toEqual([
      ['mediador', 'Olá! O comprador diz que a máq'],
      ['mediador', 'Aguardamos a devolução.'],
    ]);
  });

  it('muitas mensagens: a primeira da mediação (a que repete a queixa) nunca sai, além das 10 mais recentes', () => {
    const muitas = [
      { sender_role: 'mediator', message: 'abertura', date_created: '2026-11-01T00:00:00Z' },
      ...Array.from({ length: 12 }, (_, i) => ({ sender_role: 'complainant', message: `c${i}`, date_created: new Date(Date.UTC(2026, 10, 2 + i)).toISOString() })),
    ];
    const lidas = mensagensDaReclamacao(muitas);
    expect(lidas).toHaveLength(MAX_MENSAGENS_COMPRADOR + 1);
    expect(lidas[0]).toMatchObject({ texto: 'abertura', papel: 'mediador' });
    expect(lidas[1].texto).toBe('c2');
  });
});

describe('ConectorML.obterMensagensComprador', () => {
  it('modo api, sobre o ML falso: GET /post-purchase/v1/claims/{id}/messages', async () => {
    const fetchFn = vi.fn(fetchFalsoML);
    const conector = new ConectorML({ sellerId: vendedorFalso(), cliente: criarClienteML({ accessToken: `${PREFIXO_TOKEN_FALSO}T`, fetchFn }) });
    const id = idReclamacaoFalsa(1);
    expect(await conector.obterMensagensComprador(id)).toEqual(DO_COMPRADOR);
    expect(new URL(String(fetchFn.mock.calls[0][0])).pathname).toBe(`/post-purchase/v1/claims/${id}/messages`);
  });

  it('recusa do ML lança ErroML', async () => {
    const conector = new ConectorML({ sellerId: vendedorFalso(), cliente: criarClienteML({ accessToken: `${PREFIXO_TOKEN_FALSO}T`, fetchFn: fetchFalsoML }) });
    // Cenário que não existe: o falso responde 404.
    await expect(conector.obterMensagensComprador('5012345678')).rejects.toBeInstanceOf(ErroML);
  });
});

describe('Bitbrain: caminho 15 (pedido de 11/12)', () => {
  const pelo = (empresa: string, sellerId: string) =>
    new ConectorML({ sellerId, cliente: criarClienteViaBitbrain({ url: URL_BITBRAIN_FALSO, token: TOKEN_BITBRAIN_FALSO, empresa, fetchFn: fetchBitbrainFalso }) });

  it('o falso aceita o caminho só sem query e tira os anexos e o resto', () => {
    const ok = (c: string) => caminhoPermitido(new URL(c, API_ML), '123');
    expect(ok('/post-purchase/v1/claims/5/messages')).toBe(true);
    expect(ok('/post-purchase/v1/claims/5/messages?x=1')).toBe(false);
    expect(ok('/post-purchase/v1/claims/abc/messages')).toBe(false);
    const limpo = semDadosPessoais('/post-purchase/v1/claims/5/messages', mensagensDoc) as Record<string, unknown>[];
    expect(Object.keys(limpo[0]).sort()).toEqual(['date_created', 'message', 'message_date', 'message_moderation', 'receiver_role', 'sender_role', 'stage', 'status']);
    expect(limpo[0].message_moderation).toEqual({ status: 'clean' });
    expect(JSON.stringify(limpo)).not.toMatch(/attachments|foto-fone/);
  });

  it('pelo Bitbrain falso, a conta de sempre lê as mensagens do comprador', async () => {
    const [loja1] = EMPRESAS_FALSAS;
    expect(await pelo(loja1.empresa, loja1.seller_id).obterMensagensComprador('5200000001')).toEqual(DO_COMPRADOR);
  });

  it('a rota sem o caminho (como a de produção hoje) dá ErroBitbrain "caminho"', async () => {
    const erro = await pelo(EMPRESA_FALSA_SEM_CATALOGO, SELLER_FALSO_SEM_CATALOGO).obterMensagensComprador('5200000001').catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(ErroBitbrain);
    expect(erro).toMatchObject({ motivo: 'caminho', status: 403 });
    expect(rotaSemMensagens(erro)).toBe(true);
  });
});

describe('lerMensagensComprador (a sincronização nunca cai por causa delas)', () => {
  const conectorQue = (falha: unknown) => ({ obterMensagensComprador: vi.fn(async () => Promise.reject(falha)) });

  it('lido: devolve as mensagens', async () => {
    expect(await lerMensagensComprador({ obterMensagensComprador: async () => DO_COMPRADOR }, '1')).toEqual(DO_COMPRADOR);
  });

  it('403 da rota do Bitbrain ("ainda não disponível"): null, sem erro no log e um só aviso por processo', async () => {
    const erro = vi.spyOn(console, 'error').mockImplementation(() => {});
    const aviso = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const conector = conectorQue(new ErroBitbrain(403, 'caminho', 'loja', '/post-purchase/v1/claims/1/messages'));
    expect(await lerMensagensComprador(conector, '1')).toBeNull();
    expect(await lerMensagensComprador(conector, '2')).toBeNull();
    expect(await lerMensagensComprador(conector, '3')).toBeNull();
    expect(erro).not.toHaveBeenCalled();
    expect(aviso).toHaveBeenCalledTimes(1);
    expect(String(aviso.mock.calls[0][0])).toContain('ainda não libera as mensagens');
  });

  it('outra falha (ML, rede, formato, outra recusa do Bitbrain): null e uma linha de erro, sem o corpo', async () => {
    const erro = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const falha of [
      new ErroML(403, '{"message":"forbidden","buyer":{"nickname":"FULANO"}}', '/post-purchase/v1/claims/1/messages'),
      new TypeError('fetch failed'),
      new ErroFormatoML('mensagens da reclamação', 'x'),
      new ErroBitbrain(504, 'fora_do_ar', 'loja'),
    ]) {
      expect(await lerMensagensComprador(conectorQue(falha), '1')).toBeNull();
    }
    expect(erro).toHaveBeenCalledTimes(4);
    expect(erro.mock.calls.map((c) => String(c[0])).join('\n')).not.toContain('FULANO');
  });
});
