import { eq, sql } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { devolucoes } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { FLUXO_E34, type StatusDevolucao } from '@/modules/devolucoes/dominio';
import { travandoComEsperaCurta } from '@/modules/devolucoes/espera-da-linha';
import { registrarEvento } from '@/modules/historico/eventos';

/** A foto do comprovante do "Guardei" não é edição do pacote: não muda o que o Gestor decidiu. */
const CAMPOS_QUE_NAO_SAO_EDICAO = new Set(['foto:GUARDADO']);

/**
 * (extra, E34) Registra uma edição do pacote do fluxo novo (contrato §2, "Edição do Operador"), já com a devolução travada:
 * - EM_CONFERENCIA: só `dados_versao + 1`;
 * - AGUARDANDO_ANALISE: `dados_versao + 1` e o evento `pacote_editado_pelo_operador` (o cartão do Gestor mostra "editada");
 * - AGUARDANDO_GUARDAR: também `editada_apos_decisao_em` (o Gestor vê em "Revisar"; o "Guardei" fica bloqueado até ele
 *   aceitar) e o evento com `aposDecisao: true`.
 * Devolve a nova `dados_versao` (ou null quando nada mudou: fluxo antigo, outro estado ou campo que não é edição).
 */
export async function registrarEdicaoDoPacote(
  tx: DbOuTx,
  devolucaoId: string,
  usuario: UsuarioSessao,
  campos: string[],
  agora: Date = new Date(),
): Promise<number | null> {
  const editados = campos.filter((c) => !CAMPOS_QUE_NAO_SAO_EDICAO.has(c));
  if (editados.length === 0) return null;
  // Quem chama já travou a linha (o registro da foto, a edição); travar de novo na mesma transação é imediato, e a espera
  // curta protege quem chamar sem a trava (contrato R4).
  const [d] = await travandoComEsperaCurta(tx, () =>
    tx
      .select({ status: devolucoes.status, fluxoVersao: devolucoes.fluxoVersao })
      .from(devolucoes)
      .where(eq(devolucoes.id, devolucaoId))
      .for('update'),
  );
  if (!d || d.fluxoVersao !== FLUXO_E34) return null;
  const status: StatusDevolucao = d.status;
  if (status !== 'EM_CONFERENCIA' && status !== 'AGUARDANDO_ANALISE' && status !== 'AGUARDANDO_GUARDAR') return null;
  const aposDecisao = status === 'AGUARDANDO_GUARDAR';
  const [nova] = await tx
    .update(devolucoes)
    .set({
      dadosVersao: sql`${devolucoes.dadosVersao} + 1`,
      atualizadaEm: agora,
      ...(aposDecisao ? { editadaAposDecisaoEm: agora } : {}),
    })
    .where(eq(devolucoes.id, devolucaoId))
    .returning({ dadosVersao: devolucoes.dadosVersao });
  if (status !== 'EM_CONFERENCIA') {
    await registrarEvento(tx, {
      entidade: 'devolucao',
      entidadeId: devolucaoId,
      acao: 'pacote_editado_pelo_operador',
      usuarioId: usuario.id,
      em: agora,
      dados: { campos: editados, aposDecisao, dadosVersao: nova.dadosVersao },
    });
  }
  return nova.dadosVersao;
}

/**
 * (extra, E34) Hook chamado pelo registro da foto (`registrarRecebida`), pela remoção e pela edição de dados do pacote: sobe
 * `dados_versao`, marca `editada_apos_decisao_em` quando já houve decisão e grava o evento `pacote_editado_pelo_operador`
 * (ver `registrarEdicaoDoPacote`). REGRAS (contrato R4): roda dentro da transação que já travou a devolução; a foto RECEBIDA
 * repetida não chega aqui (o registro é idempotente pelo `idCliente`). A troca de "Ausente" depois da decisão (que volta a
 * AGUARDANDO_ANALISE) é da edição da unidade (`editarUnidadeDepoisDoEnvio`). No fluxo antigo não faz nada.
 */
export async function aoMudarPacote(tx: DbOuTx, devolucaoId: string, usuario: UsuarioSessao, o: { campo: string; agora?: Date }): Promise<void> {
  await registrarEdicaoDoPacote(tx, devolucaoId, usuario, [o.campo], o.agora ?? new Date());
}
