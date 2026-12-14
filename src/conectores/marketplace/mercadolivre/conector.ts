import type { DevolucaoExterna, ResultadoConferencia } from '../tipos';
import { ErroML, type ClienteML } from './cliente';
import { formatarDataML } from './datas';
import { ehRecusaDefinitiva, ErroMotivoIndisponivel, logErroML } from './erros';
import { esquemaAnuncio, esquemaArquivoEnviado, esquemaBuscaAnuncios, esquemaBuscaReclamacoes, esquemaLoteAnuncios, esquemaDevolucao, esquemaMotivos, esquemaNotaVenda, esquemaPacoteDoPedido, esquemaPedido, esquemaReclamacao } from './esquemas';
import { analisar, ErroFormatoML, escolherEnvio, idEnvioDaVenda, mapearReclamacao, mensagensDaReclamacao, mensagensDoChatPosVenda, pedidoDaReclamacao, temDevolucao, textoMotivoReclamacao, vendasDosPedidos } from './mapeamento';
import type { AnuncioJson } from './esquemas';
import type { ConectorMercadoLivre, DadosDevolucaoML, MensagemCompradorML, ReclamacaoAtualizada, VendaML } from './tipos';

/** Spec §7.2: `limit` no máximo 100 e `offset + limit` abaixo de 10000. */
export const ITENS_POR_PAGINA = 100;
export const LIMITE_OFFSET_BUSCA = 10_000;
const NOVO_FORMATO = { 'x-format-new': 'true' };

export class ErroReclamacaoSemDevolucao extends Error {
  readonly reclamacaoId: string;

  constructor(reclamacaoId: string) {
    super(`A reclamação ${reclamacaoId} do Mercado Livre não tem devolução.`);
    this.name = 'ErroReclamacaoSemDevolucao';
    this.reclamacaoId = reclamacaoId;
  }
}

/** Catálogo do ML (extra): a busca scan passou da trava de páginas sem chegar ao fim (scroll sem fim). */
export class ErroBuscaSemFim extends Error {
  constructor() {
    super('A busca dos anúncios do Mercado Livre não chegou ao fim.');
    this.name = 'ErroBuscaSemFim';
  }
}

/** Lote do `/items/bulk`: o contrato aceita de 1 a 20 ids. */
export const MAXIMO_POR_LOTE = 20;
/** 50 é o menor tamanho de página da doc do scan; a trava de páginas conta com ele. */
const POR_PAGINA_MIN_SCAN = 50;

/**
 * Catálogo do ML (extra): o cliente direto guarda o caminho COM a query em ErroML (scroll_id e ids), e o log o imprime.
 * Quem lê catálogo relança o erro sem a query, nos dois transportes.
 */
async function semQueryNoErro<T>(leitura: () => Promise<T>): Promise<T> {
  try {
    return await leitura();
  } catch (erro) {
    if (erro instanceof ErroML && erro.caminho.includes('?')) throw new ErroML(erro.status, erro.corpo, erro.caminho.split('?')[0], erro.empresa);
    throw erro;
  }
}

/** Corpo da revisão com problema (spec §7.4). A chave `reason_id` é a suposição A6. */
export function corpoRevisaoComProblema(r: Extract<ResultadoConferencia, { tipo: 'PROBLEMA' }>, arquivos: string[]): Record<string, unknown> {
  const corpo: Record<string, unknown> = { reason_id: r.motivo, message: r.mensagem, attachments: arquivos };
  if (r.pedido) corpo.order_id = Number.isSafeInteger(Number(r.pedido)) ? Number(r.pedido) : r.pedido;
  return corpo;
}

/**
 * O MarketplaceConnector do Mercado Livre (contrato §5.3). `obter` e `obterReclamacao` recebem o claim_id;
 * `enviarResultadoConferencia` recebe o return_id (decisão 1 do plano).
 */
