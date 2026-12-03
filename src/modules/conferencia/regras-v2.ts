/**
 * (extra, E34) Regras puras da conferência do fluxo novo (v2): 12 fotos por pacote, dados por unidade sem destino (o Gestor
 * decide). Também rodam no celular (a tela mostra o que falta antes de enviar), então este arquivo só importa vocabulário.
 */
import type { VideoObrigatorio } from '@/modules/configuracoes/dominio';
import type { DestinoItem, MotivoItem } from '@/modules/devolucoes/dominio';
import { FOTOS_DO_PACOTE_V2, ROTULO_EVIDENCIA, type FotoDoPacoteV2, type TipoEvidencia } from '@/modules/midia/dominio';
import { videoExigido, type ItemRegra } from './regras';

export const FOTOS_PRODUTO_V2 = FOTOS_DO_PACOTE_V2.filter((t) => t.startsWith('PROD_'));
export const FOTOS_ETIQUETA_V2 = FOTOS_DO_PACOTE_V2.filter((t) => t.startsWith('ETIQ_'));
export const FOTOS_CODIGO_V2 = FOTOS_DO_PACOTE_V2.filter((t) => t === 'CODIGO_BARRAS');

/** Os três grupos da tela (protótipo aprovado, quadro "Fotos"). */
export const GRUPOS_FOTOS_V2 = [
  { chave: 'produto', titulo: 'Produto', tipos: FOTOS_PRODUTO_V2 },
  { chave: 'etiqueta', titulo: 'Etiqueta', tipos: FOTOS_ETIQUETA_V2 },
  { chave: 'codigo', titulo: 'Código de barras', tipos: FOTOS_CODIGO_V2 },
] as const;

/** O nome da foto na lista do que falta: "Foto do produto: Frente", "Foto da etiqueta: Etiq. 2", "Foto do código de barras". */
export function rotuloFaltaFotoV2(tipo: FotoDoPacoteV2): string {
  if (tipo === 'CODIGO_BARRAS') return 'Foto do código de barras';
  if (tipo.startsWith('ETIQ_')) return `Foto da etiqueta: ${ROTULO_EVIDENCIA[tipo]}`;
  return `Foto do produto: ${ROTULO_EVIDENCIA[tipo]}`;
}

const todasAusentes = (itens: Pick<ItemRegra, 'motivo'>[]) => itens.length > 0 && itens.every((i) => i.motivo === 'AUSENTE');

/**
 * As fotos exigidas no envio (R9-5): as 12; sem o Defeito quando o Operador marca "Sem defeito"; nenhuma quando o pacote
 * veio vazio (todas as unidades ausentes: o Gestor só confirma; o código de barras, se houver, é opcional).
 */
export function fotosExigidasV2(p: { itens: Pick<ItemRegra, 'motivo'>[]; semDefeito?: boolean }): FotoDoPacoteV2[] {
  if (todasAusentes(p.itens)) return [];
  return FOTOS_DO_PACOTE_V2.filter((t) => !(t === 'PROD_DEFEITO' && p.semDefeito));
}

/**
 * O que ainda falta para "Enviar para o Gestor analisar" (contrato §8.2 e R9-5). `fotos` = as que contam (o chamador tira as
 * que falharam ou foram apagadas). Unidades: pelo menos uma (o pacote não identificado sem produtos espera o Gestor); o
 * Operador não decide destino na v2. Vídeo de Prova pela configuração (com "só problema", a unidade ausente pede o vídeo).
 */
export function pendenciasDoEnvio(e: {
  fotos: { tipo: TipoEvidencia }[];
  itens: ItemRegra[];
  videoObrigatorio: VideoObrigatorio;
  semDefeito?: boolean;
}): string[] {
  if (e.itens.length === 0) return ['Os produtos do pacote (nenhuma unidade): informe os produtos ou espere o Gestor identificar'];
  const tem = new Set(e.fotos.map((f) => f.tipo));
  const falta: string[] = [];
  for (const tipo of fotosExigidasV2({ itens: e.itens, semDefeito: e.semDefeito })) {
    if (tem.has(tipo)) continue;
    falta.push(tipo === 'PROD_DEFEITO' ? `${rotuloFaltaFotoV2(tipo)} (ou marque "Sem defeito")` : rotuloFaltaFotoV2(tipo));
  }
  if (videoExigido(e.videoObrigatorio, e.itens) && !tem.has('VIDEO_PROVA')) falta.push('Vídeo de Prova');
  return falta;
}

