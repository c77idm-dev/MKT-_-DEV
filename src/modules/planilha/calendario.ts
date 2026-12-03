/** (extra, E33) Contas do calendário do filtro "Período". Datas como "2026-11-30"; sem fuso do navegador nas contas. */

export type AtalhoPeriodo = '7' | '30' | '90' | 'mes';
export type Periodo = { de?: string; ate?: string };
export type MesAno = { ano: number; mes: number };

const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const DIAS_DA_SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'] as const;

function paraIso(d: Date): string {
  return d.toISOString().slice(0, 10);
}
function deIso(iso: string): Date {
  return new Date(`${iso}T00:00:00Z`);
}

/** O dia de hoje em São Paulo (o mesmo fuso do filtro no servidor). */
export function hojeIso(agora: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(agora);
}

export function somarDias(iso: string, dias: number): string {
  const d = deIso(iso);
  d.setUTCDate(d.getUTCDate() + dias);
  return paraIso(d);
}

export function atalhoPeriodo(atalho: AtalhoPeriodo, hoje: string): { de: string; ate: string } {
  if (atalho === 'mes') {
    const [ano, mes] = hoje.split('-').map(Number);
    const ultimo = new Date(Date.UTC(ano, mes, 0));
    return { de: `${hoje.slice(0, 7)}-01`, ate: paraIso(ultimo) };
  }
  return { de: somarDias(hoje, -(Number(atalho) - 1)), ate: hoje };
}

/** Semanas (domingo a sábado) do mês; `mes` de 0 a 11. Fora do mês, null. */
export function diasDoMes(ano: number, mes: number): (string | null)[][] {
  const primeiro = new Date(Date.UTC(ano, mes, 1));
  const quantos = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate();
  const celulas: (string | null)[] = Array.from({ length: primeiro.getUTCDay() }, () => null);
  for (let dia = 1; dia <= quantos; dia++) celulas.push(paraIso(new Date(Date.UTC(ano, mes, dia))));
  while (celulas.length % 7 !== 0) celulas.push(null);
  const semanas: (string | null)[][] = [];
  for (let i = 0; i < celulas.length; i += 7) semanas.push(celulas.slice(i, i + 7));
  return semanas;
}

export function mesVizinho({ ano, mes }: MesAno, passo: 1 | -1): MesAno {
  const d = new Date(Date.UTC(ano, mes + passo, 1));
  return { ano: d.getUTCFullYear(), mes: d.getUTCMonth() };
}

export function nomeDoMes({ ano, mes }: MesAno): string {
  return `${MESES[mes]} de ${ano}`;
}

/** O que cada toque num dia faz: começa o intervalo, fecha (invertendo se vier antes) ou recomeça. */
export function escolherDia(atual: Periodo, dia: string): Periodo {
  if (!atual.de || atual.ate) return { de: dia };
  return dia < atual.de ? { de: dia, ate: atual.de } : { de: atual.de, ate: dia };
}

export function rotuloDia(iso: string): string {
  const [ano, mes, dia] = iso.split('-').map(Number);
  return `${dia} de ${MESES[mes - 1]} de ${ano}`;
}
