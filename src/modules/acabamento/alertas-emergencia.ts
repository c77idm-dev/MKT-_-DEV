import { and, eq, gte, sql } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { eventosHistorico } from '@/db/schema';

const UM_DIA_MS = 24 * 60 * 60 * 1000;

/**
 * (extra, fase 2) Quantas vezes a entrada de emergência foi usada nas últimas 24 horas. O evento é de usuário (sistema, sem
 * empresa): não há devolução nem escopo por empresa aqui.
 */
export async function contarEntradasDeEmergencia(db: DbOuTx, agora: Date): Promise<number> {
  const [linha] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(eventosHistorico)
    .where(and(eq(eventosHistorico.acao, 'usuario_entrou_emergencia'), gte(eventosHistorico.em, new Date(agora.getTime() - UM_DIA_MS))));
  return linha?.n ?? 0;
}
