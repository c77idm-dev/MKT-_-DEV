/**
 * Dossiê de provas (PDF) (extra, aprovado pelo usuário em 19/11/2026): tudo da devolução num arquivo só, para anexar na
 * resposta ao ML. Sem imports de servidor: a tela usa o caminho e o nome do arquivo.
 */
import type { Canal, DestinoItem, MotivoItem, StatusDevolucao, StatusItem } from '@/modules/devolucoes/dominio';
import type { FotoDoPacoteV2, SituacaoProcessamento, TipoEvidencia } from '@/modules/midia/dominio';

/** DEV- e 6 ou mais dígitos (o banco completa com zeros até 6). */
const CODIGO = /^DEV-\d{6,12}$/;

export function normalizarCodigoDossie(codigo: string): string | null {
  const limpo = codigo.trim().toUpperCase();
  return CODIGO.test(limpo) ? limpo : null;
}

/** `marca`: a do toque no botão (?n=); o PDF pronto volta com o cookie dela, e a tela encerra o "Gerando…". */
export function caminhoDossie(codigo: string, marca?: string): string {
  return `/api/devolucoes/${encodeURIComponent(codigo)}/dossie${marca ? `?n=${marca}` : ''}`;
}

/** 16 caracteres hexadecimais (8 bytes aleatórios): só isso vira nome de cookie. */
export function ehMarcaDossie(marca: string | null | undefined): marca is string {
  return typeof marca === 'string' && /^[0-9a-f]{16}$/.test(marca);
}

export function cookieDossiePronto(marca: string): string {
  return `dossie_${marca}`;
}

export function nomeArquivoDossie(codigo: string): string {
  return `dossie-${codigo}.pdf`;
}

/** Acima disso o PDF é refeito uma vez com imagens menores (o ML recusa anexos grandes). */
export const LIMITE_BYTES_DOSSIE = 8 * 1024 * 1024;

export type OpcoesImagem = { ladoMaior: number; qualidade: number };
export const IMAGEM_PADRAO: OpcoesImagem = { ladoMaior: 1280, qualidade: 70 };
export const IMAGEM_REDUZIDA: OpcoesImagem = { ladoMaior: 1024, qualidade: 60 };

/**
 * Teto de fotos no corpo do PDF: cabe nos 8 MB a 1024 px/60 e limita a memória do pdf-lib (o web tem 512 MB). As de
 * cima viram um aviso: "toque aqui para abrir" quando a foto tem o link público (E28); sem ele, "veja no sistema".
 */
export const MAX_FOTOS_DOSSIE = 120;

/** Peso médio de uma imagem a 1280 px/70 no PDF, para escolher a qualidade antes da 1ª passada. */
const BYTES_POR_IMAGEM = 170 * 1024;

/** Quando a estimativa já passa do limite, começa direto nas imagens reduzidas (sem montar o PDF duas vezes). */
export function opcoesIniciais(imagens: number, limiteBytes: number): OpcoesImagem {
  return imagens * BYTES_POR_IMAGEM > limiteBytes ? IMAGEM_REDUZIDA : IMAGEM_PADRAO;
}

export const ACAO_DOSSIE_GERADO = 'dossie_gerado';

/** (extra, E34) As 12 fotos do pacote da devolução nova (fluxo 2) no PDF: três grupos, na ordem da tela. */
export const GRUPOS_FOTOS_PACOTE_V2: readonly { titulo: string; tipos: readonly FotoDoPacoteV2[] }[] = [
  { titulo: 'Produto', tipos: ['PROD_FRENTE', 'PROD_VERSO', 'PROD_LADO_E', 'PROD_LADO_D', 'PROD_TOPO', 'PROD_BASE', 'PROD_EMBALAGEM', 'PROD_DEFEITO'] },
  { titulo: 'Etiqueta', tipos: ['ETIQ_1', 'ETIQ_2', 'ETIQ_3'] },
  { titulo: 'Código de barras', tipos: ['CODIGO_BARRAS'] },
];

/** (extra, E34) A devolução nova (12 fotos por pacote). Sem a versão, o fluxo antigo (o PDF sai como antes). */
export function ehDossieV2(d: { fluxoVersao?: number }): boolean {
  return d.fluxoVersao === 2;
}

export const MENSAGEM_CONFERENCIA_PENDENTE = 'O dossiê de provas fica disponível depois que a conferência for enviada para análise.';

const STATUS_COM_DOSSIE_APOS_ENVIO: readonly StatusDevolucao[] = ['AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR', 'AGUARDANDO_NF', 'CONCLUIDA'];

/**
 * (extra) O dossiê sai com a conferência concluída (fluxo antigo) ou, no fluxo novo, assim que ela foi enviada para
 * análise: lá `conferidaEm` só vem no "Guardei". Uma correção pedida (volta a EM_CONFERENCIA) fecha de novo até o reenvio.
 */
