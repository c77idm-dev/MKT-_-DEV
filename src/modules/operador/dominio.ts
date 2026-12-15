/**
 * (extra) Regras puras da aba Operador (Gestor): período, início do dia em Brasília e números por operador.
 * Sem imports com "@/": é lido também pelos testes de unidade, sem banco.
 */

export type Periodo = 'hoje' | '7d' | '30d';
const PERIODOS: readonly Periodo[] = ['hoje', '7d', '30d'];

/** (extra) Valor que não é um período conhecido vira "hoje" (padrão da tela). */
export function lerPeriodo(texto: string): Periodo {
  return (PERIODOS as readonly string[]).includes(texto) ? (texto as Periodo) : 'hoje';
}

/**
 * (extra) Brasília é UTC−3 fixo desde 2019 (sem horário de verão). Por isso o dia de Brasília é o dia UTC
 * de (agora − 3h), e o começo dele é 00:00 de Brasília = 03:00 UTC.
 */
const DESLOCAMENTO_BRASILIA_MS = 3 * 60 * 60 * 1000;
const DIA_MS = 24 * 60 * 60 * 1000;

/** (extra) 00:00 do dia de hoje em America/Sao_Paulo, como instante. */
export function inicioDoDiaSP(agora: Date): Date {
  const deslocado = new Date(agora.getTime() - DESLOCAMENTO_BRASILIA_MS);
  return new Date(Date.UTC(deslocado.getUTCFullYear(), deslocado.getUTCMonth(), deslocado.getUTCDate(), 3, 0, 0));
}

/**
 * (extra) Janela do período: "hoje" começa hoje às 00:00; "7d" e "30d" começam 6 e 29 dias antes (dias
 * completos de Brasília, incluindo hoje). O fim é `agora`.
 */
export function intervaloDoPeriodo(p: Periodo, agora: Date): { de: Date; ate: Date } {
  const diasAtras = p === '7d' ? 6 : p === '30d' ? 29 : 0;
  const inicioHoje = inicioDoDiaSP(agora);
  return { de: new Date(inicioHoje.getTime() - diasAtras * DIA_MS), ate: agora };
}

/** (extra) Média das durações em minutos, arredondada para o minuto inteiro; sem nenhuma duração = null. */
export function mediaMinutos(duracoesMs: number[]): number | null {
  if (duracoesMs.length === 0) return null;
  const somaMs = duracoesMs.reduce((total, d) => total + d, 0);
  return Math.round(somaMs / duracoesMs.length / 60000);
}

export type NumerosOperador = {
  operadorId: string;
  nome: string;
  enviadas: number;
  guardadas: number;
  minutosMedioConferencia: number | null;
};

/** (extra) Quem mais enviou aparece primeiro; empate pelo nome. Devolve uma cópia, sem mexer na lista original. */
export function ordenarNumeros(n: NumerosOperador[]): NumerosOperador[] {
  return [...n].sort((a, b) => b.enviadas - a.enviadas || a.nome.localeCompare(b.nome, 'pt-BR'));
}
