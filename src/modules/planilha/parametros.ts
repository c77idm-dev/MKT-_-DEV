import { lerPagina, primeiroValor, type ParametrosBusca } from '@/lib/parametros';
import { interpretarData } from '@/lib/valores';
import { ehCanal, type Canal } from '../devolucoes/dominio';
import {
  BUSCA_TAMANHO_MAXIMO,
  ETAPAS_PLANILHA,
  GRUPOS,
  GRUPO_NA_URL,
  POR_PAGINA_OPCOES,
  POR_PAGINA_PADRAO,
  TIPOS_PLANILHA,
  TIPO_NA_URL,
  ehSituacaoPlanilha,
  type Grupo,
  type Ordem,
  type PorPagina,
  type SituacaoPlanilha,
  type TipoPlanilha,
} from './dominio';

/** O estado da planilha, todo na URL (link compartilhável). Valores fora do esperado são descartados. */
export type ParametrosPlanilha = {
  grupo?: Grupo;
  q?: string;
  tipo?: TipoPlanilha;
  canal?: Canal;
  etapa?: (typeof ETAPAS_PLANILHA)[number];
  status?: SituacaoPlanilha;
  reputacao?: true;
  de?: string;
  ate?: string;
  ordem: Ordem;
  pagina: number;
  porPagina: PorPagina;
};

/**
 * (extra, pedido do Nathan em 11/12/2026) A escolha "Quadro | Planilha" saiu: o Fluxo mostra só a Planilha no computador.
 * Um endereço antigo com `?visao=` (o `/fluxo?visao=quadro` salvo ou compartilhado) vai para o mesmo endereço sem ele,
 * com os outros filtros intactos. Devolve null quando não há `visao` na URL.
 */
export function urlSemVisao(parametros: ParametrosBusca): string | null {
  if (parametros.visao === undefined) return null;
  const url = new URLSearchParams();
  for (const [chave, valor] of Object.entries(parametros)) {
    if (chave === 'visao' || valor === undefined) continue;
    for (const v of Array.isArray(valor) ? valor : [valor]) url.append(chave, v);
  }
  const texto = url.toString();
  return texto ? `/fluxo?${texto}` : '/fluxo';
}

function dataValida(texto: string): string | undefined {
  return /^\d{4}-\d{2}-\d{2}$/.test(texto) && interpretarData(texto) === texto ? texto : undefined;
}

export function lerParametrosPlanilha(parametros: ParametrosBusca): ParametrosPlanilha {
  const p: ParametrosPlanilha = {
    ordem: 'data_desc',
    pagina: lerPagina(parametros),
    porPagina: POR_PAGINA_PADRAO,
  };

  const grupo = GRUPOS.find((g) => GRUPO_NA_URL[g] === primeiroValor(parametros.grupo));
  if (grupo) p.grupo = grupo;
  // (E34) Sem caracteres de controle: o NUL derrubava a consulta no Postgres (erro 22021).
  const q = primeiroValor(parametros.q).replace(/\p{Cc}/gu, '').slice(0, BUSCA_TAMANHO_MAXIMO).trim();
  if (q) p.q = q;
  const tipo = TIPOS_PLANILHA.find((t) => TIPO_NA_URL[t] === primeiroValor(parametros.tipo));
  if (tipo) p.tipo = tipo;
  const canal = primeiroValor(parametros.canal);
  if (ehCanal(canal)) p.canal = canal;
  const etapa = ETAPAS_PLANILHA.find((e) => String(e) === primeiroValor(parametros.etapa));
  if (etapa) p.etapa = etapa;
  const status = primeiroValor(parametros.status);
  if (ehSituacaoPlanilha(status)) p.status = status;
  if (primeiroValor(parametros.reputacao) === '1') p.reputacao = true;

  let de = dataValida(primeiroValor(parametros.de));
  let ate = dataValida(primeiroValor(parametros.ate));
  if (de && ate && de > ate) [de, ate] = [ate, de];
  if (de) p.de = de;
  if (ate) p.ate = ate;

  if (primeiroValor(parametros.ordem) === 'data_asc') p.ordem = 'data_asc';
  const porPagina = POR_PAGINA_OPCOES.find((n) => String(n) === primeiroValor(parametros.por_pagina));
  if (porPagina) p.porPagina = porPagina;
  return p;
}

/** "Filtros (N)": tipo, canal, etapa, status e "afetam a reputação". Busca, período e cartão têm controle próprio. */
export function contarFiltros(p: ParametrosPlanilha): number {
  return [p.tipo, p.canal, p.etapa, p.status, p.reputacao].filter((v) => v !== undefined).length;
}

export type Mudanca = {
  [K in keyof ParametrosPlanilha]?: ParametrosPlanilha[K] | null;
};

/**
 * O endereço da planilha com o estado atual mais a mudança. Padrões ficam de fora. Qualquer mudança, menos a de página,
 * volta para a página 1.
 */
export function urlPlanilha(atual: ParametrosPlanilha, mudanca: Mudanca): string {
  const mudouSoPagina = Object.keys(mudanca).every((k) => k === 'pagina');
  const novo: Record<string, unknown> = {
    ...atual,
    ...(mudouSoPagina ? {} : { pagina: 1 }),
  };
  for (const [k, v] of Object.entries(mudanca)) {
    if (v === null) delete novo[k];
    else novo[k] = v;
  }
  const n = novo as unknown as ParametrosPlanilha;
  const url = new URLSearchParams();
  if (n.grupo) url.set('grupo', GRUPO_NA_URL[n.grupo]);
  if (n.q) url.set('q', n.q);
  if (n.tipo) url.set('tipo', TIPO_NA_URL[n.tipo]);
  if (n.canal) url.set('canal', n.canal);
  if (n.etapa) url.set('etapa', String(n.etapa));
  if (n.status) url.set('status', n.status);
  if (n.reputacao) url.set('reputacao', '1');
  if (n.de) url.set('de', n.de);
  if (n.ate) url.set('ate', n.ate);
  if (n.ordem !== 'data_desc') url.set('ordem', n.ordem);
  if (n.pagina > 1) url.set('pagina', String(n.pagina));
  if (n.porPagina !== POR_PAGINA_PADRAO) url.set('por_pagina', String(n.porPagina));
  const texto = url.toString();
  return texto ? `/fluxo?${texto}` : '/fluxo';
}
