/**
 * (extra, E33) Vocabulário da Planilha do Gestor (/fluxo no computador): devoluções e Retiradas do Full numa lista só.
 * Sem imports com "@/": é lido também pelos testes de unidade, sem banco.
 */
import { STATUS_DEVOLUCAO, type StatusDevolucao } from '../devolucoes/dominio';
import { SITUACOES_RETIRADA, type SituacaoRetirada } from '../retiradas/dominio';

export const TIPOS_PLANILHA = ['DEVOLUCAO', 'RETIRADA_FULL'] as const;
export type TipoPlanilha = (typeof TIPOS_PLANILHA)[number];
export const ROTULO_TIPO_PLANILHA: Record<TipoPlanilha, string> = {
  DEVOLUCAO: 'Devolução',
  RETIRADA_FULL: 'Retirada do Full',
};
/** Valores curtos na URL (`?tipo=devolucao`). */
export const TIPO_NA_URL: Record<TipoPlanilha, string> = {
  DEVOLUCAO: 'devolucao',
  RETIRADA_FULL: 'retirada',
};

/**
 * Situação de cada linha: o status da devolução (spec §5.2) ou a situação da retirada com o prefixo `RF_` (para não
 * confundir com os status da devolução). É a chave do filtro "Status" e do selo da tabela.
 */
export type SituacaoRetiradaPlanilha = `RF_${SituacaoRetirada}`;
export const SITUACOES_RETIRADA_PLANILHA: readonly SituacaoRetiradaPlanilha[] = SITUACOES_RETIRADA.map((s) => `RF_${s}` as const);
export type SituacaoPlanilha = StatusDevolucao | SituacaoRetiradaPlanilha;
export const SITUACOES_PLANILHA: readonly SituacaoPlanilha[] = [...STATUS_DEVOLUCAO, ...SITUACOES_RETIRADA_PLANILHA];

export const ROTULO_SITUACAO_PLANILHA: Record<SituacaoPlanilha, string> = {
  PENDENTE_CHEGADA: 'Pendente de chegada',
  AGUARDANDO_CONFERENCIA: 'Aguardando conferência',
  EM_CONFERENCIA: 'Em conferência',
  AGUARDANDO_NF: 'Aguardando NF',
  CONCLUIDA: 'Concluída',
  CANCELADA: 'Cancelada',
  EXTRAVIADA: 'Extraviada',
  NO_CD_MARKETPLACE: 'No CD do marketplace',
  AGUARDANDO_ANALISE: 'Aguardando análise do Gestor',
  AGUARDANDO_GUARDAR: 'Aguardando guardar',
  RF_ABERTA: 'Retirada aberta',
  RF_CONFERIDA: 'Retirada conferida',
  // (extra, E35) Fluxo 2 da retirada: o Gestor decide, o Operador guarda.
  RF_AGUARDANDO_ANALISE: 'Retirada aguardando o Gestor',
  RF_AGUARDANDO_GUARDAR: 'Retirada para guardar',
};

export function ehSituacaoPlanilha(texto: string): texto is SituacaoPlanilha {
  return (SITUACOES_PLANILHA as readonly string[]).includes(texto);
}

/**
 * Os 4 cartões de grupo do topo. Todo status cai em UM grupo, então Pendentes + Em andamento + Concluídas + Canceladas e
 * extraviadas = Total.
 * - Pendentes: ainda não chegou ou chegou e ninguém começou a conferir (inclui "No CD do marketplace", que espera voltar);
 * - Em andamento: conferência em curso ou já conferida esperando a NF; a retirada Aberta (já chegou, em conferência);
 * - Concluídas: o que terminou de verdade: a devolução Concluída e a retirada Conferida;
 * - (extra, pedido do Nathan em 11/12/2026) Canceladas e extraviadas: encerradas sem resolver. Antes caíam em "Concluídas"
 *   e pareciam resolvidas. Só muda o agrupamento da Planilha; a regra das devoluções é a mesma.
 */
