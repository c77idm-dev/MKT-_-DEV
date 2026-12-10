import { createHmac, randomUUID } from 'node:crypto';
import { SEGREDO_PASSE_E2E } from './dados';

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');

/** (extra) Assina um passe do Bitbrain (JWT HS256) com o segredo dos testes, como o Bitbrain faria. */
export function assinarPasse(o: { sub: string; email: string; nome?: string }): string {
  const iat = Math.floor(Date.now() / 1000);
  const corpo = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({
    iss: 'bitbrain',
    aud: 'devolucoes',
    sub: o.sub,
    email: o.email,
    nome: o.nome ?? 'Pessoa do Bitbrain',
    iat,
    exp: iat + 60,
    jti: randomUUID(),
  })}`;
  return `${corpo}.${createHmac('sha256', SEGREDO_PASSE_E2E).update(corpo).digest('base64url')}`;
}
