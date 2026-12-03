/** Vocabulário das devoluções (spec §5.1 a §5.3). Sem imports com "@/": o drizzle-kit lê este arquivo pelo schema. */

export const CANAIS = ['MERCADO_LIVRE', 'AMAZON', 'SHOPEE', 'MAGALU', 'TIKTOK_SHOP', 'SHEIN'] as const;
export type Canal = (typeof CANAIS)[number];
export const ROTULO_CANAL: Record<Canal, string> = {
  MERCADO_LIVRE: 'Mercado Livre',
  AMAZON: 'Amazon',
  SHOPEE: 'Shopee',
  MAGALU: 'Magalu',
  TIKTOK_SHOP: 'TikTok Shop',
  SHEIN: 'Shein',
};
export function ehCanal(texto: string): texto is Canal {
  return (CANAIS as readonly string[]).includes(texto);
}

export const ORIGENS = ['API', 'MANUAL', 'PLANILHA'] as const;
export type Origem = (typeof ORIGENS)[number];
export const ROTULO_ORIGEM: Record<Origem, string> = {
  API: 'Automática (API do canal)',
  MANUAL: 'Cadastro manual',
  PLANILHA: 'Planilha',
};

export const TIPOS_DEVOLUCAO = ['DEVOLUCAO', 'TROCA'] as const;
export type TipoDevolucao = (typeof TIPOS_DEVOLUCAO)[number];
export const ROTULO_TIPO: Record<TipoDevolucao, string> = { DEVOLUCAO: 'Devolução', TROCA: 'Troca' };

/** Status do pacote (spec §5.2). */
export const STATUS_DEVOLUCAO = [
  'PENDENTE_CHEGADA',
  'AGUARDANDO_CONFERENCIA',
  'EM_CONFERENCIA',
  'AGUARDANDO_NF',
  'CONCLUIDA',
  'CANCELADA',
  'EXTRAVIADA',
  'NO_CD_MARKETPLACE',
  /** (extra, E34) Operador enviou as 12 fotos e os dados; o Gestor decide Bom ou Problema. Novos valores ficam no fim (ordem física do enum). */
  'AGUARDANDO_ANALISE',
  /** (extra, E34) O Gestor decidiu; o Operador guarda no estoque ("Guardei"). */
  'AGUARDANDO_GUARDAR',
] as const;
export type StatusDevolucao = (typeof STATUS_DEVOLUCAO)[number];
export const ROTULO_STATUS: Record<StatusDevolucao, string> = {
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
};
export function ehStatus(texto: string): texto is StatusDevolucao {
  return (STATUS_DEVOLUCAO as readonly string[]).includes(texto);
}
/** Para textos vindos do histórico: o rótulo quando é um status, o próprio texto quando não é. */
export function rotuloStatus(texto: string): string {
  return ehStatus(texto) ? ROTULO_STATUS[texto] : texto;
}

/** Status de cada unidade (spec §5.3). Na Fase 1 todo item nasce e fica PENDENTE. */
export const STATUS_ITEM = [
  'PENDENTE',
  'AGUARDANDO_NF',
  'DISPONIVEL_VENDA',
  'EM_LOTE',
  'ENVIADO',
  'RESOLVIDO',
  'SEM_FORNECEDOR',
  'AUSENTE',
] as const;
export type StatusItem = (typeof STATUS_ITEM)[number];
export const ROTULO_STATUS_ITEM: Record<StatusItem, string> = {
  PENDENTE: 'Pendente',
  AGUARDANDO_NF: 'Aguardando NF',
  DISPONIVEL_VENDA: 'Disponível para venda',
  EM_LOTE: 'Em lote',
  ENVIADO: 'Enviado ao fornecedor',
  RESOLVIDO: 'Resolvido',
  SEM_FORNECEDOR: 'Sem fornecedor',
  AUSENTE: 'Ausente',
};

/** Coluna do quadro (etapa do PDF) de cada status. Os status de exceção não aparecem no quadro. */
export const ETAPA_DO_STATUS: Partial<Record<StatusDevolucao, number>> = {
  PENDENTE_CHEGADA: 1,
  AGUARDANDO_CONFERENCIA: 2,
  EM_CONFERENCIA: 3,
  AGUARDANDO_ANALISE: 3,
  AGUARDANDO_GUARDAR: 3,
  AGUARDANDO_NF: 4,
};

export function statusDaEtapa(numero: number): StatusDevolucao[] {
  return STATUS_DEVOLUCAO.filter((s) => ETAPA_DO_STATUS[s] === numero);
}

