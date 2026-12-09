import { createHmac, timingSafeEqual } from 'node:crypto';

// (extra) Conferência do passe que o Bitbrain assina (JWT HS256). Função pura: sem banco, sem `server-only`,
// para servir também aos testes de unidade e ao e2e, que assinam passes de teste.

export const VALIDADE_MAXIMA_PASSE_S = 60;
export const FOLGA_RELOGIO_PASSE_S = 30;
const TAMANHO_MAXIMO_PASSE = 4000;

export type DadosPasse = { sub: string; email: string; nome: string; iat: number; exp: number; jti: string };
export type MotivoPasse = 'formato' | 'algoritmo' | 'assinatura' | 'emissor' | 'audiencia' | 'campo' | 'vencido' | 'futuro' | 'validade';
export type ResultadoPasse = { ok: true; dados: DadosPasse } | { ok: false; motivo: MotivoPasse };

const BASE64URL = /^[A-Za-z0-9_-]+$/;
const BASE64URL_OU_VAZIO = /^[A-Za-z0-9_-]*$/;

function falha(motivo: MotivoPasse): ResultadoPasse {
  return { ok: false, motivo };
}

/** Objeto JSON de uma parte base64url; null se não for um objeto. */
function lerObjeto(parte: string): Record<string, unknown> | null {
  try {
    const valor: unknown = JSON.parse(Buffer.from(parte, 'base64url').toString('utf8'));
    return valor !== null && typeof valor === 'object' && !Array.isArray(valor) ? (valor as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function assinaturaConfere(corpo: string, assinatura: string, segredo: string): boolean {
  const esperada = Buffer.from(createHmac('sha256', Buffer.from(segredo, 'utf8')).update(corpo).digest('base64url'));
  const recebida = Buffer.from(assinatura);
  return recebida.length === esperada.length && timingSafeEqual(recebida, esperada);
}

const textoNaoVazio = (v: unknown): v is string => typeof v === 'string' && v !== '';

/** Confere formato, algoritmo, assinatura, emissor, audiência, campos e prazo, nesta ordem. Nunca lança. */
export function conferirPasse(passe: string, segredo: string, agora: Date): ResultadoPasse {
  if (typeof passe !== 'string' || passe.length > TAMANHO_MAXIMO_PASSE) return falha('formato');
  const partes = passe.split('.');
  if (partes.length !== 3) return falha('formato');
  const [cabecalhoB64, conteudoB64, assinatura] = partes;
  if (!BASE64URL.test(cabecalhoB64) || !BASE64URL.test(conteudoB64) || !BASE64URL_OU_VAZIO.test(assinatura)) return falha('formato');

  const cabecalho = lerObjeto(cabecalhoB64);
  if (!cabecalho || cabecalho.alg !== 'HS256') return falha('algoritmo');

  // Nada do conteúdo é usado antes desta conferência.
  if (!assinaturaConfere(`${cabecalhoB64}.${conteudoB64}`, assinatura, segredo)) return falha('assinatura');

  const c = lerObjeto(conteudoB64);
  if (!c) return falha('campo');
  if (c.iss !== 'bitbrain') return falha('emissor');
  if (c.aud !== 'devolucoes') return falha('audiencia');
  const { sub, email, nome, iat, exp, jti } = c;
  if (!textoNaoVazio(sub) || !textoNaoVazio(email) || !textoNaoVazio(jti) || typeof nome !== 'string') return falha('campo');
  if (typeof iat !== 'number' || !Number.isInteger(iat) || typeof exp !== 'number' || !Number.isInteger(exp)) return falha('campo');

  if (exp <= iat || exp - iat > VALIDADE_MAXIMA_PASSE_S) return falha('validade');
  const agoraS = agora.getTime() / 1000;
  if (iat > agoraS + FOLGA_RELOGIO_PASSE_S) return falha('futuro');
  if (exp <= agoraS) return falha('vencido');

  const emailNormalizado = email.trim().toLowerCase();
  return { ok: true, dados: { sub, email: emailNormalizado, nome: nome.trim() || emailNormalizado, iat, exp, jti } };
}

/** Caminho do próprio site: começa com '/', sem '//', sem '\\', sem caractere de controle, até 500 caracteres. Fora disso, null. */
export function destinoInterno(destino: string | null | undefined): string | null {
  if (typeof destino !== 'string') return null;
  if (!destino.startsWith('/') || destino.startsWith('//') || destino.includes('\\')) return null;
  if (destino.length > 500 || /[\u0000-\u001f\u007f]/.test(destino)) return null;
  return destino;
}
