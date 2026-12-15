import { fetchParaUrlDoBitbrain } from '@/conectores/marketplace/bitbrain/falso';
import { lerEnv, type Env } from '@/lib/env';

export type ConfigSuporte = { ligado: false } | { ligado: true; url: string; token: string; fetchFn: typeof fetch };

/**
 * (extra, E39) A chave SUPORTE_BITBRAIN: com "0" (padrão) tudo fica como antes (aba desligada, sem botão). Com "1", usa
 * o BITBRAIN_URL e o BITBRAIN_TOKEN (o lerEnv já exige os dois). O token nunca sai do servidor.
 */
export function configSuporte(env: Env = lerEnv()): ConfigSuporte {
  if (env.SUPORTE_BITBRAIN !== '1' || !env.BITBRAIN_URL || !env.BITBRAIN_TOKEN) return { ligado: false };
  const url = env.BITBRAIN_URL.trim().replace(/\/+$/, '');
  return { ligado: true, url, token: env.BITBRAIN_TOKEN.trim(), fetchFn: fetchParaUrlDoBitbrain(env.BITBRAIN_URL.trim(), env.PERMITIR_FALSOS === '1') };
}
