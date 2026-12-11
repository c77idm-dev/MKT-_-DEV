import type { AnuncioJson } from '@/conectores/marketplace/mercadolivre/esquemas';
import { produtoDoAnuncio } from '@/conectores/marketplace/mercadolivre/mapeamento';
import type { ProdutoDoAnuncioML } from '@/conectores/marketplace/mercadolivre/tipos';
import { normalizarSku } from '@/modules/catalogo/documentos';

/** Catálogo do ML (extra): constantes e regras puras da importação (spec 2026-11-19-catalogo-ml-design.md). */
export const INTERVALO_CHAMADAS_MS = 1000; // 60 chamadas por minuto, uma conta por vez
export const LOTE_ANUNCIOS = 20;
export const POR_PAGINA_SCAN = 100;
export const POR_PAGINA_MIN_SCAN = 50;
/** RODANDO sem atualizar a linha há este tempo = a importação parou (a tarefa atualiza a linha a cada lote). */
export const PARADA_APOS_MS = 30 * 60 * 1000;
/**
 * NA_FILA não é parada: a fila roda uma conta por vez e uma conta grande leva mais de 30 min. Só depois deste prazo (6 h)
 * sem sair da fila a espera conta como parada e um novo pedido passa.
 */
export const NA_FILA_PARADA_APOS_MS = 6 * 60 * 60 * 1000;

/** "A importação parou": RODANDO sem atualização há 30 min, ou NA_FILA além do prazo da fila. A mesma regra da trava do pedido. */
export function estaParada(situacao: string, atualizadaEm: Date, agora: Date): boolean {
  const prazo = situacao === 'RODANDO' ? PARADA_APOS_MS : situacao === 'NA_FILA' ? NA_FILA_PARADA_APOS_MS : null;
  return prazo !== null && atualizadaEm.getTime() <= agora.getTime() - prazo;
}
/** A "conta" do modo api (uma conta ATIVA só, sem empresa do Bitbrain). */
export const CONTA_MODO_API = 'api';
export const STATUS_CATALOGO = ['active', 'paused'] as const;
export type StatusCatalogo = (typeof STATUS_CATALOGO)[number];
export { SITUACOES_CATALOGO, type SituacaoCatalogo } from './dominio';
/** O limite do SKU no cadastro (interpretarLinhaProduto). */
const MAX_SKU = 60;

export type ItemDoAnuncio = { sku: string; variacaoId: string | null; statusMl: StatusCatalogo; produto: ProdutoDoAnuncioML };

const limpo = (v: string | null | undefined) => (v ?? '').trim();
const skuDe = (atributos: { id: string; value_name: string | null }[], campoLivre: string | null): string =>
  limpo(atributos.find((a) => a.id === 'SELLER_SKU')?.value_name) || limpo(campoLivre);

/**
 * Do anúncio aos produtos: um por SKU. Com variações, um por variação (SELLER_SKU da variação, senão seller_custom_field
 * dela; o SKU do anúncio é ignorado). Sem variações, o SELLER_SKU do anúncio, senão o seller_custom_field. Sem SKU: conta
 * em semSku. SKU acima de 60 caracteres: invalidos. Anúncio que não está active nem paused: forasDeStatus.
 */
export function produtosDoAnuncio(a: AnuncioJson): { itens: ItemDoAnuncio[]; semSku: number; invalidos: number; forasDeStatus: number } {
  const statusMl = STATUS_CATALOGO.find((s) => s === a.status);
  if (!statusMl) return { itens: [], semSku: 0, invalidos: 0, forasDeStatus: 1 };
  const candidatos: { bruto: string; variacaoId: string | null }[] =
    a.variations.length === 0
      ? [{ bruto: skuDe(a.attributes, a.seller_custom_field), variacaoId: null }]
      : a.variations.map((v) => ({ bruto: skuDe(v.attributes, v.seller_custom_field), variacaoId: v.id }));
  const itens: ItemDoAnuncio[] = [];
  const vistos = new Set<string>();
  let semSku = 0;
  let invalidos = 0;
  for (const c of candidatos) {
    const sku = normalizarSku(c.bruto);
    if (!sku) {
      semSku++;
      continue;
    }
    if (sku.length > MAX_SKU) {
      invalidos++;
      continue;
    }
    if (vistos.has(sku)) continue;
    vistos.add(sku);
    itens.push({ sku, variacaoId: c.variacaoId, statusMl, produto: { sku, ...produtoDoAnuncio(a, c.variacaoId) } });
  }
  return { itens, semSku, invalidos, forasDeStatus: 0 };
}

/** O ritmo da importação: cada chamada espera o que faltar para completar `intervaloMs` desde a anterior (60 por minuto). */
export function criarRitmo(
  intervaloMs: number,
  esperar: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  agora: () => number = Date.now,
): () => Promise<void> {
  let ultima: number | null = null;
  return async () => {
    if (ultima !== null) {
      const falta = ultima + intervaloMs - agora();
      if (falta > 0) await esperar(falta);
    }
    ultima = agora();
  };
}
