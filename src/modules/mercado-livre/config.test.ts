import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { URL_BITBRAIN_FALSO } from '@/lib/env';
import { chaveCriptografia, configML, ErroConfiguracaoML, faltasConexaoDireta, faltasConfigML, podeConectarDireto, usaMLFalso } from './config';

describe('configML', () => {
  it('lê as variáveis do ML; ML_USAR_PKCE vale como texto ou booleano', () => {
    expect(
      configML({
        ML_CONECTOR: 'api',
        ML_CLIENT_ID: ' 999 ',
        ML_CLIENT_SECRET: 's',
        ML_REDIRECT_URI: 'https://x/api/ml/retorno',
        ML_USAR_PKCE: 'true',
        CHAVE_CRIPTOGRAFIA: 'abc',
      }),
    ).toEqual({ modo: 'api', clientId: '999', clientSecret: 's', redirectUri: 'https://x/api/ml/retorno', usarPkce: true, notificacoesSegredo: '', chaveBase64: 'abc', bitbrainUrl: '', bitbrainToken: '', permitirFalsos: false });
    expect(configML({ ML_USAR_PKCE: true }).usarPkce).toBe(true);
    expect(configML({ ML_USAR_PKCE: 'false' }).usarPkce).toBe(false);
  });

  it('o modo é "falso" só quando ML_CONECTOR=falso', () => {
    expect(configML({}).modo).toBe('api');
    expect(configML({ ML_CONECTOR: 'falso' }).modo).toBe('falso');
  });
});

describe('faltasConfigML', () => {
  it('no modo api lista o que falta; no falso não exige nada', () => {
    expect(faltasConfigML(configML({ ML_CONECTOR: 'api' }))).toEqual(['ML_CLIENT_ID', 'ML_CLIENT_SECRET', 'ML_REDIRECT_URI', 'CHAVE_CRIPTOGRAFIA']);
    expect(faltasConfigML(configML({ ML_CONECTOR: 'falso' }))).toEqual([]);
  });
});

describe('chaveCriptografia', () => {
  it('usa a chave do .env', () => {
    const chave = randomBytes(32);
    expect(chaveCriptografia(configML({ CHAVE_CRIPTOGRAFIA: chave.toString('base64') })).equals(chave)).toBe(true);
  });

  it('no modo falso sem chave usa a de desenvolvimento (o lerEnv recusa o falso em produção)', () => {
    expect(chaveCriptografia(configML({ ML_CONECTOR: 'falso' }))).toHaveLength(32);
  });

  it('no modo api sem chave, ou com chave de tamanho errado, é ErroConfiguracaoML', () => {
    expect(() => chaveCriptografia(configML({ ML_CONECTOR: 'api' }))).toThrow(ErroConfiguracaoML);
    expect(() => chaveCriptografia(configML({ CHAVE_CRIPTOGRAFIA: randomBytes(8).toString('base64') }))).toThrow(ErroConfiguracaoML);
  });
});

describe('configML no modo bitbrain', () => {
  it('lê a URL (sem a barra do fim), o token e a liberação dos falsos', () => {
    const c = configML({ ML_CONECTOR: 'bitbrain', BITBRAIN_URL: ' https://bb.exemplo.com.br/ ', BITBRAIN_TOKEN: ' t ', PERMITIR_FALSOS: '1' });
    expect(c).toMatchObject({ modo: 'bitbrain', bitbrainUrl: 'https://bb.exemplo.com.br', bitbrainToken: 't', permitirFalsos: true });
  });

  it('faltas: no modo bitbrain só a URL e o token (o app do ML não é preciso)', () => {
    expect(faltasConfigML(configML({ ML_CONECTOR: 'bitbrain' }))).toEqual(['BITBRAIN_URL', 'BITBRAIN_TOKEN']);
    expect(faltasConfigML(configML({ ML_CONECTOR: 'bitbrain', BITBRAIN_URL: 'https://x', BITBRAIN_TOKEN: 't' }))).toEqual([]);
  });
});

describe('conexão direta com o ML (extra)', () => {
  const CHAVE_VALIDA = Buffer.alloc(32, 1).toString('base64');

  it('podeConectarDireto: só no modo bitbrain com as quatro variáveis', () => {
    const base = { ML_CONECTOR: 'bitbrain', BITBRAIN_URL: 'https://b.exemplo', BITBRAIN_TOKEN: 't' };
    const completo = { ...base, ML_CLIENT_ID: '1', ML_CLIENT_SECRET: 's', ML_REDIRECT_URI: 'https://x/api/ml/retorno', CHAVE_CRIPTOGRAFIA: CHAVE_VALIDA };
    expect(podeConectarDireto(configML(base))).toBe(false);
    expect(faltasConexaoDireta(configML(base))).toEqual(['ML_CLIENT_ID', 'ML_CLIENT_SECRET', 'ML_REDIRECT_URI', 'CHAVE_CRIPTOGRAFIA']);
    expect(podeConectarDireto(configML(completo))).toBe(true);
    expect(podeConectarDireto(configML({ ...completo, ML_CONECTOR: 'api' }))).toBe(false);
  });

  it('usaMLFalso: modo falso, ou Bitbrain falso com PERMITIR_FALSOS=1', () => {
    expect(usaMLFalso(configML({ ML_CONECTOR: 'falso' }))).toBe(true);
    expect(usaMLFalso(configML({ ML_CONECTOR: 'bitbrain', BITBRAIN_URL: URL_BITBRAIN_FALSO, PERMITIR_FALSOS: '1' }))).toBe(true);
    expect(usaMLFalso(configML({ ML_CONECTOR: 'bitbrain', BITBRAIN_URL: URL_BITBRAIN_FALSO }))).toBe(false);
    expect(usaMLFalso(configML({ ML_CONECTOR: 'bitbrain', BITBRAIN_URL: 'https://b.exemplo', PERMITIR_FALSOS: '1' }))).toBe(false);
    // O modo api não muda: Bitbrain falso e PERMITIR_FALSOS=1 não o tornam falso.
    expect(usaMLFalso(configML({ ML_CONECTOR: 'api', BITBRAIN_URL: URL_BITBRAIN_FALSO, PERMITIR_FALSOS: '1' }))).toBe(false);
  });
});
