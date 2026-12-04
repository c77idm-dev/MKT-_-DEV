import { and, eq, inArray, sql } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { itensRetiradaFull, retiradasFull } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { registrarEvento } from '@/modules/historico/eventos';
import { FLUXO_RETIRADA_E35, type SituacaoRetirada } from './dominio';

/** Depois do envio: as fotos refeitas são edição (D10). Na Aberta, ainda não há o que o Gestor tenha visto. */
const EDICAO_DEPOIS_DO_ENVIO: readonly SituacaoRetirada[] = ['AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR'];

/** O comprovante do "Guardei" não é edição (não muda o que o Gestor decidiu); o despachante já não o manda, por garantia. */
const CAMPOS_QUE_NAO_SAO_EDICAO = new Set(['foto:GUARDADO', 'foto:CHAT']);

/** `foto:PROD_DEFEITO:item <id>`: a foto do Defeito do item. */
const FOTO_DEFEITO_DO_ITEM = /^foto:PROD_DEFEITO:item ([0-9a-f-]{36})$/i;

/**
 * (extra, E35, R4 e D10) Hook chamado pelo registro da foto (`registrarRecebida`, `midia/recepcao.ts`) DENTRO da transação que já
 * travou a retirada, só no fluxo 2 e só para a etiqueta da retirada e as 12 de cada item. `o.campo`: `foto:FOTO_1_ETIQUETA` ou
 * `foto:PROD_FRENTE:item <itemId>` (o formato do evento `retirada_full_editada_pelo_operador`).
 * - (§3.1) A foto do Defeito de um item desmarca o "Sem defeito" dele (em qualquer situação).
 * - ABERTA: nada mais (ainda não foi ao Gestor).
 * - AGUARDANDO_ANALISE: `dados_versao + 1` e o evento (o cartão do Gestor diz "editada"; a decisão com a versão velha é recusada).
 * - AGUARDANDO_GUARDAR: também `editada_apos_decisao_em` (o Gestor vê em "Revisar"; o "Guardei" espera ele confirmar) e o evento
 *   com `aposDecisao: true`.
 */
export async function aoMudarRetirada(tx: DbOuTx, retiradaId: string, usuario: UsuarioSessao, o: { campo: string; agora?: Date }): Promise<void> {
  if (CAMPOS_QUE_NAO_SAO_EDICAO.has(o.campo)) return;
  const agora = o.agora ?? new Date();
  const defeito = FOTO_DEFEITO_DO_ITEM.exec(o.campo);
  if (defeito) {
    await tx
      .update(itensRetiradaFull)
      .set({ semDefeito: false })
      .where(and(eq(itensRetiradaFull.id, defeito[1]), eq(itensRetiradaFull.retiradaId, retiradaId), eq(itensRetiradaFull.semDefeito, true)));
  }
  // Um UPDATE só (a retirada já está travada por quem chama). Fora do fluxo 2 ou dos dois estados, não muda nada.
  const [nova] = await tx
    .update(retiradasFull)
    .set({
      dadosVersao: sql`${retiradasFull.dadosVersao} + 1`,
      editadaAposDecisaoEm: sql`case when ${retiradasFull.situacao} = 'AGUARDANDO_GUARDAR' then ${agora.toISOString()}::timestamptz else ${retiradasFull.editadaAposDecisaoEm} end`,
    })
    .where(
      and(eq(retiradasFull.id, retiradaId), eq(retiradasFull.fluxoVersao, FLUXO_RETIRADA_E35), inArray(retiradasFull.situacao, [...EDICAO_DEPOIS_DO_ENVIO])),
    )
    .returning({ dadosVersao: retiradasFull.dadosVersao, situacao: retiradasFull.situacao });
  if (!nova) return;
  await registrarEvento(tx, {
    entidade: 'retirada_full',
    entidadeId: retiradaId,
    acao: 'retirada_full_editada_pelo_operador',
    usuarioId: usuario.id,
    em: agora,
    dados: { campos: [o.campo], aposDecisao: nova.situacao === 'AGUARDANDO_GUARDAR', dadosVersao: nova.dadosVersao },
  });
}
