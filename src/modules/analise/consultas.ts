import type { DbOuTx } from '@/db/client';
import type { Escopo } from '@/modules/empresas/tipos';

/**
 * ESQUELETO (E34, Frente 0). Dona: Frente B (que troca o corpo pela contagem de devoluções em AGUARDANDO_ANALISE da empresa
 * do escopo, com `devolucaoNoEscopo`). Devolve 0 até lá: a Frente D já pode importar sem esperar.
 */
/* eslint-disable-next-line @typescript-eslint/no-unused-vars */
export async function contagemParaDecidir(_db: DbOuTx, _escopo: Escopo): Promise<number> {
  return 0;
}