/** Recusa da rota do Bitbrain por caminho fora da lista (ErroBitbrain 'caminho'). Pelo nome, para não importar o cliente do Bitbrain aqui. */
function rotaRecusouOCaminho(erro: unknown): boolean {
  return erro instanceof Error && erro.name === 'ErroBitbrain' && (erro as { motivo?: unknown }).motivo === 'caminho';
}

export class ConectorML implements ConectorMercadoLivre {
  readonly canal = 'MERCADO_LIVRE' as const;
  readonly sellerId: string;
  private readonly cliente: ClienteML;

  constructor(p: { sellerId: string; cliente: ClienteML }) {
    this.sellerId = p.sellerId;
    this.cliente = p.cliente;
  }

  /** Dado de enriquecimento (pedido, anúncio, envio, nota): uma recusa do ML não impede o resto. */
  private async opcional(caminho: string, cabecalhos?: Record<string, string>): Promise<unknown> {
    try {
      return await this.cliente.get(caminho, cabecalhos);
    } catch (erro) {
      if (!ehRecusaDefinitiva(erro)) throw erro;
      logErroML('dado opcional', erro);
      return null;
    }
  }

  /**
   * Anúncio de um item da devolução. include_attributes=all: sem ele a variação não traz `attributes` (SELLER_SKU, GTIN).
   * (extra) Se a rota do Bitbrain recusar o parâmetro (403 "caminho não permitido", adendo não publicado), relê sem ele:
   * a sincronização das devoluções não pode parar por causa de um dado a mais.
   */
  private async anuncioDaDevolucao(item: string): Promise<unknown> {
    const caminho = `/items/${encodeURIComponent(item)}`;
    try {
      return await this.opcional(`${caminho}?include_attributes=all`);
    } catch (erro) {
      if (!rotaRecusouOCaminho(erro)) throw erro;
      return this.opcional(caminho);
    }
  }

  async obterReclamacao(reclamacaoId: string): Promise<DadosDevolucaoML> {
    const id = encodeURIComponent(reclamacaoId);
    const reclamacao = await this.cliente.get(`/post-purchase/v1/claims/${id}`);
    const semDevolucao = { reclamacao, devolucao: null, pedidos: [], anuncios: [], envio: null };
    if (!temDevolucao(analisar(esquemaReclamacao, reclamacao, 'reclamação').related_entities)) return mapearReclamacao(semDevolucao);

    const resposta = await this.cliente.get(`/post-purchase/v2/claims/${id}/returns`);
    const devolucao: unknown = Array.isArray(resposta) ? (resposta[0] ?? null) : resposta;
    if (devolucao === null) return mapearReclamacao(semDevolucao);
    const d = analisar(esquemaDevolucao, devolucao, 'devolução');

    const pedidos: unknown[] = [];
    for (const pedido of new Set(d.orders.map((o) => o.order_id))) {
      const p = await this.opcional(`/orders/${encodeURIComponent(pedido)}`);
      if (p !== null) pedidos.push(p);
    }
    const anuncios: unknown[] = [];
    for (const item of new Set(d.orders.flatMap((o) => (o.item_id ? [o.item_id] : [])))) {
      const a = await this.anuncioDaDevolucao(item);
      if (a !== null) anuncios.push(a);
    }
    const envioDevolucao = escolherEnvio(d);
    const envio = envioDevolucao ? await this.opcional(`/shipments/${encodeURIComponent(envioDevolucao.shipment_id)}`, NOVO_FORMATO) : null;
    // Extras (integração Bitbrain §4.5): leituras opcionais, depois das que já existiam; recusa → null.
    const reputacao = await this.opcional(`/post-purchase/v1/claims/${id}/affects-reputation`);
    const revisoes = d.related_entities.includes('reviews') ? await this.opcional(`/post-purchase/v1/returns/${encodeURIComponent(d.id)}/reviews`) : null;
    const envioVendaId = idEnvioDaVenda(pedidos);
    const envioVenda = envioVendaId ? await this.opcional(`/shipments/${encodeURIComponent(envioVendaId)}`, NOVO_FORMATO) : null;
    return mapearReclamacao({ reclamacao, devolucao, pedidos, anuncios, envio, reputacao, revisoes, envioVenda });
  }

