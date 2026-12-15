import { TOKEN_BITBRAIN_FALSO, URL_BITBRAIN_FALSO } from '@/lib/env';
import { API_ML } from '../mercadolivre/cliente';
import { fetchFalsoML, PREFIXO_TOKEN_FALSO } from '../mercadolivre/falso';
import { CAMINHO_EMPRESAS, CAMINHO_ML, CAMINHO_USUARIO } from './cliente';
import { CAMINHO_SUPORTE } from '@/modules/suporte/contrato';
import { respostaSuporteFalso } from './falso-suporte';

/**
 * Bitbrain falso (D3): só para testes e e2e, e só vale com PERMITIR_FALSOS=1 (lerEnv e fetchDoBitbrain conferem).
 * Imita o contrato docs/integracao/bitbrain-rota-devolucoes.md por cima do ML falso: Bearer, /empresas, lista fechada,
 * dados pessoais tirados e o mesmo código HTTP. Sem estado, como o ML falso (o servidor e o worker respondem igual).
 */
export const EMPRESAS_FALSAS = [
  { empresa: 'loja-falsa-1', nome: 'Loja Falsa 1', seller_id: '123456789' },
  { empresa: 'loja-falsa-2', nome: 'Loja Falsa 2', seller_id: '223456789' },
] as const;
/** Fica fora do /empresas; todo /ml dela dá 504, como a falha de rede entre o Bitbrain e o ML ("uma conta que falha não para as outras", D6). */
export const EMPRESA_FALSA_FORA_DO_AR = 'loja-falsa-fora';
/**
 * (extra, catálogo) Fica fora do /empresas, como a de cima; lê tudo o que o contrato de antes lia, mas os caminhos 13 e 14
 * dão 403, como a rota do Bitbrain antes do adendo do catálogo. Os testes a inserem em contas_bitbrain.
 * (extra, 11/12) O caminho 15 (mensagens da reclamação) também dá 403 para ela, como a rota de produção hoje.
 */
export const EMPRESA_FALSA_SEM_CATALOGO = 'loja-falsa-sem-catalogo';
export const SELLER_FALSO_SEM_CATALOGO = '423456789';
/** (extra) Ids do /usuario: o 999 foi desligado no Bitbrain; o 500 faz a rota responder 502; qualquer outro está ativo. */
export const USUARIO_FALSO_DESLIGADO = '999';
export const USUARIO_FALSO_FORA_DO_AR = '500';
/** O que a busca de cada empresa acha: ids fixos dos cenários do ML falso (5<c><seq>). Os bancos de teste começam vazios. */
export const RECLAMACOES_FALSAS_POR_EMPRESA: Record<string, string[]> = {
  'loja-falsa-1': ['5200000001'],
  'loja-falsa-2': ['5500000002'],
};

/**
 * (extra, 11/12) Pedidos falsos que só a conta dona abre, como no ML (200 na dona; 403 `order_not_belongs_to_caller` nas outras):
 * o 6º dígito do pedido (a posição do item, 0 ou 1 nos cenários) vale 7 para a loja-falsa-1 e 8 para a loja-falsa-2. O resto
 * do pedido é o do cenário (`20000<i>0<c><seq>`), lido com a posição 0. Os outros pedidos continuam abrindo em qualquer conta.
 */
const DONA_DO_PEDIDO_FALSO: Record<string, string> = { '7': 'loja-falsa-1', '8': 'loja-falsa-2' };
const PEDIDO_COM_DONA = /^\/orders\/20000([78])0([1-9]\d{8})$/;

/** O pedido falso (do cenário 1: um fone, MLF-FONE-01) que só a conta `empresa` abre. `seq`: 8 dígitos, único no teste. */
export function pedidoFalsoSoDaConta(empresa: 'loja-falsa-1' | 'loja-falsa-2', seq: string): string {
  return `20000${empresa === 'loja-falsa-1' ? '7' : '8'}01${seq}`;
}

