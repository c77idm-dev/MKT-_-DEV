import { lerEnv } from '@/lib/env';
import { destinoInterno } from './passe-bitbrain';

export type ConfigEntradaBitbrain = { segredo: string; entradaUrl: string; consultaUrl: string; consultaToken: string; chaveSoBitbrain: boolean };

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
    chaveSoBitbrain: texto(env.LOGIN_SO_PELO_BITBRAIN) === '1',
  };
}

/** Sem segredo, a entrada pelo Bitbrain fica desligada. */
export function entradaBitbrainLigada(c: ConfigEntradaBitbrain): boolean {
  return c.segredo !== '';
}

/** Endereço para onde mandar quem quer entrar; null sem entradaUrl. Acrescenta ?destino= só para caminho interno. */
export function urlDeEntradaNoBitbrain(c: ConfigEntradaBitbrain, destino?: string | null): string | null {
  if (!c.entradaUrl) return null;
  const interno = destinoInterno(destino);
  if (!interno) return c.entradaUrl;
  try {
    const url = new URL(c.entradaUrl);
    url.searchParams.set('destino', interno);
    return url.toString();
  } catch {
    return c.entradaUrl;
  }
}

/** (extra) Origem do Bitbrain (sem caminho) para o link do menu; null com a entrada desligada ou sem entradaUrl válida. */
export function origemDoBitbrain(c: ConfigEntradaBitbrain): string | null {
  if (!entradaBitbrainLigada(c) || !c.entradaUrl) return null;
  try {
    return new URL(c.entradaUrl).origin;
  } catch {
    return null;
  }
}

/**
 * (extra) Endereço do /logout do Bitbrain (encerra a sessão de lá e volta ao login dele): origem + /logout. Vem só da configuração do
 * servidor; null com a entrada desligada ou sem entradaUrl válida.
 */
export function urlDeSaidaDoBitbrain(c: ConfigEntradaBitbrain): string | null {
  const origem = origemDoBitbrain(c);
  return origem ? `${origem}/logout` : null;
}

/**
 * (extra, fase 2) "A única entrada é pelo Bitbrain": só vale com a chave LOGIN_SO_PELO_BITBRAIN=1 E a entrada ligada E um
 * entradaUrl válido. Chave ligada com a configuração pela metade é falso: ninguém fica trancado do lado de fora.
 */
export function soPeloBitbrain(c: ConfigEntradaBitbrain): boolean {
  return c.chaveSoBitbrain && origemDoBitbrain(c) !== null;
}

/** (extra, fase 2) Para onde vai quem chega sem sessão: o /login daqui, ou (só pelo Bitbrain) a entrada no Bitbrain. Um ponto só decide. */
export function destinoSemSessao(c: ConfigEntradaBitbrain): string {
  return soPeloBitbrain(c) ? (urlDeEntradaNoBitbrain(c) ?? '/login') : '/login';
}
