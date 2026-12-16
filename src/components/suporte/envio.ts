import { LIMITE_FOTOS_JUNTAS_BYTES, MAXIMO_ANEXOS, MENSAGEM_FOTOS_GRANDES } from '@/modules/suporte/contrato';

/** (extra, E39) O que as telas do suporte têm em comum no envio. */

export const MENSAGEM_SEM_RESPOSTA = 'O suporte não respondeu. Tente de novo em instantes.';
export const AVISO_RESOLVIDO = 'Pedido resolvido. Se precisar, abra um novo.';
/** Prazo do envio: rede móvel lenta com 4 fotos ainda cabe; rede parada vira aviso, não "Enviando…" para sempre. */
export const PRAZO_ENVIO_MS = 60_000;

/** As fotos já comprimidas cabem no limite do envio (confere antes de mandar: acima disso o nginx recusa em HTML). */
export function fotosCabem(fotos: Blob[]): boolean {
  return fotos.reduce((s, f) => s + f.size, 0) <= LIMITE_FOTOS_JUNTAS_BYTES;
}

/** O `{ erro }` da rota; sem ele (ou sem rede), o aviso genérico. */
export async function erroDaResposta(r: Response | null): Promise<string> {
  if (!r) return MENSAGEM_SEM_RESPOSTA;
  try {
    const corpo: unknown = await r.json();
    if (corpo && typeof corpo === 'object' && 'erro' in corpo && typeof corpo.erro === 'string' && corpo.erro) return corpo.erro;
  } catch {
    // corpo que não é JSON: cai no aviso genérico
  }
  // 413 sem JSON: o nginx recusou o corpo antes do sistema.
  if (r.status === 413) return MENSAGEM_FOTOS_GRANDES;
  return MENSAGEM_SEM_RESPOSTA;
}

/** As fotos já comprimidas viram o campo `fotos` do formulário (JPEG). */
export function anexarFotos(form: FormData, fotos: Blob[]): void {
  fotos.slice(0, MAXIMO_ANEXOS).forEach((f, i) => form.append('fotos', f, `foto-${i + 1}.jpg`));
}

/** `fetch` com prazo que devolve `null` quando a rede falha ou demora, para a tela mostrar o aviso sem perder o texto. */
export async function enviar(url: string, init: RequestInit): Promise<Response | null> {
  try {
    return await fetch(url, { ...init, signal: init.signal ?? AbortSignal.timeout(PRAZO_ENVIO_MS) });
  } catch {
    return null;
  }
}