function respostaJson(corpo: unknown, status = 200): Response {
  return new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } });
}

/** (extra, 11/12) Caminho 15, pedido novo ao Bitbrain: as mensagens da reclamação (contrato, seção "Pedido: mensagens da reclamação"). */
const CAMINHO_MENSAGENS = /^\/post-purchase\/v1\/claims\/\d+\/messages$/;
/** Os campos de cada mensagem que a rota devolve: sem anexos e sem o resto. */
const CAMPOS_MENSAGEM = ['sender_role', 'receiver_role', 'message', 'date_created', 'message_date', 'status', 'stage'] as const;

/** (extra, 14/12) Caminho 16, pedido novo ao Bitbrain: o chat do pós-venda do pacote (contrato, seção "Pedido: chat do pós-venda"). */
const CAMINHO_CHAT = /^\/messages\/packs\/\d+\/sellers\/(\d+)$/;
/** O texto do chat sem e-mail e sem telefone (o Bitbrain troca por "[removido]"). */
function textoSemContato(texto: unknown): unknown {
  if (typeof texto !== 'string') return texto;
  return texto.replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[removido]').replace(/\+?\d[\d\s().-]{7,}\d/g, '[removido]');
}

const SIMPLES: RegExp[] = [
  /^\/post-purchase\/v1\/claims\/\d+$/,
  /^\/post-purchase\/v2\/claims\/\d+\/returns$/,
  /^\/post-purchase\/v1\/claims\/\d+\/affects-reputation$/,
  /^\/post-purchase\/v1\/returns\/\d+\/reviews$/,
  /^\/post-purchase\/v1\/claims\/reasons\/[A-Z0-9]+$/,
  /^\/orders\/\d+$/,
  /^\/items\/MLB\d+$/,
  /^\/shipments\/\d+$/,
  /^\/invoices\/orders\/\d+$/,
  CAMINHO_MENSAGENS,
];
/** Catálogo (extra): o contrato docs/integracao/bitbrain-rota-catalogo.md, caminhos 13 e 14. */
const MAX_CAMINHO = 2000;
const ATRIBUTOS_LOTE = new Set(['body.id', 'body.title', 'body.status', 'body.pictures', 'body.secure_thumbnail', 'body.attributes', 'body.variations', 'body.seller_custom_field']);

/** Cada parâmetro uma vez: devolve as entradas, ou null se algum se repete. */
function parametrosUnicos(q: URLSearchParams): Map<string, string> | null {
  const mapa = new Map<string, string>();
  for (const [k, v] of q) {
    if (mapa.has(k)) return null;
    mapa.set(k, v);
  }
  return mapa;
}

function buscaDeAnunciosPermitida(q: URLSearchParams): boolean {
  const p = parametrosUnicos(q);
  if (!p || [...p.keys()].some((k) => !['search_type', 'scroll_id', 'limit', 'status'].includes(k))) return false;
  if (p.get('search_type') !== 'scan') return false;
  const limite = p.get('limit');
  if (limite !== undefined && !(/^[0-9]{1,3}$/.test(limite) && Number(limite) >= 1 && Number(limite) <= 100)) return false;
  const status = p.get('status');
  if (status !== undefined && status !== 'active' && status !== 'paused') return false;
  const scroll = p.get('scroll_id');
  return scroll === undefined || /^[A-Za-z0-9+/=:._-]{1,1500}$/.test(scroll);
}

function loteDeAnunciosPermitido(q: URLSearchParams): boolean {
  const p = parametrosUnicos(q);
  if (!p || [...p.keys()].some((k) => !['ids', 'attributes', 'include_attributes'].includes(k))) return false;
  const lista = (p.get('ids') ?? '').split(',');
  if (lista.length < 1 || lista.length > 20 || new Set(lista).size !== lista.length || !lista.every((i) => /^MLB[0-9]{1,20}$/.test(i))) return false;
  const atributos = p.get('attributes');
  if (atributos !== undefined && !atributos.split(',').every((a) => ATRIBUTOS_LOTE.has(a))) return false;
  const todos = p.get('include_attributes');
  return todos === undefined || todos === 'all';
}

