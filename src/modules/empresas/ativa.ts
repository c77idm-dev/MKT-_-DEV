import { ehUuid } from '@/lib/uuid';
import type { Empresa } from './tipos';

/** Nome do cookie da empresa ativa (por navegador). Nunca é autoridade para escrever: ver contrato §3.1. */
export const COOKIE_EMPRESA_ATIVA = 'empresa_ativa';

/**
 * Resolve a empresa ativa, sempre validada contra as permitidas: (1) a pedida na página (`?empresa=`); (2) o cookie;
 * (3) a primeira permitida (a lista já vem ordenada: ativas, depois a de classificar, por nome). Função pura.
 */
export function resolverEmpresaAtiva(p: { permitidas: Empresa[]; pedida?: string | null; cookie?: string | null }): Empresa | null {
  const achar = (id?: string | null) => (id && ehUuid(id) ? p.permitidas.find((e) => e.id === id) : undefined);
  return achar(p.pedida) ?? achar(p.cookie) ?? p.permitidas.find((e) => e.ativa) ?? p.permitidas[0] ?? null;
}

/**
 * `voltar` da troca de empresa (revisão de segurança B1): só caminho relativo da própria origem. Recusa `//x`, `\`, controles
 * e qualquer coisa que, resolvida contra a origem, saia dela.
 */
export function caminhoDeVoltaSeguro(voltar: string | null | undefined): string {
  if (!voltar || !voltar.startsWith('/') || voltar.startsWith('//')) return '/';
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f]/.test(voltar)) return '/';
  try {
    const base = 'http://origem.invalida';
    const u = new URL(voltar, base);
    if (u.origin !== base) return '/';
    return u.pathname + u.search + u.hash;
  } catch {
    return '/';
  }
}
