import { LIMITE_CONSULTAS_POR_MINUTO } from './dominio';

/**
 * (extra, E34, Frente C) R7: limite das consultas do polling por pessoa (janela de 1 minuto, na memória do processo; o
 * app roda numa instância só). Estourou: a rota responde 429 com Retry-After.
 */
const JANELA_MS = 60_000;
const consultas = new Map<string, number[]>();

export function consultaPermitida(usuarioId: string, agora: number = Date.now(), limite = LIMITE_CONSULTAS_POR_MINUTO): { ok: true } | { ok: false; esperarSegundos: number } {
  const recentes = (consultas.get(usuarioId) ?? []).filter((t) => agora - t < JANELA_MS);
  if (recentes.length >= limite) {
    consultas.set(usuarioId, recentes);
    return { ok: false, esperarSegundos: Math.max(1, Math.ceil((JANELA_MS - (agora - recentes[0])) / 1000)) };
  }
  recentes.push(agora);
  consultas.set(usuarioId, recentes);
  // Não deixa o mapa crescer sem fim: de vez em quando tira quem não consulta há mais de um minuto.
  if (consultas.size > 1000) {
    for (const [id, ts] of consultas) if (ts.every((t) => agora - t >= JANELA_MS)) consultas.delete(id);
  }
  return { ok: true };
}

/** Só para testes. */
export function zerarLimiteDeConsultas(): void {
  consultas.clear();
}