/** Máximo de unidades de um mesmo SKU numa linha (formulário e planilha). */
export const LIMITE_QUANTIDADE = 50;
/** (extra, E32) Quantidade por produto que o Operador informa ao receber um pacote desconhecido: de 1 a 99. */
export const LIMITE_QUANTIDADE_INFORMADA = 99;

/**
 * (extra) Máximo de unidades no total de uma devolução. Uma planilha mal mapeada poderia juntar milhares de linhas num pedido só
 * e estourar o limite de parâmetros do postgres.js (erro 500 e tudo desfeito).
 */
export const LIMITE_UNIDADES_DEVOLUCAO = 200;

/** Destino de cada unidade na conferência (spec §6.3). Ausente não tem destino: fica com o motivo AUSENTE. */
export const DESTINOS_ITEM = ['BOM', 'PROBLEMA'] as const;
export type DestinoItem = (typeof DESTINOS_ITEM)[number];
export const ROTULO_DESTINO: Record<DestinoItem, string> = { BOM: 'Estoque Bom', PROBLEMA: 'Estoque Problema' };

/** Motivos da spec §5.1 (ItemDevolucao.motivo). */
export const MOTIVOS_ITEM = ['AVARIADO', 'USADO', 'DIVERGENTE', 'INCOMPLETO', 'COM_DEFEITO', 'AUSENTE', 'OUTRO'] as const;
export type MotivoItem = (typeof MOTIVOS_ITEM)[number];
export const ROTULO_MOTIVO: Record<MotivoItem, string> = {
  AVARIADO: 'Avariado',
  USADO: 'Usado',
  DIVERGENTE: 'Divergente',
  INCOMPLETO: 'Incompleto',
  COM_DEFEITO: 'Com defeito',
  AUSENTE: 'Ausente',
  OUTRO: 'Outro',
};

/**
 * (extra, E34) Fluxo da devolução: 1 = antigo (o Operador decide Bom/Problema na conferência); 2 = E34 (12 fotos, o Gestor
 * decide, o Operador guarda). As anteriores à E34 ficam em 1; as novas nascem em 2. A Retirada do Full segue o fluxo antigo.
 */
export const FLUXO_ANTIGO = 1;
export const FLUXO_E34 = 2;
export type FluxoVersao = typeof FLUXO_ANTIGO | typeof FLUXO_E34;
/** (extra, E34) Lê a chave do ambiente: só o texto "2" liga o fluxo novo; ausente ou qualquer outro valor fica no antigo. */
export function lerFluxoDasNovas(valor: string | undefined): FluxoVersao {
  return valor?.trim() === String(FLUXO_E34) ? FLUXO_E34 : FLUXO_ANTIGO;
}

/**
 * (extra, E34) CHAVE: o fluxo em que as devoluções NOVAS nascem, lida da variável de ambiente do servidor `FLUXO_DAS_NOVAS`
 * (decisão do usuário, 03/12: publicar com o fluxo antigo e ligar o novo depois, sem nova publicação). Sem a variável, ou com
 * qualquer valor diferente de "2", vale 1 (antigo). Para ligar: `FLUXO_DAS_NOVAS=2` no .env.producao e reiniciar web e worker.
 * Só vale para as devoluções criadas DEPOIS: cada devolução guarda o seu `fluxo_versao` e segue nele até o fim. O default da
 * coluna no banco é 2, mas o código sempre grava o valor explícito daqui. Só o servidor usa este valor (criar e recebimento).
 */
export const FLUXO_DAS_NOVAS: FluxoVersao = lerFluxoDasNovas(typeof process === 'undefined' ? undefined : process.env.FLUXO_DAS_NOVAS);

/** (extra, E34) Status em que o Gestor decide ou o Operador guarda: a etapa 3 do quadro tem três status. */
export const STATUS_ANALISE_E_GUARDA = ['AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR'] as const satisfies readonly StatusDevolucao[];

const FUSO_DA_OPERACAO = 'America/Sao_Paulo';

function diaNoFuso(d: Date): string {
  // en-CA formata como AAAA-MM-DD
  return new Intl.DateTimeFormat('en-CA', { timeZone: FUSO_DA_OPERACAO, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

/**
 * (extra, E34, decisão do usuário de 03/12) A devolução decidida tem que ser guardada NO MESMO DIA da decisão. O corte é o
 * fim do dia da decisão em America/Sao_Paulo: passou para o dia seguinte e ainda não foi guardada, está vencida (cartão
 * vermelho e alerta ao Gestor). Sem coluna: deriva de `analisada_em`.
 */
export function guardaVencida(analisadaEm: Date | null, agora: Date): boolean {
  if (!analisadaEm) return false;
  return diaNoFuso(agora) > diaNoFuso(analisadaEm);
}
