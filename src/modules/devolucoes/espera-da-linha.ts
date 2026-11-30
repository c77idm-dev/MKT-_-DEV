import { sql } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { ehLockTimeout } from '@/db/erros';
import { ErroDevolucao } from './erros';

/**
 * (extra, E29, revisão) A linha da devolução pode estar presa pela tarefa `ml.enviar-resultado`, que chama o ML dentro
 * da transação (no pior caso, cerca de 3 minutos). As correções do Gestor esperam a linha só este tempo e depois dizem
 * por quê, em vez de deixar a tela pendurada. A tarefa do worker e a conferência do Operador não usam este limite.
 */
const ESPERA_PADRAO_MS = 5000;
let esperaMs = ESPERA_PADRAO_MS;

export const MENSAGEM_LINHA_OCUPADA = 'Esta devolução está enviando o resultado ao ML. Tente de novo em instantes.';

/** Só para testes: encurta (ou, sem argumento, restaura) a espera. */
export function definirEsperaDaLinhaParaTestes(ms: number = ESPERA_PADRAO_MS): void {
  esperaMs = ms;
}

/**
 * Roda a leitura que trava a linha (SELECT … FOR UPDATE) com `lock_timeout` curto, só para ela (`SET LOCAL`, via
 * `set_config(…, true)`): depois que a linha é nossa, as outras esperas da transação voltam ao normal. Traduz o
 * `lock_timeout` (SQLSTATE 55P03) na mensagem em português.
 */
export async function travandoComEsperaCurta<T>(tx: DbOuTx, leitura: () => Promise<T>): Promise<T> {
  await tx.execute(sql`select set_config('lock_timeout', ${`${esperaMs}ms`}, true)`);
  let resultado: T;
  try {
    resultado = await leitura();
  } catch (erro) {
    if (ehLockTimeout(erro)) throw new ErroDevolucao(MENSAGEM_LINHA_OCUPADA);
    throw erro;
  }
  await tx.execute(sql`select set_config('lock_timeout', '0', true)`);
  return resultado;
}
