import { and, desc, eq, gte } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { eventosHistorico, usuarios } from '@/db/schema';
import { formatarDataHora } from '@/lib/formatar';

const UM_DIA_MS = 24 * 60 * 60 * 1000;
const MAXIMO_NO_DETALHE = 5;

/**
 * (extra, fase 2) Os usos da entrada de emergência nas últimas 24 horas, do mais recente para o mais antigo. O evento é de
 * usuário (sistema, sem empresa): não há devolução nem escopo por empresa aqui. Só nome e data: sem IP nem e-mail.
 */
export async function entradasDeEmergencia(db: DbOuTx, agora: Date): Promise<{ nome: string; em: Date }[]> {
  const linhas = await db
    .select({ nome: usuarios.nome, em: eventosHistorico.em })
    .from(eventosHistorico)
    .leftJoin(usuarios, eq(usuarios.id, eventosHistorico.usuarioId))
    .where(and(eq(eventosHistorico.acao, 'usuario_entrou_emergencia'), gte(eventosHistorico.em, new Date(agora.getTime() - UM_DIA_MS))))
    .orderBy(desc(eventosHistorico.em), desc(eventosHistorico.id));
  return linhas.map((l) => ({ nome: l.nome ?? 'Usuário removido', em: l.em }));
}

/** "Gina, 20/11/2026 09:00; Gil, 20/11/2026 08:00; e mais 2" (no máximo 5 usos; o resto vira "e mais N"). */
export function detalheDasEntradas(usos: { nome: string; em: Date }[]): string {
  const mostrados = usos.slice(0, MAXIMO_NO_DETALHE).map((u) => `${u.nome}, ${formatarDataHora(u.em)}`);
  const resto = usos.length - MAXIMO_NO_DETALHE;
  return [...mostrados, ...(resto > 0 ? [`e mais ${resto}`] : [])].join('; ');
}
