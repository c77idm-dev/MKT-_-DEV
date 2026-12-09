import { lerEnv } from '@/lib/env';

export type ConfigEntradaBitbrain = { segredo: string; entradaUrl: string; consultaUrl: string; consultaToken: string };

function texto(valor: unknown): string {
  return typeof valor === 'string' ? valor.trim() : '';
}

/** (extra) Único lugar que lê as variáveis da entrada pelo Bitbrain. */
export function configEntradaBitbrain(env: Record<string, unknown> = lerEnv()): ConfigEntradaBitbrain {
  return {
    segredo: texto(env.BITBRAIN_PASSE_SEGREDO),
    entradaUrl: texto(env.BITBRAIN_ENTRADA_URL),
    consultaUrl: texto(env.BITBRAIN_URL).replace(/\/+$/, ''),
    consultaToken: texto(env.BITBRAIN_TOKEN),
  };
}

/** Sem segredo, a entrada pelo Bitbrain fica desligada. */
export function entradaBitbrainLigada(c: ConfigEntradaBitbrain): boolean {
  return c.segredo !== '';
}

/** Checagem local equivalente à do destino interno (a Tarefa 2 troca pelo import): só caminho do próprio sistema. */
function caminhoInterno(destino: string): boolean {
  return destino.startsWith('/') && !destino.startsWith('//') && !destino.includes('\\') && destino.length <= 500;
}

/** Endereço para onde mandar quem quer entrar; null sem entradaUrl. Acrescenta ?destino= só para caminho interno. */
export function urlDeEntradaNoBitbrain(c: ConfigEntradaBitbrain, destino?: string | null): string | null {
  if (!c.entradaUrl) return null;
  if (!destino || !caminhoInterno(destino)) return c.entradaUrl;
  return `${c.entradaUrl}?destino=${encodeURIComponent(destino)}`;
}
