/**
 * Retirada do Full (melhoria 3): mercadoria da empresa voltando do armazém do Mercado Livre para o estoque.
 * Não é devolução. Sem imports com "@/": o drizzle-kit lê este arquivo pelo schema.
 */

import { DESTINOS_ITEM, MOTIVOS_ITEM, type DestinoItem, type MotivoItem } from '../devolucoes/dominio';

/**
 * (extra, E35) As duas situações do fluxo 2 entram no FIM (ordem física do enum `situacao_retirada_full`, migração 0027):
 * ABERTA → AGUARDANDO_ANALISE (o Gestor decide) → AGUARDANDO_GUARDAR (o Operador guarda) → CONFERIDA (guardada).
 */
export const SITUACOES_RETIRADA = ['ABERTA', 'CONFERIDA', 'AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR'] as const;
export type SituacaoRetirada = (typeof SITUACOES_RETIRADA)[number];

export const ROTULO_SITUACAO_RETIRADA: Record<SituacaoRetirada, string> = {
  ABERTA: 'Aberta',
  CONFERIDA: 'Conferida',
  AGUARDANDO_ANALISE: 'Aguardando análise do Gestor',
  AGUARDANDO_GUARDAR: 'Aguardando guardar',
};

/** (extra, E35) Versão do processo da retirada (`retiradas_full.fluxo_versao`): 1 = antigo (E30), 2 = mesmo processo da devolução. */
export const FLUXO_RETIRADA_ANTIGO = 1;
export const FLUXO_RETIRADA_E35 = 2;
export type FluxoRetirada = typeof FLUXO_RETIRADA_ANTIGO | typeof FLUXO_RETIRADA_E35;

/** (extra, E35) Lê a chave do ambiente: só o texto "2" liga o fluxo novo; ausente, vazio ou qualquer outro valor fica no antigo. */
export function lerFluxoDasRetiradas(valor: string | undefined): FluxoRetirada {
  return valor?.trim() === String(FLUXO_RETIRADA_E35) ? FLUXO_RETIRADA_E35 : FLUXO_RETIRADA_ANTIGO;
}

/**
 * (extra, E35) CHAVE: o fluxo em que as retiradas NOVAS nascem, lida da variável de ambiente do servidor
 * `FLUXO_DAS_RETIRADAS` (separada da `FLUXO_DAS_NOVAS` das devoluções, D16). Sem a variável, ou com qualquer valor diferente
 * de "2", vale 1 (antigo). Ligar: `FLUXO_DAS_RETIRADAS=2` no .env.producao e reiniciar web e worker; voltar: tirar a linha
 * (as retiradas já criadas seguem no fluxo delas). O default da coluna no banco é 2, mas o código sempre grava o valor daqui
 * (`criarRetirada`). Só o servidor usa este valor.
 */
export const FLUXO_DAS_RETIRADAS: FluxoRetirada = lerFluxoDasRetiradas(typeof process === 'undefined' ? undefined : process.env.FLUXO_DAS_RETIRADAS);

export const QUANTIDADE_MAXIMA = 9999;
export const TAMANHO_DESCRICAO = 120;
export const TAMANHO_ETIQUETA = 60;
export const TAMANHO_EAN = 50;

export function ehCodigoRetirada(codigo: string): boolean {
  return /^RF-\d{6,}$/.test(codigo);
}

/** Como o leitor manda (sem espaços, em maiúsculas), igual ao EAN lido na conferência. */
export function normalizarEan(bruto: string): string {
  return bruto.replace(/\s+/g, '').toUpperCase();
}

export type ItemLeitura = { id: string; produtoId: string | null; eanLido: string | null; destino?: DestinoItem | null };
export type DecisaoLeitura = { tipo: 'somar'; itemId: string } | { tipo: 'novo_produto'; produtoId: string } | { tipo: 'pedir_descricao' };

/**
 * (extra, E30) Com o item dividido há duas linhas do mesmo produto: o EAN bipado soma na primeira que não é Estoque Problema
 * (na ordem de criação); só se todas forem Problema, na primeira.
 */
function preferirLinha<T extends { destino?: DestinoItem | null }>(linhas: T[]): T | undefined {
  return linhas.find((l) => l.destino !== 'PROBLEMA') ?? linhas[0];
}

/**
 * O que fazer com um EAN bipado. Produto do cadastro: soma no item do produto (ou cria). Fora do cadastro: soma no item
 * "sem cadastro" com o mesmo EAN, ou pede uma descrição curta para criar.
 */