const DO_VENDEDOR: RegExp[] = [/^\/users\/(\d+)\/invoices\/orders\/\d+$/, /^\/users\/(\d+)\/invoices\/documents\/xml\/[A-Za-z0-9_-]+\/authorized$/];
const PARAMETROS_BUSCA = new Set(['player_user_id', 'player_role', 'range', 'limit', 'offset']);

/** A lista fechada do contrato: os formatos de 1 a 16 (o 15 é o pedido de 11/12, o 16 o de 14/12), só GET, {seller} igual ao da empresa e só os parâmetros da busca. */
export function caminhoPermitido(alvo: URL, sellerId: string): boolean {
  const caminho = alvo.pathname;
  if (decodeURIComponent(alvo.pathname + alvo.search).length > MAX_CAMINHO) return false;
  const busca = /^\/users\/(\d+)\/items\/search$/.exec(caminho);
  if (busca) return busca[1] === sellerId && buscaDeAnunciosPermitida(alvo.searchParams);
  if (caminho === '/items/bulk') return loteDeAnunciosPermitido(alvo.searchParams);
  if (/^\/items\/MLB\d+$/.test(caminho) && alvo.search) {
    const p = parametrosUnicos(alvo.searchParams);
    return !!p && p.size === 1 && p.get('include_attributes') === 'all';
  }
  if (caminho === '/post-purchase/v1/claims/search') {
    const q = alvo.searchParams;
    if ([...q.keys()].some((k) => !PARAMETROS_BUSCA.has(k))) return false;
    const limite = Number(q.get('limit') ?? '');
    const offset = Number(q.get('offset') ?? '0');
    return (
      q.get('player_user_id') === sellerId &&
      q.get('player_role') === 'respondent' &&
      /^last_updated:after:.+$/.test(q.get('range') ?? '') &&
      Number.isInteger(limite) &&
      limite >= 1 &&
      limite <= 100 &&
      Number.isInteger(offset) &&
      offset >= 0 &&
      offset <= 9900
    );
  }
  const chat = CAMINHO_CHAT.exec(caminho);
  if (chat) {
    const p = parametrosUnicos(alvo.searchParams);
    return chat[1] === sellerId && !!p && p.size === 2 && p.get('tag') === 'post_sale' && p.get('mark_as_read') === 'false';
  }
  if (alvo.search) return false;
  if (SIMPLES.some((r) => r.test(caminho))) return true;
  return DO_VENDEDOR.some((r) => r.exec(caminho)?.[1] === sellerId);
}

type Objeto = Record<string, unknown>;
const ehObjeto = (v: unknown): v is Objeto => typeof v === 'object' && v !== null && !Array.isArray(v);
function apenas(valor: unknown, chaves: readonly string[]): Objeto {
  if (!ehObjeto(valor)) return {};
  return Object.fromEntries(chaves.filter((c) => c in valor).map((c) => [c, valor[c]]));
}
const CAMPOS_PEDIDO = ['id', 'status', 'date_created', 'pack_id', 'tags'] as const;
const CAMPOS_ITEM = ['id', 'title', 'seller_sku', 'seller_custom_field', 'variation_id'] as const;
const CAMPOS_ENVIO = ['id', 'status', 'substatus', 'tracking_number', 'tracking_method', 'logistic_type', 'status_history', 'date_created', 'last_updated'] as const;

function devolucaoSemEndereco(d: unknown): unknown {
  if (!ehObjeto(d) || !Array.isArray(d.shipments)) return d;
  return {
    ...d,
    shipments: d.shipments.map((s) => {
      if (!ehObjeto(s) || !ehObjeto(s.destination)) return s;
      return { ...s, destination: { name: s.destination.name ?? null } };
    }),
  };
}

