import type { AfetaReputacao, CondicaoTriagem, SituacaoDinheiro } from '@/modules/mercado-livre/dominio';
import type { DevolucaoExterna, MarketplaceConnector } from '../tipos';
import type { AnuncioJson } from './esquemas';

/** Os 5 extras (integração Bitbrain §4.5). Nulo = o ML não informou. */
export type ExtrasML = {
  acaoPendente: string | null;
  urgente: boolean | null;
  afetaReputacao: AfetaReputacao | null;
  ehFull: boolean | null;
  triagemCondicao: CondicaoTriagem | null;
  triagemEtapa: string | null;
  dinheiro: SituacaoDinheiro | null;
};

/**
 * Produtos do ML (extra): o que o anúncio de um item da devolução diz do produto. A sincronização cadastra o SKU que falta
 * e completa só os campos vazios do que já existe (modules/mercado-livre/produtos-anuncio.ts).
 */
export type ProdutoDoAnuncioML = {
  /** O mesmo SKU do item da devolução (ainda sem a normalização do cadastro). */
  sku: string;
  /** Id do anúncio (MLB...). */
  mlItemId: string;
  /** Título do anúncio. */
  descricao: string | null;
  /** GTIN válido (variação primeiro, depois o anúncio). */
  ean: string | null;
  /** Foto principal, só https. */
  fotoUrl: string | null;
};

/**
 * Ficha da venda (extra, emenda E27): um item do pedido do ML. Nulo = o ML não informou ou mandou fora do formato.
 * Só estes campos são gravados (vendas_ml.itens): nada do comprador.
 */
export type ItemVendaML = {
  /** Id do anúncio (MLB...). */
  anuncioId: string | null;
  /** Título do anúncio na venda. */
  titulo: string | null;
  /** seller_sku (ou seller_custom_field), como veio do ML. */
  sku: string | null;
  variacaoId: string | null;
  quantidade: number | null;
  /** Valor unitário em reais (unit_price). */
  valorUnitario: number | null;
};

/**
 * Ficha da venda (extra, emenda E27): o básico de um pedido do ML, tirado do GET /orders/{id} e do envio da venda que a
 * sincronização já lia (nenhuma chamada nova). Situações em código do ML (ex.: "paid", "delivered").
 */
export type VendaML = {
  pedidoId: string;
  vendidaEm: Date | null;
  situacao: string | null;
  situacaoEnvio: string | null;
  itens: ItemVendaML[];
};

/** (extra, 14/12) Quem escreveu: o comprador ou a mediação do ML (o assistente/mediador). A loja nunca é guardada. */
export type PapelMensagemML = 'comprador' | 'mediador';

/**
 * (extra, 11/12) Uma mensagem guardada da reclamação do ML (GET /post-purchase/v1/claims/{id}/messages) ou do chat do pós-venda
 * (caminho 16): só o texto e a data, sem anexos nem nome. Vai ao jsonb como está (por isso a data em ISO).
 * (extra, 14/12) `papel`: ausente nas linhas gravadas antes de 14/12, que eram só do comprador (lidas como `comprador`).
 */
export type MensagemCompradorML = {
  texto: string;
  /** ISO 8601; null quando o ML não mandou uma data válida. */
  enviadaEm: string | null;
  papel?: PapelMensagemML;
};

/** O que o sistema sabe de uma reclamação do ML. `devolucao` é null quando a reclamação não tem devolução. */
export type DadosDevolucaoML = {
  reclamacaoId: string;
  statusReclamacao: string | null;
  /** `reason_id` da reclamação (ex.: "PDD9949"); o texto vem de `obterMotivoReclamacao` (melhoria 1). */
  motivoId: string | null;
  subtipo: string | null;
  statusDevolucao: string | null;
  atualizadaEm: Date | null;
  devolucao: DevolucaoExterna | null;
  extras: ExtrasML;
  /** Um por item da devolução cujo anúncio foi lido (extra); vazio sem devolução. */
  produtos: ProdutoDoAnuncioML[];
  /** Ficha da venda (extra, E27): um por pedido lido; vazio sem devolução ou quando o ML recusou o pedido. */
  vendas: VendaML[];
  /**
   * (extra, 11/12) As mensagens da reclamação (do comprador e, desde 14/12, da mediação do ML), lidas à parte
   * (obterMensagensComprador) antes de gravar. Ausente ou null = não lidas (recusa, rede, rota do Bitbrain sem o caminho): a
   * gravação mantém as que já havia e não marca a leitura.
   */
  mensagensComprador?: MensagemCompradorML[] | null;
  /**
   * (extra, 14/12) O chat do pós-venda do pedido (caminho 16): só as mensagens do comprador. Ausente ou null = não lido.
   */
  chatPosVenda?: MensagemCompradorML[] | null;
  /**
   * (extra, 14/12) O pedido do ML da reclamação (`resource_id` com `resource` = "order"). Ausente = este conector não diz
   * (a gravação não marca a reclamação como lida); null = a reclamação não traz o pedido.
   */
  pedidoId?: string | null;
};

