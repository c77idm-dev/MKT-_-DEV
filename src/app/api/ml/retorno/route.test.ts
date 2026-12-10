import { beforeEach, describe, expect, it, vi } from 'vitest';

const estado = vi.hoisted(() => ({ chave: false }));
vi.mock('next/headers', () => ({ cookies: vi.fn(async () => ({ get: vi.fn(), set: vi.fn() })) }));
vi.mock('next/navigation', () => ({
  redirect: vi.fn((destino: string) => {
    throw new Error(`NEXT_REDIRECT ${destino}`);
  }),
}));
vi.mock('@/db', () => ({ obterDb: () => ({}) }));
vi.mock('@/modules/auth/servidor', () => ({ usuarioAtual: vi.fn(async () => null) }));
vi.mock('@/modules/fila/fila', () => ({ obterFila: () => ({}) }));
vi.mock('@/modules/mercado-livre/config', () => ({ configML: () => ({}) }));
vi.mock('@/modules/mercado-livre/conexao', () => ({ concluirConexaoML: vi.fn() }));
vi.mock('@/modules/mercado-livre/fabrica-conector', () => ({ fetchDoML: vi.fn() }));
vi.mock('@/modules/auth/config-bitbrain', async (original) => ({
  ...(await original<typeof import('@/modules/auth/config-bitbrain')>()),
  configEntradaBitbrain: () => ({
    segredo: 's'.repeat(32),
    entradaUrl: 'https://app.bitbrain.com.br/devolucoes/entrar',
    consultaUrl: '',
    consultaToken: '',
    chaveSoBitbrain: estado.chave,
  }),
}));

import { concluirConexaoML } from '@/modules/mercado-livre/conexao';
import { GET } from './route';

beforeEach(() => {
  estado.chave = false;
  vi.mocked(concluirConexaoML).mockReset();
});

describe('/api/ml/retorno sem sessão (extra, fase 2)', () => {
  it('chave desligada: vai para o /login, sem concluir nada', async () => {
    await expect(GET(new Request('http://x/api/ml/retorno?code=1'))).rejects.toThrow('NEXT_REDIRECT /login');
    expect(concluirConexaoML).not.toHaveBeenCalled();
  });

  it('só pelo Bitbrain: vai para a entrada no Bitbrain (destinoSemSessao)', async () => {
    estado.chave = true;
    await expect(GET(new Request('http://x/api/ml/retorno?code=1'))).rejects.toThrow('NEXT_REDIRECT https://app.bitbrain.com.br/devolucoes/entrar');
    expect(concluirConexaoML).not.toHaveBeenCalled();
  });
});