  /**
   * Catálogo do ML (extra): os ids dos anúncios `active` ou `paused` do vendedor pela busca `scan`. Esgota o scroll só com
   * buscas, sem outra chamada no meio (o scroll_id vence em 5 min); as páginas seguintes repetem search_type e status, com o
   * scroll_id e SEM limit. Termina em `results` vazio ou `scroll_id` nulo (não pára por ter chegado ao total).
   * `aoChamar` roda antes de cada página (o ritmo de 60 por minuto é de quem chama).
   */
  async buscarAnunciosDaConta(status: 'active' | 'paused', opcoes: { aoChamar?: () => Promise<void> } = {}): Promise<{ ids: string[]; total: number }> {
    return semQueryNoErro(async () => {
      const base = `/users/${encodeURIComponent(this.sellerId)}/items/search?search_type=scan`;
      const ids = new Set<string>();
      let caminho = `${base}&limit=100&status=${status}`;
      let total = 0;
      for (let pagina = 1; ; pagina++) {
        await opcoes.aoChamar?.();
        const lida = analisar(esquemaBuscaAnuncios, await this.cliente.get(caminho), 'busca de anúncios');
        if (pagina === 1) total = lida.paging.total;
        for (const id of lida.results) ids.add(id);
        if (lida.results.length === 0 || lida.scroll_id === null) return { ids: [...ids], total };
        if (pagina >= Math.ceil(total / POR_PAGINA_MIN_SCAN) + 2) throw new ErroBuscaSemFim();
        caminho = `${base}&status=${status}&scroll_id=${encodeURIComponent(lida.scroll_id)}`;
      }
    });
  }

  /**
   * Catálogo do ML (extra): até 20 anúncios de uma vez (`/items/bulk`). Falha é todo id pedido que não voltou com
   * `status_code` (ou `code`) 200 e corpo válido, comparando pelo `id` do corpo: o id que o ML omitiu da resposta também
   * conta (senão a leitura passaria por completa e o anúncio seria marcado como sumido). Vale nos dois transportes.
   */
  async lerAnunciosEmLote(pedidos: string[]): Promise<{ anuncios: AnuncioJson[]; falhas: number }> {
    const ids = [...new Set(pedidos)];
    if (ids.length > MAXIMO_POR_LOTE) throw new Error(`Lote de anúncios com mais de ${MAXIMO_POR_LOTE} ids.`);
    if (ids.length === 0) return { anuncios: [], falhas: 0 };
    return semQueryNoErro(async () => {
      // SEM `attributes=`: no bulk ele filtra o nível de cima da resposta e cada posição volta sem o `body` (visto em
      // produção em 11/12: todos os anúncios das 5 contas contaram como erro; o Bitbrain viu o mesmo em 22/11).
      const resposta = await this.cliente.get(`/items/bulk?ids=${ids.join(',')}&include_attributes=all`);
      const lote = analisar(esquemaLoteAnuncios, resposta, 'lote de anúncios');
      const faltam = new Set(ids);
      const anuncios: AnuncioJson[] = [];
      for (const l of lote) {
        // Sem código nenhum (nem `status_code` nem `code`) vale o corpo: se traz o anúncio, é 200 (o Bitbrain faz igual).
        const codigo = l.status_code ?? l.code ?? 200;
        const corpo = codigo === 200 && l.body != null ? esquemaAnuncio.safeParse(l.body) : null;
        // Só vale o anúncio pedido, uma vez: repetido ou fora do pedido não cobre o que faltou.
        if (corpo?.success && faltam.delete(corpo.data.id)) anuncios.push(corpo.data);
      }
      return { anuncios, falhas: faltam.size };
    });
  }

