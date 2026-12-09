import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import { manipuladoresAuth } from './auth';

const { config } = vi.hoisted(() => ({ config: { segredo: '', entradaUrl: '', consultaUrl: '', consultaToken: '' } }));
vi.mock('@/modules/auth/config-bitbrain', async (original) => ({
  ...(await original<typeof import('@/modules/auth/config-bitbrain')>()),
  configEntradaBitbrain: () => ({ ...config }),
}));

const ctx = { db: {} as Db, fila: {} as never, agora: new Date('2026-12-09T12:00:00Z'), tentativa: 1 };
const rodar = () => manipuladoresAuth['auth.conferir-bitbrain']!({} as never, ctx);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('auth.conferir-bitbrain (extra)', () => {
  it.each([
    ['sem segredo', { segredo: '', consultaUrl: 'https://app.bitbrain.com.br', consultaToken: 'tok' }],
    ['sem consultaUrl', { segredo: 's'.repeat(32), consultaUrl: '', consultaToken: 'tok' }],
    ['sem consultaToken', { segredo: 's'.repeat(32), consultaUrl: 'https://app.bitbrain.com.br', consultaToken: '' }],
  ])('%s: não consulta ninguém e não lança', async (_nome, valores) => {
    Object.assign(config, valores);
    const rede = vi.spyOn(globalThis, 'fetch');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await expect(rodar()).resolves.toBeUndefined();
    expect(rede).not.toHaveBeenCalled();
    expect(JSON.parse(String(log.mock.calls[0]![0]))).toMatchObject({ tarefa: 'auth.conferir-bitbrain', conferidos: 0, encerrados: 0, semResposta: 0 });
  });
});
