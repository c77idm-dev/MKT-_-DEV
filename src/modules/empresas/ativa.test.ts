import { describe, expect, it } from 'vitest';
import { caminhoDeVoltaSeguro, resolverEmpresaAtiva } from './ativa';
import type { Empresa } from './tipos';

const e = (id: string, nome: string, extra: Partial<Empresa> = {}): Empresa => ({ id, nome, contaBitbrain: null, aClassificar: false, ativa: true, ...extra });
const A = e('11111111-1111-4111-8111-111111111111', 'A');
const B = e('22222222-2222-4222-8222-222222222222', 'B');
const INATIVA = e('33333333-3333-4333-8333-333333333333', 'Antiga', { ativa: false });

describe('resolverEmpresaAtiva', () => {
  it('usa o parâmetro da página quando é permitido', () => {
    expect(resolverEmpresaAtiva({ permitidas: [A, B], pedida: B.id, cookie: A.id })?.id).toBe(B.id);
  });
  it('cai no cookie quando o parâmetro não vale', () => {
    expect(resolverEmpresaAtiva({ permitidas: [A, B], pedida: 'lixo', cookie: B.id })?.id).toBe(B.id);
    expect(resolverEmpresaAtiva({ permitidas: [A], pedida: B.id, cookie: null })?.id).toBe(A.id);
  });
  it('cookie de empresa não permitida é ignorado (a primeira permitida)', () => {
    expect(resolverEmpresaAtiva({ permitidas: [A, B], cookie: '99999999-9999-4999-8999-999999999999' })?.id).toBe(A.id);
  });
  it('prefere a primeira ATIVA', () => {
    expect(resolverEmpresaAtiva({ permitidas: [INATIVA, A] })?.id).toBe(A.id);
  });
  it('sem empresas devolve null', () => {
    expect(resolverEmpresaAtiva({ permitidas: [], pedida: A.id, cookie: A.id })).toBeNull();
  });
});

describe('caminhoDeVoltaSeguro', () => {
  it('aceita só caminho relativo da própria origem', () => {
    expect(caminhoDeVoltaSeguro('/fluxo?etapa=2#x')).toBe('/fluxo?etapa=2#x');
    expect(caminhoDeVoltaSeguro('/bancada')).toBe('/bancada');
  });
  it.each(['//evil.com', 'https://evil.com', '/\\evil.com', '\\\\evil.com', 'javascript:alert(1)', '/ok\nhttp://x', '', null, undefined, 'fluxo', '/\t/evil.com'])(
    'recusa %j',
    (voltar) => {
      expect(caminhoDeVoltaSeguro(voltar as string | null | undefined)).toBe('/');
    },
  );
});