/** Seção "Dados pessoais" do contrato: o que sai em /orders, /shipments e /returns. O resto vai como veio. */
export function semDadosPessoais(caminho: string, corpo: unknown): unknown {
  if (/^\/orders\/\d+$/.test(caminho) && ehObjeto(corpo)) {
    const itens = Array.isArray(corpo.order_items) ? corpo.order_items : [];
    return {
      ...apenas(corpo, CAMPOS_PEDIDO),
      ...(ehObjeto(corpo.shipping) ? { shipping: { id: corpo.shipping.id ?? null } } : {}),
      order_items: itens.map((l) => (ehObjeto(l) ? { item: apenas(l.item, CAMPOS_ITEM), quantity: l.quantity, unit_price: l.unit_price } : l)),
    };
  }
  if (/^\/shipments\/\d+$/.test(caminho)) return apenas(corpo, CAMPOS_ENVIO);
  if (CAMINHO_MENSAGENS.test(caminho) && Array.isArray(corpo)) {
    return corpo.map((m) => ({
      ...apenas(m, CAMPOS_MENSAGEM),
      ...(ehObjeto(m) && ehObjeto(m.message_moderation) ? { message_moderation: { status: m.message_moderation.status ?? null } } : {}),
    }));
  }
  const chat = CAMINHO_CHAT.exec(caminho);
  if (chat && ehObjeto(corpo) && Array.isArray(corpo.messages)) {
    const papel = (lado: unknown) => (ehObjeto(lado) && lado.user_id !== undefined ? (String(lado.user_id) === chat[1] ? 'seller' : 'buyer') : null);
    return {
      messages: corpo.messages.map((m) =>
        ehObjeto(m)
          ? {
              from_role: papel(m.from),
              to_role: papel(m.to),
              text: textoSemContato(m.text),
              message_date: { created: ehObjeto(m.message_date) ? (m.message_date.created ?? null) : null },
              status: m.status ?? null,
              ...(ehObjeto(m.message_moderation) ? { message_moderation: { status: m.message_moderation.status ?? null } } : {}),
            }
          : m,
      ),
    };
  }
  if (/^\/post-purchase\/v2\/claims\/\d+\/returns$/.test(caminho)) return Array.isArray(corpo) ? corpo.map(devolucaoSemEndereco) : devolucaoSemEndereco(corpo);
  return corpo;
}

function buscaFalsa(empresa: string, alvo: URL): Response {
  const ids = RECLAMACOES_FALSAS_POR_EMPRESA[empresa] ?? [];
  const offset = Number(alvo.searchParams.get('offset') ?? 0);
  const agora = new Date().toISOString();
  return respostaJson({
    paging: { total: ids.length, offset, limit: 100 },
    data: offset > 0 ? [] : ids.map((id) => ({ id: Number(id), last_updated: agora, related_entities: ['return'] })),
  });
}

