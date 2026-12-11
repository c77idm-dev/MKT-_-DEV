import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const ler = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');

describe('botão do dossiê sem duplicar (extra)', () => {
  it('o detalhe da devolução não liga o botão da SecaoAnalise (a SecaoConferencia já tem o dela)', () => {
    expect(ler('./devolucoes/[codigo]/page.tsx')).not.toMatch(/<SecaoAnalise[^>]*comDossie/);
  });
  it('o painel de /fluxo/analise liga', () => {
    expect(ler('./analise/page.tsx')).toMatch(/<SecaoAnalise[^>]*comDossie/);
  });
});
