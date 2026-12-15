import { z } from 'zod';

/**
 * Esquemas das respostas do ML. Toleram campos a mais (`looseObject`) e ids em número ou texto. As suposições
 * A1 a A11 do plano estão aqui e em mapeamento.ts.
 */
const id = z.union([z.number(), z.string().min(1)]).transform(String);
const idOuNulo = z
  .union([z.number(), z.string()])
  .nullish()
  .transform((v) => (v === null || v === undefined || v === '' ? null : String(v)));
const textoOuNulo = z
  .string()
  .nullish()
  .transform((v) => v ?? null);
const dataOuNula = z
  .string()
  .nullish()
  .transform((v) => {
    if (!v) return null;
    const data = new Date(v);
    return Number.isNaN(data.getTime()) ? null : data;
  });
const quantidade = z
  .union([z.number(), z.string()])
  .nullish()
  .transform((v) => (v === null || v === undefined ? null : String(v)));

function lista<T extends z.ZodType>(item: T) {
  return z
    .array(item)
    .nullish()
    .transform((v) => v ?? []);
}

export const esquemaReclamacao = z.looseObject({
  id,
  resource_id: idOuNulo,
  /** (extra, 14/12) O que o `resource_id` é ("order" = o pedido do ML). Tipo inesperado vira null. */
  resource: textoOuNulo.catch(null),
  status: textoOuNulo,
  type: textoOuNulo,
  stage: textoOuNulo,
  /** Código do motivo da reclamação (ex.: "PDD9949"); o texto vem de /claims/reasons/{id} (melhoria 1). Tipo inesperado vira null. */
  reason_id: idOuNulo.catch(null),
  players: lista(
    z.looseObject({
      role: textoOuNulo,
      type: textoOuNulo,
      user_id: idOuNulo,
      available_actions: lista(z.looseObject({ action: z.string(), due_date: dataOuNula, mandatory: z.boolean().nullish().catch(null) })),
    }),
  ),
  date_created: dataOuNula,
  last_updated: dataOuNula,
  related_entities: lista(z.string()),
});
export type ReclamacaoJson = z.output<typeof esquemaReclamacao>;

export const esquemaEnvioDevolucao = z.looseObject({
  shipment_id: id,
  status: textoOuNulo,
  tracking_number: textoOuNulo,
  type: textoOuNulo,
  destination: z
    .looseObject({ name: textoOuNulo })
    .nullish()
    .transform((v) => v ?? null),
});
export type EnvioDevolucaoJson = z.output<typeof esquemaEnvioDevolucao>;

export const esquemaDevolucao = z.looseObject({
  id,
  claim_id: idOuNulo,
  type: textoOuNulo,
  subtype: textoOuNulo,
  status: z.string().min(1),
  shipments: lista(esquemaEnvioDevolucao),
  orders: lista(
    z.looseObject({ order_id: id, item_id: idOuNulo, variation_id: idOuNulo, total_quantity: quantidade, return_quantity: quantidade }),
  ),
  date_created: dataOuNula,
  last_updated: dataOuNula,
  status_money: textoOuNulo.catch(null),
  related_entities: lista(z.string()).catch([]),
});
export type DevolucaoJson = z.output<typeof esquemaDevolucao>;

/** Campo de enriquecimento (extras): fora do formato vira vazio, sem derrubar a devolução. */
const textoTolerante = textoOuNulo.catch(null);
/** Texto com um número decimal ("59.90", "-1"): sem hexadecimal, binário, notação científica ou "Infinity". */
const NUMERO_DECIMAL = /^-?\d+(\.\d+)?$/;
/**
 * Ficha da venda (extra, E27): número, ou texto com um número decimal, finito; qualquer outra coisa vira null. A faixa
 * que a ficha aceita fica no mapeamento (quantidadeDaLinha e valorDaLinha).
 */
const numeroTolerante = z
  .union([z.number(), z.string()])
  .nullish()
  .transform((v) => {
    const n = typeof v === 'number' ? v : typeof v === 'string' && NUMERO_DECIMAL.test(v.trim()) ? Number(v.trim()) : Number.NaN;
    return Number.isFinite(n) ? n : null;
  })
  .catch(null);

export const esquemaPedido = z.looseObject({
  id,
  shipping: z.looseObject({ id: idOuNulo }).nullish().catch(null),
  // Ficha da venda (extra, E27): os campos novos são todos tolerantes. Um deles fora do formato vira vazio e nunca
  // derruba a sincronização nem o SKU (seller_sku), que já funcionava.
  status: textoTolerante,
  date_created: dataOuNula.catch(null),
  order_items: lista(
    z.looseObject({
      item: z.looseObject({ id: idOuNulo, seller_sku: textoOuNulo, seller_custom_field: textoOuNulo, variation_id: idOuNulo, title: textoTolerante }),
      quantity: numeroTolerante,
      unit_price: numeroTolerante,
    }),
  ),
});
export type PedidoJson = z.output<typeof esquemaPedido>;

const atributos = lista(z.looseObject({ id: z.string(), value_name: textoOuNulo }));
/** Produtos do ML (extra): título, fotos e miniatura. Campo fora do formato vira vazio, sem derrubar a devolução. */
export const esquemaAnuncio = z.looseObject({
  id,
  title: textoTolerante,
  /** Catálogo do ML (extra): `active` ou `paused` (o anúncio lido pelo lote). */
  status: textoTolerante,
  seller_custom_field: textoTolerante,
  secure_thumbnail: textoTolerante,
  thumbnail: textoTolerante,
  pictures: lista(z.looseObject({ id: idOuNulo.catch(null), url: textoTolerante, secure_url: textoTolerante })).catch([]),
  attributes: atributos,
  // Sem include_attributes=all o ML não manda os `attributes` da variação (GTIN, SELLER_SKU): eles podem faltar.
  // `attribute_combinations` (Cor, Tamanho...) e `picture_ids` vêm sempre.
  variations: lista(
    z.looseObject({
      id: idOuNulo,
      attributes: atributos,
      seller_custom_field: textoTolerante,
      attribute_combinations: lista(z.looseObject({ value_name: textoTolerante })).catch([]),
      picture_ids: lista(idOuNulo).catch([]),
    }),
  ),
});
export type AnuncioJson = z.output<typeof esquemaAnuncio>;

