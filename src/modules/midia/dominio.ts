/** Vocabulário das evidências (spec §5.1, §6.3 e §9). Sem imports com "@/": o drizzle-kit lê este arquivo pelo schema. */

export const TIPOS_EVIDENCIA = [
  'FOTO_1_ETIQUETA',
  'FOTO_2_EMBALAGEM',
  'FOTO_3_PRODUTO',
  'FOTO_4_CODIGO_SERIAL',
  'VIDEO_PROVA',
  'EXTRA',
  // (extra, E34) As 12 fotos por pacote e a foto do chat. Novos valores ficam no fim (ordem física do enum).
  'PROD_FRENTE',
  'PROD_VERSO',
  'PROD_LADO_E',
  'PROD_LADO_D',
  'PROD_TOPO',
  'PROD_BASE',
  'PROD_EMBALAGEM',
  'PROD_DEFEITO',
  'ETIQ_1',
  'ETIQ_2',
  'ETIQ_3',
  'CODIGO_BARRAS',
  'CHAT',
  /** (extra, E34) A foto do comprovante de que guardou (uma por devolução, pode ser refeita; exigida no "Guardei"). */
  'GUARDADO',
] as const;
export type TipoEvidencia = (typeof TIPOS_EVIDENCIA)[number];

/** Os nomes do PDF. */
export const ROTULO_EVIDENCIA: Record<TipoEvidencia, string> = {
  FOTO_1_ETIQUETA: 'Foto 1',
  FOTO_2_EMBALAGEM: 'Foto 2',
  FOTO_3_PRODUTO: 'Foto 3',
  FOTO_4_CODIGO_SERIAL: 'Foto 4',
  VIDEO_PROVA: 'Vídeo de Prova',
  EXTRA: 'Extra',
  PROD_FRENTE: 'Frente',
  PROD_VERSO: 'Verso',
  PROD_LADO_E: 'Lado E',
  PROD_LADO_D: 'Lado D',
  PROD_TOPO: 'Topo',
  PROD_BASE: 'Base',
  PROD_EMBALAGEM: 'Embalagem',
  PROD_DEFEITO: 'Defeito',
  ETIQ_1: 'Etiq. 1',
  ETIQ_2: 'Etiq. 2',
  ETIQ_3: 'Etiq. 3',
  CODIGO_BARRAS: 'Código',
  CHAT: 'Foto do chat',
  GUARDADO: 'Foto do guardado',
};

/** O que cada evidência mostra (spec §6.3). */
export const DESCRICAO_EVIDENCIA: Record<TipoEvidencia, string> = {
  FOTO_1_ETIQUETA: 'Etiqueta de rastreio e declaração de conteúdo',
  FOTO_2_EMBALAGEM: 'Estado da embalagem externa',
  FOTO_3_PRODUTO: 'Produto fora da caixa (visão geral)',
  FOTO_4_CODIGO_SERIAL: 'Código de barras, nº de série (S/N) e lote/validade',
  VIDEO_PROVA: 'Vídeo contínuo do teste de funcionamento ou do defeito/avaria',
  EXTRA: 'Foto adicional',
  PROD_FRENTE: 'Produto: frente',
  PROD_VERSO: 'Produto: verso',
  PROD_LADO_E: 'Produto: lado esquerdo',
  PROD_LADO_D: 'Produto: lado direito',
  PROD_TOPO: 'Produto: topo',
  PROD_BASE: 'Produto: base',
  PROD_EMBALAGEM: 'Estado da embalagem',
  PROD_DEFEITO: 'Defeito ou avaria (opcional se não há defeito)',
  ETIQ_1: 'Etiqueta 1',
  ETIQ_2: 'Etiqueta 2',
  ETIQ_3: 'Etiqueta 3',
  CODIGO_BARRAS: 'Código de barras',
  CHAT: 'Foto enviada na conversa com o Gestor',
  GUARDADO: 'Comprovante: o produto guardado no estoque',
};

/** Fotos 1 e 2 e o Vídeo de Prova são do pacote; Fotos 3 e 4 são de cada unidade (spec §3, "Evidências"). */
export const EVIDENCIAS_DO_PACOTE = ['FOTO_1_ETIQUETA', 'FOTO_2_EMBALAGEM'] as const;
export const EVIDENCIAS_DO_ITEM = ['FOTO_3_PRODUTO', 'FOTO_4_CODIGO_SERIAL'] as const;

export function ehTipoEvidencia(texto: string): texto is TipoEvidencia {
  return (TIPOS_EVIDENCIA as readonly string[]).includes(texto);
}

export function ehFoto(tipo: TipoEvidencia): boolean {
  return tipo !== 'VIDEO_PROVA';
}

