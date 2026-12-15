import { MAXIMO_ANEXOS } from '@/modules/suporte/contrato';

/** (extra, E39) O que as telas do suporte têm em comum no envio. */

export const MENSAGEM_SEM_RESPOSTA = 'O suporte não respondeu. Tente de novo em instantes.';
export const AVISO_RESOLVIDO = 'Pedido resolvido. Se precisar, abra um novo.';

/** O `{ erro }` da rota; sem ele (ou sem rede), o aviso genérico. */
export async function erroDaResposta(r: Response | null): Promise<string> {
  if (!r) return MENSAGEM_SEM_RESPOSTA;
  try {
    const corpo: unknown = await r.json();
    if (corpo && typeof corpo === 'object' && 'erro' in corpo && typeof corpo.erro === 'string' && corpo.erro) return corpo.erro;
  } catch {
    // corpo que não é JSON: cai no aviso genérico
  }
  return MENSAGEM_SEM_RESPOSTA;
}

/** As fotos já comprimidas viram o campo `fotos` do formulário (JPEG). */
export function anexarFotos(form: FormData, fotos: Blob[]): void {
  fotos.slice(0, MAXIMO_ANEXOS).forEach((f, i) => form.append('fotos', f, `foto-${i + 1}.jpg`));
}

/** `fetch` que devolve `null` quando a rede falha, para a tela mostrar o aviso sem perder o texto. */
export async function enviar(url: string, init: RequestInit): Promise<Response | null> {
  try {
    return await fetch(url, init);
  } catch {
    return null;
  }
}