export type ReclamacaoAtualizada = { reclamacaoId: string; atualizadaEm: Date | null };

/** O MarketplaceConnector (contrato §5.3) mais o que só o ML tem: o estado da reclamação e a lista para a varredura. */
export interface ConectorMercadoLivre extends MarketplaceConnector {
  readonly sellerId: string;
  obterReclamacao(reclamacaoId: string): Promise<DadosDevolucaoML>;
  reclamacoesAtualizadasDesde(desde: Date): AsyncIterable<ReclamacaoAtualizada>;
  /** Texto do motivo da reclamação. Erro do ML ou da rede lança (quem chama decide); formato desconhecido → null. */
  obterMotivoReclamacao(motivoId: string): Promise<string | null>;
  /**
   * (extra, 11/12) As mensagens da reclamação: (extra, 14/12) as do comprador e as da mediação do ML, com o papel; nunca as da
   * loja. Só o texto (sem anexos), da mais antiga para a mais nova, as 10 mais recentes (mais a primeira da mediação, que
   * repete a queixa do comprador) e 2000 caracteres cada. Erro do ML, da rede ou da rota do Bitbrain lança (quem chama
   * decide); resposta fora do formato lança ErroFormatoML.
   */
  obterMensagensComprador(reclamacaoId: string): Promise<MensagemCompradorML[]>;
  /**
   * (extra, 14/12) O chat do pós-venda do pedido (fora da reclamação): GET /orders/{id} para o `pack_id` (sem ele, o próprio
   * pedido) e o caminho 16, GET /messages/packs/{pack}/sellers/{seller}?tag=post_sale&mark_as_read=false (nunca marca como
   * lida). Só as mensagens do comprador, as 10 mais recentes, 2000 caracteres cada. Erros lançam (quem chama decide).
   */
  obterChatPosVenda(pedidoId: string): Promise<MensagemCompradorML[]>;
  /**
   * (extra, 14/12) Só o pedido do ML da reclamação, numa chamada (GET /post-purchase/v1/claims/{id}): a busca das reclamações
   * antigas (`ml.pedidos-reclamacoes`). Null = a reclamação não é de um pedido. Erro do ML, da rede ou da rota lança.
   */
  obterPedidoDaReclamacao(reclamacaoId: string): Promise<string | null>;
  /**
   * (extra, etiqueta amarela pelo pedido do ML) O básico de um pedido da conta (GET /orders/{id}), sem dados do comprador.
   * Pedido que não existe ou não é da conta (403 not_owned_order, 404 e as outras recusas definitivas) → null; 429, 5xx
   * e erro de rede lançam (quem chama decide).
   */
  obterVenda(pedidoId: string): Promise<VendaML | null>;
  /** (extra, catálogo do ML) Ids dos anúncios `active` ou `paused` do vendedor (busca scan, esgotada até o fim). */
  buscarAnunciosDaConta(status: 'active' | 'paused', opcoes?: { aoChamar?: () => Promise<void> }): Promise<{ ids: string[]; total: number }>;
  /** (extra, catálogo do ML) Lê até 20 anúncios de uma vez; o que o ML não devolve com 200 conta em `falhas`. */
  lerAnunciosEmLote(ids: string[]): Promise<{ anuncios: AnuncioJson[]; falhas: number }>;
}

export function ehConectorML(c: MarketplaceConnector | null): c is ConectorMercadoLivre {
  return c !== null && c.canal === 'MERCADO_LIVRE' && typeof (c as Partial<ConectorMercadoLivre>).obterReclamacao === 'function';
}