export const SITUACOES_PROCESSAMENTO = ['RECEBIDA', 'PROCESSANDO', 'PRONTA', 'FALHOU', 'APAGADA'] as const;
export type SituacaoProcessamento = (typeof SITUACOES_PROCESSAMENTO)[number];
export const ROTULO_SITUACAO_PROCESSAMENTO: Record<SituacaoProcessamento, string> = {
  RECEBIDA: 'Recebida',
  PROCESSANDO: 'Processando',
  PRONTA: 'Pronta',
  FALHOU: 'Falhou',
  APAGADA: 'Apagada (prazo de guarda)',
};

/** Limites do envio (decisão 5). O celular já manda a foto em JPEG de ~1600 px; o vídeo vem como foi gravado. */
export const LIMITE_FOTO_BYTES = 15 * 1024 * 1024;
export const LIMITE_VIDEO_BYTES = 300 * 1024 * 1024;
export const TIPOS_FOTO_ACEITOS: readonly string[] = ['image/jpeg', 'image/png', 'image/webp'];

/** Spec §9: o link temporário vale 10 minutos. */
export const DURACAO_LINK_SEGUNDOS = 600;

/** Melhoria 2: fotos da avaria (EXTRA) por unidade. */
export const LIMITE_EXTRA_POR_UNIDADE = 6;

/** (extra, E34) As 12 fotos por pacote, na ordem da tela: 8 do produto, 3 da etiqueta, 1 do código de barras. */
export const FOTOS_DO_PACOTE_V2 = [
  'PROD_FRENTE',
  'PROD_VERSO',
  'PROD_LADO_E',
  'PROD_LADO_D',
  'PROD_TOPO',
  'PROD_BASE',
  'PROD_EMBALAGEM',
  'PROD_DEFEITO',
  'ETIQ_1',
  'ETIQ_2',
  'ETIQ_3',
  'CODIGO_BARRAS',
] as const satisfies readonly TipoEvidencia[];
export type FotoDoPacoteV2 = (typeof FOTOS_DO_PACOTE_V2)[number];
export const LIMITE_FOTOS_V2 = 12;
/** Fotos de chat por devolução. */
export const LIMITE_CHAT_FOTOS_POR_DEVOLUCAO = 30;

export function ehFotoDoPacoteV2(tipo: string): tipo is FotoDoPacoteV2 {
  return (FOTOS_DO_PACOTE_V2 as readonly string[]).includes(tipo);
}

/** Tipo de foto da conversa: não conta nas 12, no dossiê nem em "desfazer a chegada". */
export function ehFotoDoChat(tipo: string): boolean {
  return tipo === 'CHAT';
}

/**
 * (extra, E34, revisão de segurança) Lista FECHADA de tipos de upload por versão do fluxo; o que não está na lista é recusado.
 * Fluxo 1 (antigo): os tipos da spec. Fluxo 2: os do E34 mais Vídeo de Prova e a foto EXTRA da avaria por unidade.
 * O chat tem autorizador próprio (`CHAT` só nele).
 */
export function tiposAceitosPorFluxo(fluxoVersao: number): readonly TipoEvidencia[] {
  if (fluxoVersao === 2) return [...FOTOS_DO_PACOTE_V2, 'GUARDADO', 'VIDEO_PROVA', 'EXTRA'];
  if (fluxoVersao === 1) return ['FOTO_1_ETIQUETA', 'FOTO_2_EMBALAGEM', 'FOTO_3_PRODUTO', 'FOTO_4_CODIGO_SERIAL', 'VIDEO_PROVA', 'EXTRA'];
  return [];
}

/**
 * (extra, E35, R3) Lista FECHADA de tipos de upload da retirada do Full, por `fluxo_versao` da retirada; o que não está aqui é
 * recusado (deny por padrão: EXTRA e as Fotos 2 e 4 nunca; o vídeo só por item no fluxo 2). `semItem` = da retirada;
 * `comItem` = de uma linha (`item_retirada_id`). Fluxo 1: a etiqueta e a foto opcional do item. Fluxo 2: a etiqueta, o
 * comprovante do "Guardei", as 12 por item e (extra, 11/12) o Vídeo de Prova por item (a retirada pode trazer devoluções de
 * clientes). A foto `CHAT` só passa pelo autorizador do chat.
 */
export function tiposAceitosRetiradaPorFluxo(fluxo: number): { semItem: readonly TipoEvidencia[]; comItem: readonly TipoEvidencia[] } {
  if (fluxo === 1) return { semItem: ['FOTO_1_ETIQUETA'], comItem: ['FOTO_3_PRODUTO'] };
  if (fluxo === 2) return { semItem: ['FOTO_1_ETIQUETA', 'GUARDADO'], comItem: [...FOTOS_DO_PACOTE_V2, 'VIDEO_PROVA'] };
  return { semItem: [], comItem: [] };
}
