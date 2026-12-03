import type { DbOuTx } from '@/db/client';
import type { UsuarioSessao } from '@/modules/auth/usuarios';

/**
 * ESQUELETO (E34, Frente 0). Dona: Frente A.
 * Hook chamado pelo registro da foto, pela remoção e pela edição de dados do pacote: sobe `dados_versao`, marca
 * `editada_apos_decisao_em` quando já houve decisão, grava o evento `pacote_editado_pelo_operador` e, se a edição troca
 * "Ausente" depois da decisão, volta a AGUARDANDO_ANALISE. REGRAS (contrato R4): roda dentro da transação que já travou a
 * devolução (`travandoComEsperaCurta`) e revalida status e empresa; foto RECEBIDA repetida é idempotente.
 * Hoje não faz nada: as devoluções do fluxo 1 não têm `dados_versao` em uso.
 */
/* eslint-disable-next-line @typescript-eslint/no-unused-vars */
export async function aoMudarPacote(_tx: DbOuTx, _devolucaoId: string, _usuario: UsuarioSessao, _o: { campo: string }): Promise<void> {
  return;
}
