import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Db } from '@/db/client';
import { manipuladoresAuth } from './auth';

const { config } = vi.hoisted(() => ({ config: { segredo: '', entradaUrl: '', consultaUrl: '', consultaToken: '', chaveSoBitbrain: false } }));
vi.mock('@/modules/auth/config-bitbrain', async (original) => ({
  ...(await original<typeof import('@/modules/auth/config-bitbrain')>()),
  configEntradaBitbrain: () => ({ ...config }),
}));

const { limparPassesUsados, conferirContasNoBitbrain } = vi.hoisted(() => ({
  limparPassesUsados: vi.fn(async () => {}),
  conferirContasNoBitbrain: vi.fn(async () => ({ conferidos: 3, encerrados: 1, semResposta: 0 })),
}));
vi.mock('@/modules/auth/conferencia-bitbrain', () => ({ limparPassesUsados, conferirContasNoBitbrain }));

const { limparSessoesVencidas } = vi.hoisted(() => ({ limparSessoesVencidas: vi.fn(async () => 0) }));
vi.mock('@/modules/auth/sessoes', () => ({ limparSessoesVencidas }));

vi.mock('@/lib/env', async (original) => ({ ...(await original<typeof import('@/lib/env')>()), lerEnv: () => ({ PERMITIR_FALSOS: '0' }) as never }));

const ctx = { db: {} as Db, fila: {} as never, agora: new Date('2026-12-09T12:00:00Z'), tentativa: 1 };
const rodar = () => manipuladoresAuth['auth.conferir-bitbrain']!({} as never, ctx);

afterEach(() => {
  vi.restoreAllMocks();
  limparPassesUsados.mockClear();
  conferirContasNoBitbrain.mockClear();
  limparSessoesVencidas.mockClear();
});

describe('auth.conferir-bitbrain (extra)', () => {
  it.each([
    ['sem segredo', { segredo: '', consultaUrl: 'https://app.bitbrain.com.br', consultaToken: 'tok' }, false],
    ['sem consultaUrl', { segredo: 's'.repeat(32), consultaUrl: '', consultaToken: 'tok' }, true],
    ['sem consultaToken', { segredo: 's'.repeat(32), consultaUrl: 'https://app.bitbrain.com.br', consultaToken: '' }, true],
  ])('%s: não consulta ninguém, não lança; passes usados só são limpos com a entrada ligada', async (_nome, valores, limpa) => {
    Object.assign(config, valores);
    const rede = vi.spyOn(globalThis, 'fetch');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await expect(rodar()).resolves.toBeUndefined();
    expect(rede).not.toHaveBeenCalled();
    expect(conferirContasNoBitbrain).not.toHaveBeenCalled();
    expect(limparPassesUsados).toHaveBeenCalledTimes(limpa ? 1 : 0);
    // (B6) a limpeza de sessões vencidas roda sempre, com ou sem entrada pelo Bitbrain.
    expect(limparSessoesVencidas).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(log.mock.calls[0]![0]))).toMatchObject({ tarefa: 'auth.conferir-bitbrain', conferidos: 0, encerrados: 0, semResposta: 0 });
  });

  it('com segredo, URL e token: confere as contas e limpa os passes usados', async () => {
    Object.assign(config, { segredo: 's'.repeat(32), consultaUrl: 'https://app.bitbrain.com.br', consultaToken: 'tok' });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await rodar();
    expect(conferirContasNoBitbrain).toHaveBeenCalledTimes(1);
    expect(limparPassesUsados).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(log.mock.calls[0]![0]))).toMatchObject({ conferidos: 3, encerrados: 1 });
  });
});