  async obter(reclamacaoId: string): Promise<DevolucaoExterna> {
    const dados = await this.obterReclamacao(reclamacaoId);
    if (!dados.devolucao) throw new ErroReclamacaoSemDevolucao(reclamacaoId);
    return dados.devolucao;
  }

  async obterMotivoReclamacao(motivoId: string): Promise<string | null> {
    return textoMotivoReclamacao(await this.cliente.get(`/post-purchase/v1/claims/reasons/${encodeURIComponent(motivoId)}`));
  }

  /**
   * (extra, 11/12) GET /post-purchase/v1/claims/{id}/messages: (extra, 14/12) as mensagens do comprador e da mediação do ML, só o
   * texto (mensagensDaReclamacao). Nada é tratado aqui: no modo bitbrain, enquanto a rota não liberar o caminho, vem
   * ErroBitbrain 'caminho' (quem chama decide).
   */
  async obterMensagensComprador(reclamacaoId: string): Promise<MensagemCompradorML[]> {
    return mensagensDaReclamacao(await this.cliente.get(`/post-purchase/v1/claims/${encodeURIComponent(reclamacaoId)}/messages`));
  }

  /**
   * (extra, 14/12) O chat do pós-venda (caminho 16): o `pack_id` do pedido (GET /orders/{id}; recusado ou sem pacote, o próprio
   * pedido) e GET /messages/packs/{pack}/sellers/{seller}?tag=post_sale&mark_as_read=false. `mark_as_read=false` sempre: ler
   * nunca marca as mensagens como lidas para a loja. Nada é tratado aqui (quem chama decide).
   */
  async obterChatPosVenda(pedidoId: string): Promise<MensagemCompradorML[]> {
    const pedido = await this.opcional(`/orders/${encodeURIComponent(pedidoId)}`);
    const lido = pedido === null ? null : esquemaPacoteDoPedido.safeParse(pedido);
    const pacote = (lido?.success ? lido.data.pack_id : null) ?? pedidoId;
    const caminho = `/messages/packs/${encodeURIComponent(pacote)}/sellers/${encodeURIComponent(this.sellerId)}?tag=post_sale&mark_as_read=false`;
    return mensagensDoChatPosVenda(await this.cliente.get(caminho), this.sellerId);
  }

  /**
   * (extra, 14/12) Só a reclamação (GET /post-purchase/v1/claims/{id}, um caminho que a rota do Bitbrain já libera) para saber o
   * pedido: a busca das reclamações antigas lê uma chamada por reclamação. Nada é tratado aqui (quem chama decide).
   */
  async obterPedidoDaReclamacao(reclamacaoId: string): Promise<string | null> {
    const json = await this.cliente.get(`/post-purchase/v1/claims/${encodeURIComponent(reclamacaoId)}`);
    return pedidoDaReclamacao(analisar(esquemaReclamacao, json, 'reclamação'));
  }

  /**
   * (extra, etiqueta amarela pelo pedido do ML) GET /orders/{id}, com o mesmo esquema e o mesmo mapeamento da ficha da venda
   * (sem o envio da venda: a situação do envio fica nula). Recusa definitiva (403 not_owned_order, 404...) → null.
   */
  async obterVenda(pedidoId: string): Promise<VendaML | null> {
    let json: unknown;
    try {
      json = await this.cliente.get(`/orders/${encodeURIComponent(pedidoId)}`);
    } catch (erro) {
      if (ehRecusaDefinitiva(erro)) return null;
      throw erro;
    }
    return vendasDosPedidos([analisar(esquemaPedido, json, 'pedido')], null)[0] ?? null;
  }

