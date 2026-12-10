import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Perfil } from './perfis';

const mocks = vi.hoisted(() => ({
  token: 't' as string | undefined,
  usuario: null as null | { id: string; nome: string; email: string; perfil: Perfil },
  chave: false,
}));
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ cookies: vi.fn(async () => ({ get: () => (mocks.token ? { value: mocks.token } : undefined) })) }));
vi.mock('next/navigation', () => ({
  redirect: vi.fn((destino: string) => {
    throw new Error(`NEXT_REDIRECT ${destino}`);
  }),
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
}));
vi.mock('@/db', () => ({ obterDb: () => ({}) }));
vi.mock('./config-bitbrain', async (original) => ({
  ...(await original<typeof import('./config-bitbrain')>()),
  configEntradaBitbrain: () => ({
    segredo: 's'.repeat(32),
    entradaUrl: 'https://app.bitbrain.com.br/devolucoes/entrar',
    consultaUrl: '',
    consultaToken: '',
    chaveSoBitbrain: mocks.chave,
  }),
}));
vi.mock('./sessoes', () => ({ validarSessao: vi.fn(async () => mocks.usuario) }));

import { exigirOuBancada, exigirUsuario } from './servidor';

const usuario = (perfil: Perfil) => ({ id: 'u1', nome: 'U', email: 'u@x', perfil });

beforeEach(() => {
  mocks.token = 't';
  mocks.usuario = null;
  mocks.chave = false;
});

describe('exigirOuBancada (E29)', () => {
  it('o Operador sem a permissão vai para a Bancada (não para a página "não encontrada")', async () => {
    mocks.usuario = usuario('OPERADOR');
    await expect(exigirOuBancada('acompanhar')).rejects.toThrow('NEXT_REDIRECT /bancada');
    await expect(exigirOuBancada('cadastrar_devolucoes')).rejects.toThrow('NEXT_REDIRECT /bancada');
  });

  it('quem tem a permissão segue com o usuário', async () => {
    mocks.usuario = usuario('GESTOR');
    await expect(exigirOuBancada('acompanhar')).resolves.toEqual(usuario('GESTOR'));
    await expect(exigirOuBancada('cadastrar_devolucoes')).resolves.toEqual(usuario('GESTOR'));
    mocks.usuario = usuario('FISCAL');
    await expect(exigirOuBancada('acompanhar')).resolves.toEqual(usuario('FISCAL'));
    mocks.usuario = usuario('OPERADOR');
    await expect(exigirOuBancada('operar_devolucoes')).resolves.toEqual(usuario('OPERADOR'));
  });

  it('os outros perfis sem a permissão continuam com o "não encontrada" de hoje', async () => {
    mocks.usuario = usuario('FISCAL');
    await expect(exigirOuBancada('cadastrar_devolucoes')).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('sem sessão, vai para o login', async () => {
    mocks.token = undefined;
    await expect(exigirOuBancada('acompanhar')).rejects.toThrow('NEXT_REDIRECT /login');
  });

  it('sem sessão e só pelo Bitbrain (extra, fase 2), vai para a entrada no Bitbrain', async () => {
    mocks.token = undefined;
    mocks.chave = true;
    await expect(exigirOuBancada('acompanhar')).rejects.toThrow('NEXT_REDIRECT https://app.bitbrain.com.br/devolucoes/entrar');
    await expect(exigirUsuario()).rejects.toThrow('NEXT_REDIRECT https://app.bitbrain.com.br/devolucoes/entrar');
  });
});
