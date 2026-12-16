import { beforeEach, describe, expect, it, vi } from 'vitest';

const estado = vi.hoisted(() => ({ ip: '9.9.9.9', token: undefined as string | undefined, origem: 'senha' as 'senha' | 'bitbrain' | null, segredo: '', chave: false, cookieApagado: vi.fn() }));
const encerrarSessao = vi.hoisted(() => vi.fn());
const autenticar = vi.hoisted(() => vi.fn());
vi.mock('next/headers', () => ({
  headers: vi.fn(async () => new Headers({ 'x-forwarded-for': `10.0.0.1, ${estado.ip}` })),
  cookies: vi.fn(async () => ({ set: vi.fn(), get: vi.fn(() => (estado.token ? { value: estado.token } : undefined)), delete: estado.cookieApagado })),
}));
vi.mock('next/navigation', () => ({ redirect: vi.fn(() => { throw new Error('NEXT_REDIRECT'); }) }));
vi.mock('@/db', () => ({ obterDb: () => ({}) }));
// O servidor.ts começa com `import 'server-only'`, que quebra fora do Next (o mesmo mock de fluxo/conferencia/acoes.test.ts).
vi.mock('@/modules/auth/servidor', () => ({ COOKIE_SESSAO: 'sessao' }));
vi.mock('@/modules/auth/autenticar', () => ({ autenticar }));
vi.mock('@/modules/auth/sessoes', () => ({
  criarSessao: vi.fn(async () => ({ token: 't', expiraEm: new Date() })),
  encerrarSessao,
  origemDaSessao: vi.fn(async () => estado.origem),
}));
vi.mock('@/modules/auth/config-bitbrain', async (original) => ({
  ...(await original<typeof import('@/modules/auth/config-bitbrain')>()),
  configEntradaBitbrain: () => ({ segredo: estado.segredo, entradaUrl: 'https://app.bitbrain.com.br/devolucoes/entrar', consultaUrl: '', consultaToken: '', chaveSoBitbrain: estado.chave }),
}));

import { limiteLoginPadrao, MENSAGEM_LIMITE_IP } from '@/modules/auth/limite-login';
import { entrar, sair } from './acoes';

const formulario = (email: string, senha: string) => {
  const f = new FormData();
  f.set('email', email);
  f.set('senha', senha);
  return f;
};

beforeEach(() => {
  limiteLoginPadrao().limpar();
  autenticar.mockReset();
  estado.ip = '9.9.9.9';
  estado.token = undefined;
  estado.origem = 'senha';
  estado.segredo = '';
  estado.chave = false;
  encerrarSessao.mockReset();
  encerrarSessao.mockResolvedValue(undefined);
  estado.cookieApagado.mockClear();
});

describe('entrar: limite por IP', () => {
  it('depois de 20 falhas do mesmo IP, recusa sem conferir a senha; outro IP segue', async () => {
    autenticar.mockResolvedValue({ ok: false, motivo: 'credenciais' });
    for (let i = 0; i < 20; i++) expect((await entrar({ erro: null }, formulario('x@y.z', 'errada'))).erro).toBe('E-mail ou senha incorretos.');
    autenticar.mockClear();
    expect((await entrar({ erro: null }, formulario('x@y.z', 'errada'))).erro).toBe(MENSAGEM_LIMITE_IP);
    expect(autenticar).not.toHaveBeenCalled();
    estado.ip = '7.7.7.7';
    expect((await entrar({ erro: null }, formulario('x@y.z', 'errada'))).erro).toBe('E-mail ou senha incorretos.');
  });

  it('o bloqueio por usuário também conta como falha do IP', async () => {
    autenticar.mockResolvedValue({ ok: false, motivo: 'bloqueado' });
    for (let i = 0; i < 20; i++) await entrar({ erro: null }, formulario('x@y.z', 'errada'));
    expect((await entrar({ erro: null }, formulario('x@y.z', 'errada'))).erro).toBe(MENSAGEM_LIMITE_IP);
  });

  it('login certo não conta', async () => {
    autenticar.mockResolvedValue({ ok: true, usuario: { id: 'u', nome: 'U', email: 'u@x', perfil: 'OPERADOR' } });
    for (let i = 0; i < 30; i++) await expect(entrar({ erro: null }, formulario('u@x', 'certa'))).rejects.toThrow('NEXT_REDIRECT');
  });
});

describe('entrar: só pelo Bitbrain (extra, fase 2)', () => {
  it('com a chave ligada recusa com o erro genérico, sem conferir a senha nem abrir sessão', async () => {
    estado.segredo = 's'.repeat(32);
    estado.chave = true;
    autenticar.mockResolvedValue({ ok: true, usuario: { id: 'u', nome: 'U', email: 'u@x', perfil: 'GESTOR' } });
    expect(await entrar({ erro: null }, formulario('u@x', 'certa'))).toEqual({ erro: 'E-mail ou senha incorretos.' });
    expect(autenticar).not.toHaveBeenCalled();
  });

  it('com a chave ligada mas sem a entrada configurada (segredo vazio), o login com senha segue valendo', async () => {
    estado.chave = true;
    autenticar.mockResolvedValue({ ok: true, usuario: { id: 'u', nome: 'U', email: 'u@x', perfil: 'GESTOR' } });
    await expect(entrar({ erro: null }, formulario('u@x', 'certa'))).rejects.toThrow('NEXT_REDIRECT');
  });
});

