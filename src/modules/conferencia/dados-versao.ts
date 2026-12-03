import { and, eq, inArray, sql } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { devolucoes } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { FLUXO_E34, type StatusDevolucao } from '@/modules/devolucoes/dominio';
import { travandoComEsperaCurta } from '@/modules/devolucoes/espera-da-linha';
import { registrarEvento } from '@/modules/historico/eventos';

/** Os estados em que a edição do pacote do fluxo novo conta (contrato §2). */
const EDITAVEIS: StatusDevolucao[] = ['EM_CONFERENCIA', 'AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR'];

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
  // Um UPDATE só, que trava a linha: quem chama já a travou (o registro da foto, a edição), e a espera curta protege quem
  // chamar sem a trava (contrato R4). Fora do fluxo 2 ou dos três estados, não muda nada.
  const [nova] = await travandoComEsperaCurta(tx, () =>
    tx
      .update(devolucoes)
      .set({
        dadosVersao: sql`${devolucoes.dadosVersao} + 1`,
        atualizadaEm: agora,
        editadaAposDecisaoEm: sql`case when ${devolucoes.status} = 'AGUARDANDO_GUARDAR' then ${agora.toISOString()}::timestamptz else ${devolucoes.editadaAposDecisaoEm} end`,
      })
      .where(and(eq(devolucoes.id, devolucaoId), eq(devolucoes.fluxoVersao, FLUXO_E34), inArray(devolucoes.status, EDITAVEIS)))
      .returning({ dadosVersao: devolucoes.dadosVersao, status: devolucoes.status }),
  );
  if (!nova) return null;
  const aposDecisao = nova.status === 'AGUARDANDO_GUARDAR';
  if (nova.status !== 'EM_CONFERENCIA') {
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