export const fetchBitbrainFalso: typeof fetch = async (entrada, init) => {
  const url = new URL(entrada instanceof Request ? entrada.url : String(entrada));
  if (url.origin !== new URL(URL_BITBRAIN_FALSO).origin) return respostaJson({ detail: 'Not Found' }, 404);
  if (new Headers(init?.headers).get('authorization') !== `Bearer ${TOKEN_BITBRAIN_FALSO}`) return respostaJson({ erro: 'token inválido' }, 401);
  if (url.pathname === CAMINHO_EMPRESAS) return respostaJson({ empresas: EMPRESAS_FALSAS });
  if (url.pathname === CAMINHO_USUARIO) {
    const id = url.searchParams.get('id') ?? '';
    if (id === USUARIO_FALSO_FORA_DO_AR) return respostaJson({ erro: 'rota fora do ar' }, 502);
    return respostaJson({ ativo: id !== USUARIO_FALSO_DESLIGADO });
  }
  // (extra, E39) As rotas de suporte do Bitbrain falso.
  if (url.pathname.startsWith(`${CAMINHO_SUPORTE}/`)) return respostaSuporteFalso(url, init);
  if (url.pathname !== CAMINHO_ML) return respostaJson({ detail: 'Not Found' }, 404);
  const empresa = url.searchParams.get('empresa') ?? '';
  const caminho = url.searchParams.get('caminho') ?? '';
  if (empresa === EMPRESA_FALSA_FORA_DO_AR) return respostaJson({ message: 'gateway timeout', error: 'gateway_timeout', status: 504 }, 504);
  const dados = EMPRESAS_FALSAS.find((e) => e.empresa === empresa) ?? (empresa === EMPRESA_FALSA_SEM_CATALOGO ? { seller_id: SELLER_FALSO_SEM_CATALOGO } : undefined);
  if (!dados || !caminho.startsWith('/')) return respostaJson({ erro: 'empresa sem conta do ML' }, 404);
  const alvo = new URL(caminho, API_ML);
  if (!caminhoPermitido(alvo, dados.seller_id)) return respostaJson({ erro: 'caminho não permitido' }, 403);
  if (empresa === EMPRESA_FALSA_SEM_CATALOGO && (/^\/users\/\d+\/items\/search$/.test(alvo.pathname) || alvo.pathname === '/items/bulk' || CAMINHO_MENSAGENS.test(alvo.pathname) || CAMINHO_CHAT.test(alvo.pathname))) {
    return respostaJson({ erro: 'caminho não permitido' }, 403);
  }
  if (alvo.pathname === '/post-purchase/v1/claims/search') return buscaFalsa(empresa, alvo);
  const comDona = PEDIDO_COM_DONA.exec(alvo.pathname);
  if (comDona) {
    if (DONA_DO_PEDIDO_FALSO[comDona[1]] !== empresa) {
      return respostaJson({ message: 'The order does not belong to the caller', error: 'order_not_belongs_to_caller', status: 403 }, 403);
    }
    const pedido = alvo.pathname.slice('/orders/'.length);
    const r = await fetchFalsoML(`${API_ML}/orders/200000${pedido.slice(6)}`, { headers: { authorization: `Bearer ${PREFIXO_TOKEN_FALSO}BITBRAIN` } });
    if (!r.ok) return new Response(await r.text(), { status: r.status, headers: { 'content-type': 'application/json' } });
    const corpo = (await r.json()) as Record<string, unknown>;
    return respostaJson(semDadosPessoais('/orders/1', { ...corpo, id: Number(pedido) }));
  }
  const resposta = await fetchFalsoML(`${API_ML}${alvo.pathname}${alvo.search}`, {
    headers: { authorization: `Bearer ${PREFIXO_TOKEN_FALSO}BITBRAIN`, ...(alvo.pathname.startsWith('/shipments/') ? { 'x-format-new': 'true' } : {}) },
  });
  const tipo = resposta.headers.get('content-type') ?? 'application/json';
  const texto = await resposta.text();
  if (!resposta.ok || !tipo.includes('json')) return new Response(texto, { status: resposta.status, headers: { 'content-type': tipo } });
  return respostaJson(semDadosPessoais(alvo.pathname, JSON.parse(texto)), resposta.status);
};

/**
 * D3: o Bitbrain falso só com a URL de testes E PERMITIR_FALSOS=1; fora disso, o fetch de verdade (a URL .invalid não resolve).
 * Regra única: usada pelo conector do ML e pela conferência de hora em hora das contas (extra).
 */
export function fetchParaUrlDoBitbrain(url: string, permitirFalsos: boolean): typeof fetch {
  return url === URL_BITBRAIN_FALSO && permitirFalsos ? fetchBitbrainFalso : fetch;
}
