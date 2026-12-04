/**
 * (extra, E34) Visões da linha do tempo de uma devolução (contrato §7.2). Puro: sem banco, usado pela linha do tempo e
 * pelas telas. A visão do Operador mostra só a lista branca abaixo (fotos, conferência, envio, decisão e observação do
 * Gestor, guardar, chat resolvido e correções do Gestor): nada de NF, lote, ML interno nem dossiê.
 */
import { ROTULO_RESUMO_DECISAO, resumoDaDecisao } from '@/modules/analise/dominio';
import { ROTULO_DESTINO, ROTULO_MOTIVO, rotuloStatus, type DestinoItem, type MotivoItem } from '@/modules/devolucoes/dominio';
import { ehTipoEvidencia, ROTULO_EVIDENCIA } from '@/modules/midia/dominio';
import { complementoDoEvento } from './complementos';
import { ROTULOS_RETIRADAS } from './rotulos/retiradas';

export type VisaoLinhaDoTempo = 'OPERADOR' | 'GESTOR';

export const ACOES_VISIVEIS_AO_OPERADOR: ReadonlySet<string> = new Set([
  // Chegada e conferência
  'criada',
  'criada_nao_identificada',
  'recebimento_sem_cadastro_produtos_informados',
  'recebida',
  'identificada',
  'conferencia_iniciada',
  'conferencia_interrompida',
  'conferencia_trava_liberada',
  'conferencia_concluida',
  'item_conferido',
  // Fotos
  'evidencia_enviada',
  'evidencia_refeita',
  'evidencia_removida',
  'evidencia_falhou',
  // Análise e guarda (E34)
  'enviada_para_analise',
  'analise_decidida',
  'analise_decisao_alterada',
  'analise_decisao_confirmada',
  'pacote_editado_pelo_operador',
  'analise_reaberta_por_edicao',
  'correcao_pedida',
  'guardada_no_estoque',
  // Chat
  'conversa_resolvida',
  'conversa_reaberta',
  // Correções do Gestor
  'conferencia_reaberta',
  'chegada_desfeita',
  'destino_trocado',
  'dados_corrigidos',
  'cancelada',
  'extraviada',
  'empresa_alterada',
]);

export function visivelNaVisao(acao: string, visao: VisaoLinhaDoTempo): boolean {
  return visao === 'GESTOR' || ACOES_VISIVEIS_AO_OPERADOR.has(acao);
}

/**
 * (extra, E35) A lista branca da linha do tempo da retirada na visão do Operador (plano §8.2): tudo da retirada (os eventos
 * `retirada_full_*`, as fotos, as correções do Gestor, o chat e a retenção) menos apagar, restaurar e mudar de empresa.
 */
export const ACOES_RETIRADA_VISIVEIS_AO_OPERADOR: ReadonlySet<string> = new Set([
  ...Object.keys(ROTULOS_RETIRADAS),
  'evidencia_enviada',
  'evidencia_refeita',
  'evidencia_removida',
  'evidencia_falhou',
  'evidencia_processada',
  'retirada_reaberta',
  'retirada_destino_trocado',
  'conversa_resolvida',
  'conversa_reaberta',
  'midia_apagada_retencao',
]);

export function visivelNaVisaoRetirada(acao: string, visao: VisaoLinhaDoTempo): boolean {
  return visao === 'GESTOR' || ACOES_RETIRADA_VISIVEIS_AO_OPERADOR.has(acao);
}

type Dados = Record<string, unknown> | null;

function texto(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
}

function rotuloDaFoto(tipo: unknown): string | null {
  return typeof tipo === 'string' && ehTipoEvidencia(tipo) ? ROTULO_EVIDENCIA[tipo] : null;
}

type UnidadeDecidida = { unidade?: number; destino: DestinoItem | null; motivo: MotivoItem | null };

function unidadesDe(v: unknown): UnidadeDecidida[] {
  return Array.isArray(v) ? (v.filter((u) => u && typeof u === 'object') as UnidadeDecidida[]) : [];
}

/** "Estoque Bom", "Estoque Problema (Avariado)" ou "Mista: 1 Bom, 1 Problema". */
export function textoDaDecisao(unidades: UnidadeDecidida[]): string | null {
  const resumo = resumoDaDecisao(unidades.map((u) => u.destino ?? null));
  if (!resumo) return unidades.length > 0 ? 'Todas as unidades ausentes' : null;
  if (resumo === 'MISTA') {
    const bom = unidades.filter((u) => u.destino === 'BOM').length;
    const problema = unidades.filter((u) => u.destino === 'PROBLEMA').length;
    return `${ROTULO_RESUMO_DECISAO.MISTA}: ${bom} Bom, ${problema} Problema`;
  }
  const motivos = [...new Set(unidades.filter((u) => u.destino === 'PROBLEMA' && u.motivo).map((u) => ROTULO_MOTIVO[u.motivo as MotivoItem]))];
  return `${ROTULO_DESTINO[resumo]}${motivos.length > 0 ? ` (${motivos.join(', ')})` : ''}`;
}

