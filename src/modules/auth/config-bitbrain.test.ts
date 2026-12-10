import { describe, expect, it } from 'vitest';
import { configEntradaBitbrain, entradaBitbrainLigada, origemDoBitbrain, urlDeEntradaNoBitbrain, urlDeSaidaDoBitbrain, soPeloBitbrain, destinoSemSessao } from './config-bitbrain';

const ENTRADA = 'https://app.bitbrain.com.br/devolucoes/entrar';

describe('configEntradaBitbrain (extra)', () => {
  it('sem segredo, a entrada está desligada', () => {
    expect(entradaBitbrainLigada(configEntradaBitbrain({}))).toBe(false);
    expect(entradaBitbrainLigada(configEntradaBitbrain({ BITBRAIN_PASSE_SEGREDO: '   ' }))).toBe(false);
  });

  it('com segredo, liga; consultaUrl perde a barra do fim e consultaToken vem do BITBRAIN_TOKEN', () => {
    const c = configEntradaBitbrain({
      BITBRAIN_PASSE_SEGREDO: 's'.repeat(32),
      BITBRAIN_ENTRADA_URL: ENTRADA,
      BITBRAIN_URL: 'https://app.bitbrain.com.br//',
      BITBRAIN_TOKEN: 'tok',
    });
    expect(entradaBitbrainLigada(c)).toBe(true);
    expect(c).toEqual({ segredo: 's'.repeat(32), entradaUrl: ENTRADA, consultaUrl: 'https://app.bitbrain.com.br', consultaToken: 'tok', chaveSoBitbrain: false });
  });

  it('urlDeEntradaNoBitbrain: sem destino, com destino interno, com destino perigoso e sem entradaUrl', () => {
    const c = configEntradaBitbrain({ BITBRAIN_PASSE_SEGREDO: 's'.repeat(32), BITBRAIN_ENTRADA_URL: ENTRADA });
    expect(urlDeEntradaNoBitbrain(c)).toBe(ENTRADA);
    expect(urlDeEntradaNoBitbrain(c, '/fluxo/analise')).toBe(`${ENTRADA}?destino=%2Ffluxo%2Fanalise`);
    expect(urlDeEntradaNoBitbrain(c, '//evil.com')).toBe(ENTRADA);
    expect(urlDeEntradaNoBitbrain(c, '/\\evil.com')).toBe(ENTRADA);
    expect(urlDeEntradaNoBitbrain(c, 'https://evil.com')).toBe(ENTRADA);
    expect(urlDeEntradaNoBitbrain(c, `/${'a'.repeat(500)}`)).toBe(ENTRADA);
    expect(urlDeEntradaNoBitbrain(configEntradaBitbrain({ BITBRAIN_PASSE_SEGREDO: 's'.repeat(32) }), '/fluxo')).toBeNull();
  });

  it('urlDeEntradaNoBitbrain: entradaUrl que já tem query mantém a query e acrescenta o destino', () => {
    const c = configEntradaBitbrain({ BITBRAIN_PASSE_SEGREDO: 's'.repeat(32), BITBRAIN_ENTRADA_URL: `${ENTRADA}?origem=dev` });
    const url = new URL(urlDeEntradaNoBitbrain(c, '/fluxo/analise?x=1') ?? '');
    expect(url.searchParams.get('origem')).toBe('dev');
    expect(url.searchParams.get('destino')).toBe('/fluxo/analise?x=1');
    expect(url.search.split('?').length).toBe(2);
  });

  it('origemDoBitbrain: só a origem do entradaUrl, e só com a entrada ligada', () => {
    const segredo = 's'.repeat(32);
    expect(origemDoBitbrain(configEntradaBitbrain({ BITBRAIN_PASSE_SEGREDO: segredo, BITBRAIN_ENTRADA_URL: `${ENTRADA}?a=1` }))).toBe('https://app.bitbrain.com.br');
    expect(origemDoBitbrain(configEntradaBitbrain({ BITBRAIN_ENTRADA_URL: ENTRADA }))).toBeNull();
    expect(origemDoBitbrain(configEntradaBitbrain({ BITBRAIN_PASSE_SEGREDO: segredo }))).toBeNull();
    expect(origemDoBitbrain(configEntradaBitbrain({ BITBRAIN_PASSE_SEGREDO: segredo, BITBRAIN_ENTRADA_URL: 'nao é url' }))).toBeNull();
  });

  it('urlDeSaidaDoBitbrain: origem do Bitbrain + /logout; null sem segredo, sem URL ou com URL inválida', () => {
    const segredo = 's'.repeat(32);
    expect(urlDeSaidaDoBitbrain(configEntradaBitbrain({ BITBRAIN_PASSE_SEGREDO: segredo, BITBRAIN_ENTRADA_URL: `${ENTRADA}?a=1` }))).toBe('https://app.bitbrain.com.br/logout');
    expect(urlDeSaidaDoBitbrain(configEntradaBitbrain({ BITBRAIN_ENTRADA_URL: ENTRADA }))).toBeNull();
    expect(urlDeSaidaDoBitbrain(configEntradaBitbrain({ BITBRAIN_PASSE_SEGREDO: segredo }))).toBeNull();
    expect(urlDeSaidaDoBitbrain(configEntradaBitbrain({ BITBRAIN_PASSE_SEGREDO: segredo, BITBRAIN_ENTRADA_URL: 'nao é url' }))).toBeNull();
  });

  it('soPeloBitbrain: só com a chave em 1, a entrada ligada e uma entradaUrl válida (configuração pela metade nunca tranca ninguém)', () => {
    const segredo = 's'.repeat(32);
    const base = { BITBRAIN_PASSE_SEGREDO: segredo, BITBRAIN_ENTRADA_URL: ENTRADA };
    expect(soPeloBitbrain(configEntradaBitbrain({ ...base, LOGIN_SO_PELO_BITBRAIN: '1' }))).toBe(true);
    expect(soPeloBitbrain(configEntradaBitbrain(base))).toBe(false);
    expect(soPeloBitbrain(configEntradaBitbrain({ ...base, LOGIN_SO_PELO_BITBRAIN: '0' }))).toBe(false);
    expect(soPeloBitbrain(configEntradaBitbrain({ ...base, LOGIN_SO_PELO_BITBRAIN: '' }))).toBe(false);
    expect(soPeloBitbrain(configEntradaBitbrain({ ...base, LOGIN_SO_PELO_BITBRAIN: 'true' }))).toBe(false);
    expect(soPeloBitbrain(configEntradaBitbrain({ BITBRAIN_ENTRADA_URL: ENTRADA, LOGIN_SO_PELO_BITBRAIN: '1' }))).toBe(false);
    expect(soPeloBitbrain(configEntradaBitbrain({ BITBRAIN_PASSE_SEGREDO: segredo, LOGIN_SO_PELO_BITBRAIN: '1' }))).toBe(false);
    expect(soPeloBitbrain(configEntradaBitbrain({ ...base, BITBRAIN_ENTRADA_URL: 'nao é url', LOGIN_SO_PELO_BITBRAIN: '1' }))).toBe(false);
  });

  it('destinoSemSessao: /login com a chave desligada; a entrada no Bitbrain com ela ligada', () => {
    const base = { BITBRAIN_PASSE_SEGREDO: 's'.repeat(32), BITBRAIN_ENTRADA_URL: ENTRADA };
    expect(destinoSemSessao(configEntradaBitbrain(base))).toBe('/login');
    expect(destinoSemSessao(configEntradaBitbrain({ ...base, LOGIN_SO_PELO_BITBRAIN: '1' }))).toBe(ENTRADA);
    expect(destinoSemSessao(configEntradaBitbrain({ BITBRAIN_ENTRADA_URL: ENTRADA, LOGIN_SO_PELO_BITBRAIN: '1' }))).toBe('/login');
  });
});