/** Catálogo do ML (extra): a busca `scan` dos anúncios do vendedor. O `scroll_id` vem nulo no fim. */
export const esquemaBuscaAnuncios = z.looseObject({
  results: z.array(z.string()),
  paging: z.looseObject({ total: z.number().int().nonnegative() }),
  scroll_id: z
    .string()
    .nullish()
    .transform((v) => v ?? null),
});

/** Catálogo do ML (extra): `/items/bulk` responde uma lista de { id, status_code (ou `code`, formato antigo), body }. */
export const esquemaLoteAnuncios = z.array(
  // `body` pode faltar: id que não existe vem `{}` (visto pelo Bitbrain em produção, 22/11).
  z.looseObject({ id: z.string().optional(), status_code: z.number().optional(), code: z.number().optional(), body: z.unknown().optional() }),
);

export const esquemaEnvio = z.looseObject({
  id,
  status: textoOuNulo,
  tracking_number: textoOuNulo,
  tracking_method: textoOuNulo,
  status_history: z
    .looseObject({ date_delivered: dataOuNula })
    .nullish()
    .transform((v) => v ?? null),
});

export const esquemaBuscaReclamacoes = z.looseObject({
  paging: z.looseObject({ total: z.number().int().nonnegative() }),
  data: z.array(z.looseObject({ id, last_updated: dataOuNula, related_entities: z.array(z.string()).nullish() })),
});

/** Suposição A15: o texto em português vem em `detail` (ou `description`); `name` costuma ser um código. */
export const esquemaMotivoReclamacao = z.looseObject({ detail: z.unknown().optional(), description: z.unknown().optional(), name: z.unknown().optional() });

/**
 * (extra, 11/12) GET /post-purchase/v1/claims/{id}/messages. A doc pública mostra uma lista; aceita também a lista dentro de
 * `data` ou `messages`. Cada mensagem é lida à parte (esquemaMensagemReclamacao): a que vier estranha é pulada, não derruba a lista.
 */
export const esquemaMensagensReclamacao = z.union([
  z.array(z.unknown()),
  z.looseObject({ data: z.array(z.unknown()) }).transform((v) => v.data),
  z.looseObject({ messages: z.array(z.unknown()) }).transform((v) => v.messages),
]);
/** Uma mensagem: quem mandou (`sender_role`), o texto (`message`) e a data. Anexos e o resto são ignorados. */
export const esquemaMensagemReclamacao = z.looseObject({
  sender_role: z.unknown().optional(),
  message: z.unknown().optional(),
  date_created: z.unknown().optional(),
  message_date: z.unknown().optional(),
  message_moderation: z.unknown().optional(),
});

/**
 * (extra, 14/12) Caminho 16, o chat do pós-venda: o ML devolve `{ paging, messages: [...] }`; aceita também `data` ou a lista
 * solta. Cada mensagem é lida à parte (mensagensDoChatPosVenda).
 */
/** (extra, 14/12) Só o `pack_id` do pedido (o chat do pós-venda é por pacote; sem pacote, o id do próprio pedido). */
export const esquemaPacoteDoPedido = z.looseObject({ pack_id: idOuNulo.optional().catch(null) });

export const esquemaChatPosVenda = z.union([
  z.array(z.unknown()),
  z.looseObject({ messages: z.array(z.unknown()) }).transform((v) => v.messages),
  z.looseObject({ data: z.array(z.unknown()) }).transform((v) => v.data),
]);

export const esquemaMotivos = z.array(z.looseObject({ id: z.string() }));
export const esquemaArquivoEnviado = z.looseObject({ file_name: z.string().min(1) });
export const esquemaNotaVenda = z.looseObject({ id });

/** Suposição A17: GET /post-purchase/v1/claims/{id}/affects-reputation. */
export const esquemaReputacao = z.looseObject({ affects_reputation: textoOuNulo });

const esquemaRevisao = z.looseObject({
  resource_reviews: lista(z.looseObject({ product_condition: textoOuNulo, stage: textoOuNulo })),
});
/** Suposição A16: GET /post-purchase/v1/returns/{id}/reviews traz { reviews: [...] } ou a lista direto. Sai sempre a lista. */
export const esquemaRevisoes = z.union([z.array(esquemaRevisao), z.looseObject({ reviews: lista(esquemaRevisao) }).transform((v) => v.reviews)]);

/** Suposição A18: envio da venda; logistic_type no formato antigo, logistic.type no novo (x-format-new). */
export const esquemaEnvioVenda = z.looseObject({
  logistic_type: textoOuNulo,
  logistic: z.looseObject({ type: textoOuNulo }).nullish().catch(null),
});

/**
 * Ficha da venda (extra, E27): o id e o status do mesmo envio da venda, num esquema à parte e tolerante. Um campo fora
 * do formato vira null sem mexer no Full (esquemaEnvioVenda), e o Full fora do formato não apaga a situação do envio.
 */
export const esquemaSituacaoEnvioVenda = z.looseObject({ id: idOuNulo.catch(null), status: textoTolerante });
