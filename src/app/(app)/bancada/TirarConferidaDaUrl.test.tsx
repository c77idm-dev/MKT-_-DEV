// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { TirarConferidaDaUrl } from './TirarConferidaDaUrl';

afterEach(cleanup);

describe('TirarConferidaDaUrl (revisão da E29)', () => {
  it('tira o ?conferida= da URL depois de mostrar o aviso: a próxima atualização da Bancada já vem sem ele', () => {
    window.history.replaceState(null, '', '/bancada?conferida=DEV-000123&x=1');
    render(<TirarConferidaDaUrl />);
    expect(window.location.pathname + window.location.search).toBe('/bancada?x=1');
  });

  it('sem o ?conferida=, não mexe na URL', () => {
    window.history.replaceState(null, '', '/bancada?x=2');
    render(<TirarConferidaDaUrl />);
    expect(window.location.pathname + window.location.search).toBe('/bancada?x=2');
  });
});