export function podeGerarDossie(d: { status: StatusDevolucao; conferidaEm: Date | null; enviadaAnaliseEm: Date | null }): boolean {
  return d.conferidaEm !== null || (d.enviadaAnaliseEm !== null && STATUS_COM_DOSSIE_APOS_ENVIO.includes(d.status));
}

export type LeituraCodigo = 'confere' | 'nao_confere' | 'nao_lido' | 'sem_referencia';
export const ROTULO_LEITURA: Record<LeituraCodigo, string> = {
  confere: 'Confere',
  nao_confere: 'Não confere',
  nao_lido: 'Não lido',
  sem_referencia: 'Sem EAN de referência no cadastro (não comparado)',
};

/**
 * Como a tela da conferência (compararEan): `divergente` vem dela (leu um EAN e o produto recebido não é o esperado).
 * Sem EAN esperado nada foi comparado, e o PDF não pode dizer "Confere": a tela pede "confira pela descrição".
 * Com o SKU fora do cadastro (`descricao` null) a tela também diz "sem referência", mesmo que o EAN ache outro produto.
 */
export function leituraDoCodigo(u: {
  eanLido: string | null;
  eanEsperado: string | null;
  divergente: boolean;
  descricao: string | null;
  /** (extra) Lido pelo SKU: o SKU do produto esperado confere mesmo sem EAN de referência. */
  codigoUsado?: 'EAN' | 'SKU' | 'DESCONHECIDO' | null;
}): LeituraCodigo {
  if (u.eanLido === null) return 'nao_lido';
  if (u.descricao === null) return 'sem_referencia';
  if (u.divergente) return 'nao_confere';
  if (u.codigoUsado === 'SKU') return 'confere';
  return u.eanEsperado === null ? 'sem_referencia' : 'confere';
}

/** "0:42", "1:05", "1:02:03". */
export function formatarDuracao(segundos: number): string {
  const total = Math.max(0, Math.round(segundos));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

export type UnidadeDossie = {
  id: string;
  unidade: number;
  sku: string;
  status: StatusItem;
  /** Do produto esperado (null quando o SKU está fora do cadastro). */
  descricao: string | null;
  eanEsperado: string | null;
  eanLido: string | null;
  /** (extra) 'SKU' ou 'DESCONHECIDO' quando o que foi lido não é um EAN (então `eanLido` é o texto lido). */
  codigoUsado?: 'EAN' | 'SKU' | 'DESCONHECIDO' | null;
  divergente: boolean;
  produtoRecebido: { sku: string; descricao: string } | null;
  serial: string | null;
  loteFabricacao: string | null;
  validade: string | null;
  destino: DestinoItem | null;
  motivo: MotivoItem | null;
  observacao: string | null;
};

export type EvidenciaDossie = {
  id: string;
  tipo: TipoEvidencia;
  /** A unidade (Fotos 3 e 4 e fotos da avaria); null nas Fotos 1 e 2, nas 12 do pacote (E34) e no Vídeo de Prova. */
  itemId: string | null;
  situacao: SituacaoProcessamento;
  tipoConteudo: string;
  caminho: string | null;
  provedor: string | null;
  /** Hora em que o servidor recebeu: é a do carimbo da foto (decisão 6). */
  enviadoEm: Date;
};

/**
 * Tudo o que o PDF mostra. Nenhum campo de texto com dado do comprador (o destinatário da NF, em notas_venda, fica de
 * fora); mas a Foto 1 (etiqueta de rastreio e declaração de conteúdo) pode mostrar o nome e o endereço dele na imagem.
 * Nenhum nome de pessoa do sistema (E28): quem recebeu, conferiu, enviou ou gerou fica só na tela.
 */
export type DadosDossie = {
  id: string;
  codigo: string;
  canal: Canal | null;
  /** Razão social das Configurações (null enquanto não foi preenchida). */
  empresa: string | null;
  pedidos: string[];
  reclamacaoId: string | null;
  devolucaoExternaId: string | null;
  /** Conta do vendedor no ML (nome da conta do Bitbrain); null no modo api. */
  contaML: string | null;
  motivoReclamacaoML: { id: string; texto: string | null } | null;
  rastreio: string | null;
  transportadora: string | null;
  motivoCliente: string | null;
  recebidaEm: Date | null;
  conferenciaIniciadaEm: Date | null;
  conferidaEm: Date | null;
  /** (extra) Para liberar o dossiê a partir do envio para análise (`podeGerarDossie`). */
  status: StatusDevolucao;
  enviadaAnaliseEm: Date | null;
  /** (extra, E34) 1 = fluxo antigo (Fotos 1 a 4); 2 = as 12 fotos por pacote. Ausente: 1. */
  fluxoVersao?: number;
  unidades: UnidadeDossie[];
  evidencias: EvidenciaDossie[];
  geradoEm: Date;
};