/** A barra "n/12" e o "n de 8" de cada grupo (cada tipo conta uma vez). */
export function contagemFotosV2(fotos: { tipo: TipoEvidencia }[]): { total: number; produto: number; etiqueta: number; codigo: number } {
  const tem = new Set(fotos.map((f) => f.tipo));
  const n = (lista: readonly FotoDoPacoteV2[]) => lista.filter((t) => tem.has(t)).length;
  return { total: n(FOTOS_DO_PACOTE_V2), produto: n(FOTOS_PRODUTO_V2), etiqueta: n(FOTOS_ETIQUETA_V2), codigo: n(FOTOS_CODIGO_V2) };
}

/** O que o celular manda de cada unidade na v2 (contrato §8.2 `EntradaItemV2`, sem destino nem motivo). */
export type EntradaItemV2 = {
  serial: string;
  loteFabricacao: string;
  validade: string;
  observacao: string;
  ausente: boolean;
};

export type ColunasItemV2 = {
  serial: string | null;
  loteFabricacao: string | null;
  validade: string | null;
  observacao: string | null;
  destino: null;
  motivo: 'AUSENTE' | null;
};

export function entradaV2DoItem(i: {
  serial: string | null;
  loteFabricacao: string | null;
  validade: string | null;
  observacao: string | null;
  motivo: MotivoItem | null;
}): EntradaItemV2 {
  return {
    serial: i.serial ?? '',
    loteFabricacao: i.loteFabricacao ?? '',
    validade: i.validade ?? '',
    observacao: i.observacao ?? '',
    ausente: i.motivo === 'AUSENTE',
  };
}

/** Os mesmos limites da v1 (`validarItem`); "ausente" = motivo AUSENTE sem destino (contrato D4 e R9-5). */
export function validarItemV2(e: EntradaItemV2): { colunas: ColunasItemV2 | null; erros: string[] } {
  const erros: string[] = [];
  const texto = (valor: string, maximo: number, nome: string): string | null => {
    const limpo = valor.trim();
    if (limpo.length > maximo) erros.push(`${nome}: no máximo ${maximo} caracteres`);
    return limpo || null;
  };
  const serial = texto(e.serial, 100, 'Nº de série (S/N)');
  const loteFabricacao = texto(e.loteFabricacao, 60, 'Lote');
  const validade = texto(e.validade, 20, 'Validade');
  const observacao = texto(e.observacao, 500, 'Observação');
  if (erros.length > 0) return { colunas: null, erros };
  return { colunas: { serial, loteFabricacao, validade, observacao, destino: null, motivo: e.ausente ? 'AUSENTE' : null }, erros: [] };
}

export type DestinoDoPacote = 'BOM' | 'PROBLEMA' | 'MISTA' | 'AUSENTE';

/** A decisão do Gestor vista pelo pacote: Bom, Problema, Mista (as duas) ou, sem nenhuma unidade presente, Ausente. */
export function destinoDoPacote(itens: { destino: DestinoItem | null; motivo: MotivoItem | null }[]): DestinoDoPacote {
  const destinos = new Set(itens.filter((i) => i.motivo !== 'AUSENTE' && i.destino).map((i) => i.destino));
  if (destinos.size === 0) return 'AUSENTE';
  if (destinos.size > 1) return 'MISTA';
  return destinos.has('BOM') ? 'BOM' : 'PROBLEMA';
}

export const ROTULO_DESTINO_PACOTE: Record<DestinoDoPacote, string> = {
  BOM: 'Estoque Bom',
  PROBLEMA: 'Estoque Problema',
  MISTA: 'Bom e Problema',
  AUSENTE: 'Nada a guardar (ausente)',
};
