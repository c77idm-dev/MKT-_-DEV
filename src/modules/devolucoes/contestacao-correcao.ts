import { and, eq, isNull } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { contestacoesCanal } from '@/db/schema';
import type { StatusContestacao } from '@/modules/mercado-livre/dominio';
import { AVISOS_CORRECAO } from './avisos-correcao';

// --- Contestação do ML (spec §6.6): a que ainda espera o Gestor é descartada; a enviada (ou pedida) fica. ---
// (revisão da E29) Reabrir, desfazer, trocar o estoque e cancelar (encerrarPendente) usam as mesmas funções.

export type Contestacao = { id: string; status: StatusContestacao; revisadoPor: string | null };

export async function contestacaoDa(tx: DbOuTx, devolucaoId: string, opcoes: { travar?: boolean } = {}): Promise<Contestacao | null> {
  const consulta = tx
    .select({ id: contestacoesCanal.id, status: contestacoesCanal.status, revisadoPor: contestacoesCanal.revisadoPor })
    .from(contestacoesCanal)
    .where(eq(contestacoesCanal.devolucaoId, devolucaoId));
  const [c] = opcoes.travar ? await consulta.for('update') : await consulta;
  return c ?? null;
}

export function avisoDaContestacao(c: Contestacao): string {
  if (c.status === 'ENVIADA') return AVISOS_CORRECAO.contestacao_enviada;
  if (c.status === 'FALHOU') return AVISOS_CORRECAO.contestacao_falhou;
  return AVISOS_CORRECAO.contestacao_pedida;
}

/**
 * Descarta a contestação que ainda espera o Gestor (AGUARDANDO_GESTOR sem envio pedido). O DELETE é condicional: se o
 * Gestor pediu o envio no mesmo instante, ela fica e volta o aviso.
 * `encerrando` (cancelar ou extraviar a devolução): também saem a que FALHOU no envio e a que tinha o envio pedido,
 * porque ninguém mais as enviaria (`enviarContestacao` recusa a devolução cancelada; o job fica só como rede de
 * segurança). Só a ENVIADA, que já está no ML, continua.
 */
export async function descartarContestacao(
  tx: DbOuTx,
  devolucaoId: string,
  opcoes: { encerrando?: boolean } = {},
): Promise<{ descartada: string | null; aviso: string | null }> {
  const c = await contestacaoDa(tx, devolucaoId);
  if (!c) return { descartada: null, aviso: null };
  const encerrando = opcoes.encerrando === true;
  const descartavel = c.status === 'AGUARDANDO_GESTOR' ? encerrando || c.revisadoPor === null : encerrando && c.status === 'FALHOU';
  if (!descartavel) return { descartada: null, aviso: avisoDaContestacao(c) };
  const [apagada] = await tx
    .delete(contestacoesCanal)
    .where(
      and(
        eq(contestacoesCanal.id, c.id),
        // O estado lido acima: se o Gestor pediu o envio (ou o job mudou o estado) no meio, o DELETE não acha e volta o aviso.
        eq(contestacoesCanal.status, c.status),
        c.revisadoPor === null ? isNull(contestacoesCanal.revisadoPor) : eq(contestacoesCanal.revisadoPor, c.revisadoPor),
      ),
    )
    .returning({ id: contestacoesCanal.id });
  if (apagada) {
    const envioPedido = c.status === 'AGUARDANDO_GESTOR' && c.revisadoPor !== null;
    return { descartada: apagada.id, aviso: envioPedido ? AVISOS_CORRECAO.contestacao_pedida_cancelada : null };
  }
  const atual = await contestacaoDa(tx, devolucaoId);
  return { descartada: null, aviso: atual ? avisoDaContestacao(atual) : null };
}
