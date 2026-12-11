import type { ReactNode } from 'react';
import type { ResumoDevolucao } from '@/modules/devolucoes/busca';

/**
 * Uma etapa do Fluxo no celular (EtapasCelular). Antes vivia junto do Quadro do computador, que saiu em 11/12/2026
 * (pedido do Nathan: no computador, só a Planilha).
 */
export type ColunaFluxo = {
  numero: number;
  titulo: string;
  total: number;
  cartoes?: ResumoDevolucao[];
  href?: string;
  /** Texto curto no lugar do aviso de vazio (etapa 5: os lotes chegam numa fase posterior). */
  nota?: string;
  /** Coluna 4: Estoque Bom e Estoque Problema (spec §6.0, D16). */
  estoque?: { bom: number; problema: number };
  /** Conteúdo próprio da coluna (coluna 5: cartões dos lotes); substitui os cartões de devolução e o aviso de vazio. */
  conteudo?: ReactNode;
  /** Unidade de contagem do total; o padrão é devolução/devoluções (coluna 5: lote/lotes). */
  unidade?: { singular: string; plural: string };
  /** Quantos itens o `conteudo` já mostra (para o "+ N" / "Ver lista"); o padrão é o número de cartões. */
  exibidos?: number;
};

export function rotuloTotal(total: number, unidade?: { singular: string; plural: string }): string {
  const { singular, plural } = unidade ?? { singular: 'devolução', plural: 'devoluções' };
  return `${total} ${total === 1 ? singular : plural}`;
}