describe('entrar: página inicial por perfil (E29)', () => {
  it('o Operador vai para a Bancada; o Gestor e o Fiscal, para o Fluxo', async () => {
    const { redirect } = await import('next/navigation');
    for (const [perfil, destino] of [
      ['OPERADOR', '/bancada'],
      ['GESTOR', '/fluxo'],
      ['FISCAL', '/fluxo'],
    ] as const) {
      vi.mocked(redirect).mockClear();
      autenticar.mockResolvedValue({ ok: true, usuario: { id: 'u', nome: 'U', email: 'u@x', perfil } });
      await expect(entrar({ erro: null }, formulario('u@x', 'certa'))).rejects.toThrow('NEXT_REDIRECT');
      expect(redirect).toHaveBeenCalledWith(destino);
    }
  });
});

describe('entrar: rotação de sessão (B6)', () => {
  it('login com senha encerra a sessão que o cookie trazia antes de abrir a nova', async () => {
    estado.token = 'sessao-antiga';
    autenticar.mockResolvedValue({ ok: true, usuario: { id: 'u', nome: 'U', email: 'u@x', perfil: 'OPERADOR' } });
    await expect(entrar({ erro: null }, formulario('u@x', 'certa'))).rejects.toThrow('NEXT_REDIRECT');
    expect(encerrarSessao).toHaveBeenCalledWith(expect.anything(), 'sessao-antiga');
  });

  it('sem cookie anterior, não tenta encerrar sessão', async () => {
    estado.token = undefined;
    autenticar.mockResolvedValue({ ok: true, usuario: { id: 'u', nome: 'U', email: 'u@x', perfil: 'OPERADOR' } });
    await expect(entrar({ erro: null }, formulario('u@x', 'certa'))).rejects.toThrow('NEXT_REDIRECT');
    expect(encerrarSessao).not.toHaveBeenCalled();
  });
});

describe('sair (extra: sessão aberta pelo Bitbrain volta ao login do Bitbrain)', () => {
  const sairERedirecionar = async () => {
    const { redirect } = await import('next/navigation');
    vi.mocked(redirect).mockClear();
    await expect(sair()).rejects.toThrow('NEXT_REDIRECT');
    return vi.mocked(redirect).mock.calls[0]![0];
  };

  it('sessão aberta pelo Bitbrain, entrada ligada: encerra, apaga o cookie e vai para o /logout do Bitbrain', async () => {
    estado.token = 'tok';
    estado.origem = 'bitbrain';
    estado.segredo = 's'.repeat(32);
    expect(await sairERedirecionar()).toBe('https://app.bitbrain.com.br/logout');
    expect(encerrarSessao).toHaveBeenCalledTimes(1);
    expect(estado.cookieApagado).toHaveBeenCalledWith('sessao');
  });

  it('sessão aberta pelo Bitbrain, mas a entrada foi desligada: /login', async () => {
    estado.token = 'tok';
    estado.origem = 'bitbrain';
    expect(await sairERedirecionar()).toBe('/login');
    expect(encerrarSessao).toHaveBeenCalledTimes(1);
  });

  it('sessão de senha: tudo como sempre, /login', async () => {
    estado.token = 'tok';
    estado.origem = 'senha';
    estado.segredo = 's'.repeat(32);
    expect(await sairERedirecionar()).toBe('/login');
    expect(encerrarSessao).toHaveBeenCalledTimes(1);
  });

  it('sem cookie: /login, sem encerrar nada', async () => {
    estado.segredo = 's'.repeat(32);
    expect(await sairERedirecionar()).toBe('/login');
    expect(encerrarSessao).not.toHaveBeenCalled();
  });

  it('só pelo Bitbrain: sessão de senha também vai ao /logout do Bitbrain', async () => {
    estado.token = 'tok';
    estado.origem = 'senha';
    estado.segredo = 's'.repeat(32);
    estado.chave = true;
    expect(await sairERedirecionar()).toBe('https://app.bitbrain.com.br/logout');
    expect(encerrarSessao).toHaveBeenCalledTimes(1);
  });

  it('só pelo Bitbrain, mas sem a entrada configurada: /login', async () => {
    estado.token = 'tok';
    estado.chave = true;
    expect(await sairERedirecionar()).toBe('/login');
  });

  it('encerrarSessao lança erro: o cookie é apagado mesmo assim e o erro segue', async () => {
    estado.token = 'tok';
    encerrarSessao.mockRejectedValueOnce(new Error('banco fora'));
    await expect(sair()).rejects.toThrow('banco fora');
    expect(estado.cookieApagado).toHaveBeenCalledWith('sessao');
  });

  it('a leitura da origem lança erro: a sessão é encerrada, o cookie apagado e vai para /login', async () => {
    const { origemDaSessao } = await import('@/modules/auth/sessoes');
    vi.mocked(origemDaSessao).mockRejectedValueOnce(new Error('banco fora'));
    estado.token = 'tok';
    estado.segredo = 's'.repeat(32);
    expect(await sairERedirecionar()).toBe('/login');
    expect(encerrarSessao).toHaveBeenCalledTimes(1);
    expect(estado.cookieApagado).toHaveBeenCalledWith('sessao');
  });
});