export const GRUPOS = ['PENDENTES', 'EM_ANDAMENTO', 'CONCLUIDAS', 'CANCELADAS'] as const;
export type Grupo = (typeof GRUPOS)[number];
export const ROTULO_GRUPO: Record<Grupo, string> = {
  PENDENTES: 'Pendentes',
  EM_ANDAMENTO: 'Em andamento',
  CONCLUIDAS: 'Concluídas',
  CANCELADAS: 'Canceladas e extraviadas',
};
export const GRUPO_NA_URL: Record<Grupo, string> = {
  PENDENTES: 'pendentes',
  EM_ANDAMENTO: 'andamento',
  CONCLUIDAS: 'concluidas',
  CANCELADAS: 'canceladas',
};
export const DICA_GRUPO: Record<Grupo, string> = {
  PENDENTES: 'Pendente de chegada, aguardando conferência e no CD do marketplace',
  EM_ANDAMENTO: 'Em conferência, aguardando NF e retiradas abertas, aguardando o Gestor ou para guardar',
  CONCLUIDAS: 'Concluídas e retiradas conferidas',
  CANCELADAS: 'Devoluções canceladas ou extraviadas: encerradas sem resolver',
};

export const GRUPO_DA_SITUACAO: Record<SituacaoPlanilha, Grupo> = {
  PENDENTE_CHEGADA: 'PENDENTES',
  AGUARDANDO_CONFERENCIA: 'PENDENTES',
  NO_CD_MARKETPLACE: 'PENDENTES',
  EM_CONFERENCIA: 'EM_ANDAMENTO',
  AGUARDANDO_ANALISE: 'EM_ANDAMENTO',
  AGUARDANDO_GUARDAR: 'EM_ANDAMENTO',
  AGUARDANDO_NF: 'EM_ANDAMENTO',
  RF_ABERTA: 'EM_ANDAMENTO',
  RF_AGUARDANDO_ANALISE: 'EM_ANDAMENTO',
  RF_AGUARDANDO_GUARDAR: 'EM_ANDAMENTO',
  CONCLUIDA: 'CONCLUIDAS',
  CANCELADA: 'CANCELADAS',
  EXTRAVIADA: 'CANCELADAS',
  RF_CONFERIDA: 'CONCLUIDAS',
};

export function situacoesDoGrupo(grupo: Grupo): SituacaoPlanilha[] {
  return SITUACOES_PLANILHA.filter((s) => GRUPO_DA_SITUACAO[s] === grupo);
}

export const TOM_DA_SITUACAO: Record<SituacaoPlanilha, 'erro' | 'atencao' | 'destaque' | 'bom' | 'neutro'> = {
  PENDENTE_CHEGADA: 'neutro',
  AGUARDANDO_CONFERENCIA: 'destaque',
  EM_CONFERENCIA: 'destaque',
  AGUARDANDO_NF: 'destaque',
  CONCLUIDA: 'bom',
  CANCELADA: 'erro',
  EXTRAVIADA: 'erro',
  NO_CD_MARKETPLACE: 'atencao',
  AGUARDANDO_ANALISE: 'destaque',
  AGUARDANDO_GUARDAR: 'destaque',
  RF_ABERTA: 'destaque',
  RF_CONFERIDA: 'bom',
  RF_AGUARDANDO_ANALISE: 'destaque',
  RF_AGUARDANDO_GUARDAR: 'destaque',
};

export const POR_PAGINA_OPCOES = [15, 30, 50] as const;
export type PorPagina = (typeof POR_PAGINA_OPCOES)[number];
export const POR_PAGINA_PADRAO: PorPagina = 15;
export const BUSCA_TAMANHO_MAXIMO = 100;

export type Ordem = 'data_desc' | 'data_asc';

/** Etapas do quadro (1 a 5) que a planilha filtra (só devoluções; a retirada não tem etapa). */
export const ETAPAS_PLANILHA = [1, 2, 3, 4, 5] as const;
