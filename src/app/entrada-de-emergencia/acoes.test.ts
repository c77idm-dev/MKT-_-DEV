import { beforeEach, describe, expect, it, vi } from 'vitest';

const estado = vi.hoisted(() => ({ ip: '9.9.9.9', segredo: '', chave: false, definido: vi.fn() }));
const autenticar = vi.hoisted(() => vi.fn());
const criarSessao = vi.hoisted(() => vi.fn());
const registrarEvento = vi.hoisted(() => vi.fn());
vi.mock('next/headers', () => ({
  headers: vi.fn(async () => new Headers({ 'x-forwarded-for': `10.0.0.1, ${estado.ip}` })),
  cookies: vi.fn(async () => ({ set: estado.definido, get: vi.fn(), delete: vi.fn() })),
}));
vi.mock('next/navigation', () => ({ redirect: vi.fn(() => { throw new Error('NEXT_REDIRECT'); }) }));
vi.mock('@/db', () => ({ obterDb: () => ({ transaction: async (f: (tx: object) => unknown) => f({}) }) }));
vi.mock('@/modules/auth/servidor', () => ({ COOKIE_SESSAO: 'sessao' }));
vi.mock('@/modules/auth/autenticar', () => ({ autenticarGestor: autenticar }));
vi.mock('@/modules/auth/sessoes', () => ({ criarSessao }));
vi.mock('@/modules/historico/eventos', () => ({ registrarEvento }));
vi.mock('@/modules/auth/config-bitbrain', async (original) => ({
  ...(await original<typeof import('@/modules/auth/config-bitbrain')>()),
  configEntradaBitbrain: () => ({ segredo: estado.segredo, entradaUrl: 'https://app.bitbrain.com.br/devolucoes/entrar', consultaUrl: '', consultaToken: '', chaveSoBitbrain: estado.chave }),
}));

import { limiteLoginPadrao, MENSAGEM_LIMITE_IP } from '@/modules/auth/limite-login';
import { entrarEmergencia } from './acoes';

const formulario = (email: string, senha: string) => {
  const f = new FormData();
  f.set('email', email);
  f.set('senha', senha);
  return f;
};
const GENERICO = 'E-mail ou senha incorretos.';
const usuario = (perfil: string) => ({ ok: true, usuario: { id: 'u1', nome: 'U', email: 'u@x', perfil } });

beforeEach(() => {
  limiteLoginPadrao().limpar();
  autenticar.mockReset();
  criarSessao.mockReset().mockResolvedValue({ token: 'tok', expiraEm: new Date('2026-12-11T00:00:00Z') });
  registrarEvento.mockReset();
  estado.definido.mockReset();
  estado.ip = '9.9.9.9';
  estado.segredo = 's'.repeat(32);
  estado.chave = true;
});

describe('entrarEmergencia (extra, fase 2)', () => {
  it('Gestor com a senha certa: sessão de origem senha, cookie, evento de emergência e vai para o Fluxo', async () => {
    autenticar.mockResolvedValue(usuario('GESTOR'));
    const { redirect } = await import('next/navigation');
    vi.mocked(redirect).mockClear();
    await expect(entrarEmergencia({ erro: null }, formulario('g@x', 'certa'))).rejects.toThrow('NEXT_REDIRECT');
    expect(criarSessao).toHaveBeenCalledWith(expect.anything(), 'u1', expect.any(Date), 'senha');
    expect(estado.definido).toHaveBeenCalledWith('sessao', 'tok', expect.objectContaining({ httpOnly: true }));
    expect(registrarEvento).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ entidade: 'usuario', entidadeId: 'u1', acao: 'usuario_entrou_emergencia', usuarioId: 'u1' }));
    expect(redirect).toHaveBeenCalledWith('/fluxo');
  });

  it.each(['OPERADOR', 'FISCAL'])('%s com a senha certa recebe o mesmo erro genérico, sem sessão, sem cookie e sem evento', async (perfil) => {
    autenticar.mockResolvedValue(usuario(perfil));
    expect(await entrarEmergencia({ erro: null }, formulario('o@x', 'certa'))).toEqual({ erro: GENERICO });
    expect(criarSessao).not.toHaveBeenCalled();
    expect(estado.definido).not.toHaveBeenCalled();
    expect(registrarEvento).not.toHaveBeenCalled();
  });

  it('senha errada: erro genérico; o perfil recusado também conta como falha do IP', async () => {
    autenticar.mockResolvedValue({ ok: false, motivo: 'credenciais' });
    expect(await entrarEmergencia({ erro: null }, formulario('g@x', 'errada'))).toEqual({ erro: GENERICO });
    autenticar.mockResolvedValue(usuario('OPERADOR'));
    for (let i = 0; i < 19; i++) await entrarEmergencia({ erro: null }, formulario('o@x', 'certa'));
    autenticar.mockClear();
    expect((await entrarEmergencia({ erro: null }, formulario('o@x', 'certa'))).erro).toBe(MENSAGEM_LIMITE_IP);
    expect(autenticar).not.toHaveBeenCalled();
  });

  it('usuário bloqueado por tentativas: a mensagem de bloqueio do login', async () => {
    autenticar.mockResolvedValue({ ok: false, motivo: 'bloqueado' });
    expect((await entrarEmergencia({ erro: null }, formulario('g@x', 'x'))).erro).toBe('Acesso bloqueado por muitas tentativas. Tente de novo em 15 minutos.');
  });

  it('com a chave desligada (ou sem a entrada configurada) recusa sem conferir a senha', async () => {
    autenticar.mockResolvedValue(usuario('GESTOR'));
    estado.chave = false;
    expect(await entrarEmergencia({ erro: null }, formulario('g@x', 'certa'))).toEqual({ erro: GENERICO });
    estado.chave = true;
    estado.segredo = '';
    expect(await entrarEmergencia({ erro: null }, formulario('g@x', 'certa'))).toEqual({ erro: GENERICO });
    expect(autenticar).not.toHaveBeenCalled();
    expect(criarSessao).not.toHaveBeenCalled();
  });
});