const NOME_DO_CAMPO: Record<string, string> = {
  observacao: 'observação',
  ausente: 'ausente',
  ean: 'EAN',
  eanLido: 'EAN',
  serial: 'número de série',
  loteFabricacao: 'lote',
  validade: 'validade',
  video: 'Vídeo de Prova',
};

function textoDoCampo(campo: string): string {
  const [tipo, resto] = campo.split(':', 2);
  if (tipo === 'foto') return rotuloDaFoto(resto) ?? 'foto';
  const nome = NOME_DO_CAMPO[tipo] ?? 'dados';
  return resto ? `${nome} da ${resto}` : nome;
}

/**
 * O complemento de cada evento na linha do tempo, lido só dos campos conhecidos de cada ação (nada de dado cru do evento:
 * a visão do Operador não pode vazar o que a lista branca esconde).
 */
export function detalheDoEvento(e: { acao: string; de: string | null; para: string | null; dados: Dados }): string | null {
  const d = e.dados ?? {};
  const partes: string[] = [];
  const complemento = complementoDoEvento(e.acao, e.dados);
  if (complemento) partes.push(complemento);
  switch (e.acao) {
    case 'analise_decidida': {
      const decisao = textoDaDecisao(unidadesDe(d.porUnidade));
      if (decisao) partes.push(decisao);
      break;
    }
    case 'analise_decisao_alterada': {
      const depois = d.depois && typeof d.depois === 'object' ? (d.depois as { unidades?: unknown }) : {};
      const decisao = textoDaDecisao(unidadesDe(depois.unidades));
      if (decisao) partes.push(`Agora: ${decisao}`);
      break;
    }
    case 'enviada_para_analise':
      if (typeof d.fotos === 'number') partes.push(`${d.fotos} fotos`);
      break;
    case 'correcao_pedida': {
      const fotos = Array.isArray(d.fotosRecusadas) ? d.fotosRecusadas.map(rotuloDaFoto).filter((x): x is string => x !== null) : [];
      if (fotos.length > 0) partes.push(`Refazer: ${fotos.join(', ')}`);
      break;
    }
    case 'pacote_editado_pelo_operador': {
      const campos = Array.isArray(d.campos) ? d.campos.filter((c): c is string => typeof c === 'string').map(textoDoCampo) : [];
      if (campos.length > 0) partes.push(`Mudou: ${campos.join(', ')}`);
      if (d.aposDecisao === true) partes.push('(depois da decisão)');
      break;
    }
    case 'guardada_no_estoque': {
      const n = (v: unknown) => (typeof v === 'number' ? v : 0);
      const resumo = [
        n(d.unidadesBom) > 0 ? `${n(d.unidadesBom)} no Estoque Bom` : null,
        n(d.unidadesProblema) > 0 ? `${n(d.unidadesProblema)} no Estoque Problema` : null,
        n(d.ausentes) > 0 ? `${n(d.ausentes)} ausente${n(d.ausentes) > 1 ? 's' : ''}` : null,
      ].filter((x): x is string => x !== null);
      if (resumo.length > 0) partes.push(resumo.join(', '));
      break;
    }
    case 'evidencia_enviada':
    case 'evidencia_refeita':
    case 'evidencia_removida':
    case 'evidencia_falhou':
    case 'evidencia_processada': {
      const foto = rotuloDaFoto(d.tipo);
      if (foto) partes.push(`"${foto}"`);
      break;
    }
  }
  if (e.para && e.de !== e.para) partes.push(`${e.de ? `${rotuloStatus(e.de)} → ` : ''}${rotuloStatus(e.para)}`);
  const motivo = texto(d.motivo);
  if (motivo && (e.acao === 'correcao_pedida' || !['analise_decidida', 'analise_decisao_alterada'].includes(e.acao))) partes.push(`Motivo: ${motivo}`);
  const observacao = e.acao === 'analise_decidida' || e.acao === 'analise_decisao_alterada' ? texto(d.observacao) : null;
  if (observacao) partes.push(`Obs.: "${observacao}"`);
  return partes.length > 0 ? partes.join(' · ') : null;
}