export function decidirLeitura(itens: ItemLeitura[], ean: string, produtoId: string | null): DecisaoLeitura {
  if (produtoId) {
    const doProduto = preferirLinha(itens.filter((i) => i.produtoId === produtoId));
    return doProduto ? { tipo: 'somar', itemId: doProduto.id } : { tipo: 'novo_produto', produtoId };
  }
  const semCadastro = preferirLinha(itens.filter((i) => i.produtoId === null && i.eanLido === ean));
  return semCadastro ? { tipo: 'somar', itemId: semCadastro.id } : { tipo: 'pedir_descricao' };
}

/** "−" para em 1 (para tirar o item, "Remover"); "+" para em 9999. */
export function novaQuantidade(atual: number, delta: 1 | -1): number {
  return Math.min(QUANTIDADE_MAXIMA, Math.max(1, atual + delta));
}

export function validarDescricao(bruta: string): string | null {
  const texto = bruta.trim().replace(/\s+/g, ' ');
  return texto.length >= 1 && texto.length <= TAMANHO_DESCRICAO ? texto : null;
}

/**
 * "Concluir retirada": a foto da etiqueta e pelo menos 1 item bipado. (extra, emenda E27; decisão do usuário de 24/11)
 * Uma retirada só com devoluções dadas pela etiqueta amarela (`chegadasEtiquetaAmarela`), sem item bipado, também
 * conclui; a entrada de estoque continua só com os itens bipados.
 */
export function pendenciasParaConcluir(p: { fotoEtiqueta: boolean; itens: number; chegadasEtiquetaAmarela?: number; semDestino?: number }): string[] {
  const faltas: string[] = [];
  if (!p.fotoEtiqueta) faltas.push('Tire a foto da etiqueta.');
  if (p.itens < 1 && (p.chegadasEtiquetaAmarela ?? 0) < 1) faltas.push('Bipe pelo menos 1 produto.');
  // (extra, E30) Todo item precisa ter o destino decidido pelo Operador.
  if ((p.semDestino ?? 0) > 0) {
    faltas.push(p.semDestino === 1 ? 'Escolha o destino do item que falta: Estoque Bom ou Estoque Problema.' : `Escolha o destino dos ${p.semDestino} itens que faltam: Estoque Bom ou Estoque Problema.`);
  }
  return faltas;
}

/** (extra, E30) Motivos do Estoque Problema da retirada: os da devolução, sem "Ausente" (o item bipado chegou). */
export const MOTIVOS_PROBLEMA_RETIRADA: readonly MotivoItem[] = MOTIVOS_ITEM.filter((m) => m !== 'AUSENTE');
export const TAMANHO_OBSERVACAO = 500;

export type DecisaoItem = { destino: DestinoItem; motivo: MotivoItem | null; observacao: string | null };

/**
 * (extra, E30) Valida o que o Operador (ou o Gestor, ao corrigir) escolheu para o item: Bom não tem motivo; Problema exige
 * um motivo da lista; a observação é opcional, até 500 caracteres (em branco vira nula).
 */
export function validarDecisaoItem(e: { destino: unknown; motivo?: unknown; observacao?: unknown }): DecisaoItem | { erro: string } {
  if (!DESTINOS_ITEM.includes(e.destino as DestinoItem)) return { erro: 'Escolha Estoque Bom ou Estoque Problema.' };
  const destino = e.destino as DestinoItem;
  const observacao = typeof e.observacao === 'string' ? e.observacao.trim() : '';
  if (observacao.length > TAMANHO_OBSERVACAO) return { erro: `A observação pode ter até ${TAMANHO_OBSERVACAO} caracteres.` };
  if (destino === 'BOM') return { destino, motivo: null, observacao: observacao || null };
  if (!MOTIVOS_PROBLEMA_RETIRADA.includes(e.motivo as MotivoItem)) return { erro: 'Escolha o motivo do Estoque Problema.' };
  return { destino, motivo: e.motivo as MotivoItem, observacao: observacao || null };
}

/**
 * (extra, E30) Dividir o item: quantas unidades vão para a nova linha (Estoque Problema). De 1 até quantidade − 1: a
 * original fica com pelo menos 1 e a soma não muda. Devolve a quantidade, ou o erro em português.
 */
export function validarDivisao(quantidadeDoItem: number, pedida: unknown): number | { erro: string } {
  if (quantidadeDoItem < 2) return { erro: 'Só dá para dividir um item com 2 ou mais unidades.' };
  const n = typeof pedida === 'number' ? pedida : Number(pedida);
  if (!Number.isInteger(n) || n < 1 || n > quantidadeDoItem - 1) {
    return { erro: `Diga quantas unidades vão para o Estoque Problema: de 1 até ${quantidadeDoItem - 1}.` };
  }
  return n;
}
