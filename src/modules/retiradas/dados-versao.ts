import type { DbOuTx } from '@/db/client';
import type { UsuarioSessao } from '@/modules/auth/usuarios';

/**
 * (extra, E35) ESQUELETO da Frente 0; dona: Frente A (assinatura congelada, plano §11.2).
 *
 * Hook chamado pelo registro da foto (`registrarRecebida`, `midia/recepcao.ts`) DENTRO da transação que já travou a retirada,
 * só para a retirada do fluxo 2 e só para as fotos que são edição: a etiqueta da retirada e as 12 de cada item (nunca
 * `GUARDADO` nem `CHAT`; o despachante já filtra). `o.campo` vem no formato do evento `retirada_full_editada_pelo_operador`:
 * `foto:FOTO_1_ETIQUETA` ou `foto:PROD_FRENTE:item <itemId>`. A Frente A implementa (plano R4 e D10): ABERTA não faz nada;
 * AGUARDANDO_ANALISE sobe `dados_versao` e grava o evento; AGUARDANDO_GUARDAR também marca `editada_apos_decisao_em`
 * (`aposDecisao: true`). Enquanto esqueleto, não faz nada.
 */
export async function aoMudarRetirada(tx: DbOuTx, retiradaId: string, usuario: UsuarioSessao, o: { campo: string; agora?: Date }): Promise<void> {
  void tx;
  void retiradaId;
  void usuario;
  void o;
}
