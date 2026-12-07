import type { CartaoAnalise, FilaAnalise } from './consultas';
import type { CartaoAnaliseRetirada, FilaAnaliseRetiradas } from './consultas-retiradas';

/**
 * (extra, E35) A fila do Gestor em `/fluxo/analise` com as devoluções e as retiradas do Full juntas (plano §5). Puro: as
 * consultas de cada lado continuam separadas (a da devolução, viva, não muda); aqui só se juntam e ordenam.
 */
export type CartaoFilaAnalise = ({ tipo: 'DEVOLUCAO' } & CartaoAnalise) | ({ tipo: 'RETIRADA'; urgenteML?: false } & CartaoAnaliseRetirada);

export type FilaAnaliseUnificada = {
  paraDecidir: CartaoFilaAnalise[];
  revisar: CartaoFilaAnalise[];
  aguardandoGuardar: CartaoFilaAnalise[];
};

const tempo = (d: Date | null) => d?.getTime() ?? Number.MAX_SAFE_INTEGER;
const urgente = (c: CartaoFilaAnalise) => Number(c.tipo === 'DEVOLUCAO' && c.urgenteML);

/** Para decidir: urgentes do ML primeiro, depois a enviada há mais tempo (a mesma ordem da devolução). */
function ordemParaDecidir(a: CartaoFilaAnalise, b: CartaoFilaAnalise): number {
  return urgente(b) - urgente(a) || tempo(a.enviadaAnaliseEm) - tempo(b.enviadaAnaliseEm);
}

/** Decididas: a guarda vencida antes de tudo, depois as urgentes do ML, depois a decidida há mais tempo. */
function ordemDecididas(a: CartaoFilaAnalise, b: CartaoFilaAnalise): number {
  return Number(b.guardaVencida) - Number(a.guardaVencida) || urgente(b) - urgente(a) || tempo(a.analisadaEm) - tempo(b.analisadaEm);
}

function juntar(devs: CartaoAnalise[], rets: CartaoAnaliseRetirada[], ordem: (a: CartaoFilaAnalise, b: CartaoFilaAnalise) => number): CartaoFilaAnalise[] {
  const todos: CartaoFilaAnalise[] = [...devs.map((c) => ({ tipo: 'DEVOLUCAO' as const, ...c })), ...rets.map((c) => ({ tipo: 'RETIRADA' as const, ...c }))];
  return todos.sort(ordem);
}

export function juntarFilasDeAnalise(dev: FilaAnalise, ret: FilaAnaliseRetiradas): FilaAnaliseUnificada {
  return {
    paraDecidir: juntar(dev.paraDecidir, ret.paraDecidir, ordemParaDecidir),
    revisar: juntar(dev.revisar, ret.revisar, ordemDecididas),
    aguardandoGuardar: juntar(dev.aguardandoGuardar, ret.aguardandoGuardar, ordemDecididas),
  };
}
