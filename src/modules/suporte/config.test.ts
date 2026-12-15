import { describe, expect, it } from 'vitest';
import { fetchBitbrainFalso } from '@/conectores/marketplace/bitbrain/falso';
import { lerEnv, TOKEN_BITBRAIN_FALSO, URL_BITBRAIN_FALSO } from '@/lib/env';
import { configSuporte } from './config';

const BASE = { DATABASE_URL: 'postgres://u:s@h:5432/b' };

describe('configSuporte (extra, E39)', () => {
  it('sem a chave, o suporte fica desligado', () => {
    expect(configSuporte(lerEnv(BASE))).toEqual({ ligado: false });
  });

  it('com a chave 1, URL e token, fica ligado e usa o fetch de verdade', () => {
    const c = configSuporte(lerEnv({ ...BASE, SUPORTE_BITBRAIN: '1', BITBRAIN_URL: 'https://bb.exemplo.com.br/', BITBRAIN_TOKEN: 't'.repeat(64) }));
    expect(c).toMatchObject({ ligado: true, url: 'https://bb.exemplo.com.br', token: 't'.repeat(64) });
    expect(c.ligado && c.fetchFn).toBe(fetch);
  });

  it('com o Bitbrain falso e PERMITIR_FALSOS=1, usa o falso', () => {
    const c = configSuporte(lerEnv({ ...BASE, SUPORTE_BITBRAIN: '1', PERMITIR_FALSOS: '1', BITBRAIN_URL: URL_BITBRAIN_FALSO, BITBRAIN_TOKEN: TOKEN_BITBRAIN_FALSO }));
    expect(c.ligado && c.fetchFn).toBe(fetchBitbrainFalso);
  });
});
