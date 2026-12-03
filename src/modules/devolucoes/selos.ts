import { formatarDiaMes } from '@/lib/formatar';
import { prazoVencendo } from '@/modules/acabamento/alertas-regras';
import { SELO_SITUACAO_NOTA, type SituacaoNotaFiscal } from '@/modules/fiscal/dominio';
import { selosExtrasML, type EntradaSelosML } from '@/modules/mercado-livre/selos';
import { guardaVencida, type Canal, type StatusDevolucao } from './dominio';

export type TomSelo = 'erro' | 'atencao' | 'destaque' | 'bom' | 'neutro';
export type DadosSelo = { texto: string; tom: TomSelo };

type Entrada = {
  canal: Canal | null;
  status: StatusDevolucao;
  naoIdentificada: boolean;
  entregueSegundoCanalEm: Date | null;
  prazoConferenciaCanal: Date | null;
  /** A NF de devolução que não está cancelada (Fase 4). */
  situacaoNota?: SituacaoNotaFiscal | null;
  /** Extras do ML (integração Bitbrain §4.5). */
  ml?: EntradaSelosML | null;
  /** (extra, E34) A última decisão do Gestor: em Aguardando guardar, a guarda vence no fim do dia dela (R11-b). */
  analisadaEm?: Date | null;
};

/**
 * Onde o prazo do canal ainda importa: antes de a resposta ir ao ML. (E34) Na v2 a resposta só sai no "Guardei", então
 * Aguardando análise e Aguardando guardar entram (contrato R9-3).
 */
const ANTES_DA_CONFERENCIA: StatusDevolucao[] = ['PENDENTE_CHEGADA', 'AGUARDANDO_CONFERENCIA', 'EM_CONFERENCIA', 'AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR'];
/** (extra, E34) Selo do cartão decidido e não guardado no dia (R11-b): vermelho para o Gestor também. */
export const SELO_GUARDA_VENCIDA = 'Guardar: venceu';
const TOM_DA_NOTA: Partial<Record<SituacaoNotaFiscal, TomSelo>> = { PROCESSANDO: 'destaque', REJEITADA: 'erro', AUTORIZADA: 'bom' };

/** Selos do cartão (spec §6.0: prazo, entregue pelo ML etc.). Calculados aqui, fora do componente, porque dependem da hora. */
export function selosDaDevolucao(d: Entrada, agora: Date): DadosSelo[] {
  const selos: DadosSelo[] = [];
  if (d.naoIdentificada) selos.push({ texto: 'Não identificada', tom: 'erro' });
  if (d.status === 'AGUARDANDO_GUARDAR' && guardaVencida(d.analisadaEm ?? null, agora)) selos.push({ texto: SELO_GUARDA_VENCIDA, tom: 'erro' });
  if (d.ml) selos.push(...selosExtrasML(d.ml, d.prazoConferenciaCanal));
  if (d.entregueSegundoCanalEm && d.status === 'PENDENTE_CHEGADA') {
    selos.push({ texto: d.canal === 'MERCADO_LIVRE' ? 'Entregue (ML)' : 'Entregue pelo canal', tom: 'atencao' });
  }
  if (d.prazoConferenciaCanal && !d.ml?.urgente && ANTES_DA_CONFERENCIA.includes(d.status)) {
    const vencendo = prazoVencendo(d.prazoConferenciaCanal, agora);
    selos.push({ texto: `Prazo ${formatarDiaMes(d.prazoConferenciaCanal)}`, tom: vencendo ? 'erro' : 'neutro' });
  }
  const tomNota = d.situacaoNota ? TOM_DA_NOTA[d.situacaoNota] : undefined;
  if (d.situacaoNota && tomNota) selos.push({ texto: SELO_SITUACAO_NOTA[d.situacaoNota], tom: tomNota });
  return selos;
}

export const TOM_DO_STATUS: Record<StatusDevolucao, TomSelo> = {
  PENDENTE_CHEGADA: 'neutro',
  AGUARDANDO_CONFERENCIA: 'destaque',
  EM_CONFERENCIA: 'destaque',
  AGUARDANDO_NF: 'destaque',
  CONCLUIDA: 'neutro',
  CANCELADA: 'erro',
  EXTRAVIADA: 'erro',
  NO_CD_MARKETPLACE: 'atencao',
  AGUARDANDO_ANALISE: 'destaque',
  AGUARDANDO_GUARDAR: 'destaque',
};