  async *reclamacoesAtualizadasDesde(desde: Date): AsyncGenerator<ReclamacaoAtualizada> {
    for (let offset = 0; offset + ITENS_POR_PAGINA < LIMITE_OFFSET_BUSCA; offset += ITENS_POR_PAGINA) {
      const consulta = new URLSearchParams({
        // Nomes conferidos na API real (a aba Devoluções do Bitbrain, 10/10/2026). Com players.user_id/players.role o ML responde 400 (VPS, 19/11).
        player_user_id: this.sellerId,
        player_role: 'respondent',
        range: `last_updated:after:${formatarDataML(desde)}`,
        limit: String(ITENS_POR_PAGINA),
        offset: String(offset),
      });
      const pagina = analisar(esquemaBuscaReclamacoes, await this.cliente.get(`/post-purchase/v1/claims/search?${consulta}`), 'busca de reclamações');
      for (const r of pagina.data) {
        // Sem `related_entities` na busca não dá para filtrar: a sincronização decide (reclamação sem devolução é ignorada).
        if (!r.related_entities || temDevolucao(r.related_entities)) yield { reclamacaoId: r.id, atualizadaEm: r.last_updated };
      }
      if (pagina.data.length < ITENS_POR_PAGINA || offset + ITENS_POR_PAGINA >= pagina.paging.total) return;
    }
  }

  async *listarAtualizadasDesde(desde: Date): AsyncGenerator<DevolucaoExterna> {
    for await (const r of this.reclamacoesAtualizadasDesde(desde)) {
      const dados = await this.obterReclamacao(r.reclamacaoId);
      if (dados.devolucao) yield dados.devolucao;
    }
  }

  async enviarResultadoConferencia(devolucaoExternaId: string, r: ResultadoConferencia): Promise<void> {
    const caminho = `/post-purchase/v1/returns/${encodeURIComponent(devolucaoExternaId)}/return-review`;
    if (r.tipo === 'OK') {
      await this.cliente.post(caminho, {});
      return;
    }
    const aceitos = await this.motivosAceitos(r.reclamacaoId);
    if (aceitos && !aceitos.includes(r.motivo)) throw new ErroMotivoIndisponivel(r.motivo, aceitos);
    const arquivos: string[] = [];
    for (const anexo of r.anexos) {
      const resposta = await this.cliente.postArquivo(`/post-purchase/v1/claims/${encodeURIComponent(r.reclamacaoId)}/returns/attachments`, {
        nome: anexo.nome,
        conteudo: anexo.conteudo,
        tipoConteudo: anexo.tipoConteudo,
      });
      arquivos.push(analisar(esquemaArquivoEnviado, resposta, 'anexo enviado').file_name);
    }
    await this.cliente.post(caminho, [corpoRevisaoComProblema(r, arquivos)]);
  }

  /** Motivos oferecidos pelo ML para esta reclamação; null quando a lista não vem no formato esperado (aí o envio decide). */
  private async motivosAceitos(reclamacaoId: string): Promise<string[] | null> {
    const consulta = new URLSearchParams({ flow: 'seller_return_failed', claim_id: reclamacaoId });
    const lido = esquemaMotivos.safeParse(await this.opcional(`/post-purchase/v1/returns/reasons?${consulta}`));
    if (!lido.success) {
      logErroML('motivos de revisão fora do formato', new ErroFormatoML('motivos', lido.error.message));
      return null;
    }
    return lido.data.map((m) => m.id);
  }

  async obterXmlNotaVenda(pedidoExterno: string): Promise<string | null> {
    const pedido = encodeURIComponent(pedidoExterno);
    const nota = (await this.opcional(`/users/${this.sellerId}/invoices/orders/${pedido}`)) ?? (await this.opcional(`/invoices/orders/${pedido}`));
    if (nota === null) return null;
    const lida = esquemaNotaVenda.safeParse(Array.isArray(nota) ? nota[0] : nota);
    if (!lida.success) return null;
    try {
      return await this.cliente.getTexto(`/users/${this.sellerId}/invoices/documents/xml/${encodeURIComponent(lida.data.id)}/authorized`, {
        accept: 'application/xml',
      });
    } catch (erro) {
      if (ehRecusaDefinitiva(erro)) return null;
      throw erro;
    }
  }
}
