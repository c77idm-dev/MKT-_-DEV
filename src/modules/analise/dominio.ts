/**
 * (extra, E34) Análise do Gestor: regras puras (sem servidor), usadas pelo serviço e pelas telas. O Gestor decide Estoque Bom
 * ou Estoque Problema (com motivo) para o pacote, com ajuste por unidade; a unidade Ausente (o Operador marcou) não tem estoque.
 */
import type { DestinoItem, MotivoItem } from '@/modules/devolucoes/dominio';
import { FOTOS_DO_PACOTE_V2, type FotoDoPacoteV2 } from '@/modules/midia/dominio';

export type DecisaoUnidade = { itemId: string; destino: DestinoItem; motivo: MotivoItem | null };
export type EntradaDecisao = {
  devolucaoId: string;
  /** A versão dos dados do Operador que o Gestor viu: se mudou, a decisão é recusada. */
  dadosVersao: number;
  /** Um clique para o pacote todo (null: só o ajuste por unidade). */
  geral: { destino: DestinoItem; motivo: MotivoItem | null } | null;
  /** "Ajustar por unidade": vence o geral na unidade. */
  porUnidade: DecisaoUnidade[];
  observacao: string | null;
};

export const LIMITE_OBSERVACAO_ANALISE = 500;
export const LIMITE_MOTIVO_CORRECAO = 500;
export const MINIMO_MOTIVO_CORRECAO = 3;

export const MENSAGEM_DADOS_MUDARAM = 'O Operador editou esta devolução. Revise e decida de novo.';

/** Decisão do pacote para listas e filtros: todas Bom, todas Problema ou Mista. */
export type ResumoDecisao = 'BOM' | 'PROBLEMA' | 'MISTA';
export const ROTULO_RESUMO_DECISAO: Record<ResumoDecisao, string> = { BOM: 'Bom', PROBLEMA: 'Problema', MISTA: 'Mista' };

export function resumoDaDecisao(destinos: (DestinoItem | null)[]): ResumoDecisao | null {
  const bom = destinos.includes('BOM');
  const problema = destinos.includes('PROBLEMA');
  if (bom && problema) return 'MISTA';
  if (bom) return 'BOM';
  if (problema) return 'PROBLEMA';
  return null;
}

function erroDoDestino(destino: DestinoItem, motivo: MotivoItem | null): string | null {
  if (destino === 'PROBLEMA' && (motivo === null || motivo === 'AUSENTE')) return 'Escolha o motivo do problema.';
  if (destino === 'BOM' && motivo !== null) return 'Estoque Bom não leva motivo.';
  return null;
}

/** Contrato §8.3: Problema exige motivo (≠ Ausente); ausente não tem destino; toda unidade presente decidida; observação ≤ 500. */
export function validarDecisao(e: EntradaDecisao, unidades: { id: string; ausente: boolean }[]): { erros: string[] } {
  const erros = new Set<string>();
  const presentes = unidades.filter((u) => !u.ausente);
  // Pacote todo ausente: o Gestor só confirma; o geral (se veio) não grava nada.
  if (e.geral && presentes.length > 0) {
    const erro = erroDoDestino(e.geral.destino, e.geral.motivo);
    if (erro) erros.add(erro);
  }
  const vistas = new Set<string>();
  for (const p of e.porUnidade) {
    const u = unidades.find((x) => x.id === p.itemId);
    if (!u) erros.add('Unidade não encontrada nesta devolução.');
    else if (u.ausente) erros.add('Unidade ausente não tem estoque.');
    if (vistas.has(p.itemId)) erros.add('Unidade repetida na decisão.');
    vistas.add(p.itemId);
    const erro = erroDoDestino(p.destino, p.motivo);
    if (erro) erros.add(erro);
  }
  if (!e.geral && presentes.some((u) => !vistas.has(u.id))) erros.add('Decida o estoque de todas as unidades.');
  if ((e.observacao ?? '').length > LIMITE_OBSERVACAO_ANALISE) erros.add(`A observação tem no máximo ${LIMITE_OBSERVACAO_ANALISE} caracteres.`);
  return { erros: [...erros] };
}

/** O destino final de cada unidade presente (o ajuste vence o geral). Supõe a entrada já validada. */
export function destinosFinais(e: EntradaDecisao, unidades: { id: string; ausente: boolean }[]): Map<string, { destino: DestinoItem; motivo: MotivoItem | null }> {
  const finais = new Map<string, { destino: DestinoItem; motivo: MotivoItem | null }>();
  for (const u of unidades) {
    if (u.ausente) continue;
    const ajuste = e.porUnidade.find((p) => p.itemId === u.id);
    const d = ajuste ?? e.geral;
    if (d) finais.set(u.id, { destino: d.destino, motivo: d.destino === 'BOM' ? null : d.motivo });
  }
  return finais;
}

/**
 * Fotos que precisam estar prontas para o Gestor decidir (R4, R9-5): as 12 do pacote, com o Defeito opcional (pacote sem
 * defeito); o pacote todo ausente dispensa produto, etiqueta e código (se houver código, ele também tem que estar pronto).
 */
export function fotosExigidasNaAnalise(p: { todasAusentes: boolean }): FotoDoPacoteV2[] {
  if (p.todasAusentes) return [];
  return FOTOS_DO_PACOTE_V2.filter((t) => t !== 'PROD_DEFEITO');
}

/** "45 min", "2 h 5 min", "3 dias": o tempo até decidir no Histórico. */
export function textoDoTempo(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return '—';
  const minutos = Math.round(ms / 60_000);
  if (minutos < 60) return `${minutos} min`;
  const horas = Math.floor(minutos / 60);
  if (horas < 24) return minutos % 60 > 0 ? `${horas} h ${minutos % 60} min` : `${horas} h`;
  const dias = Math.floor(horas / 24);
  return `${dias} ${dias === 1 ? 'dia' : 'dias'}`;
}
