import { beforeEach, describe, expect, it, vi } from 'vitest';

const exigirPermissao = vi.hoisted(() => vi.fn());
const configML = vi.hoisted(() => vi.fn());
const desconectarConta = vi.hoisted(() => vi.fn());
const redirect = vi.hoisted(() => vi.fn());
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect }));
vi.mock('@/db', () => ({ obterDb: () => ({}) }));
// O servidor.ts começa com `import 'server-only'`, que quebra fora do Next.
vi.mock('@/modules/auth/servidor', () => ({ exigirPermissao }));
vi.mock('@/modules/mercado-livre/config', async (importar) => ({ ...(await importar<typeof import('@/modules/mercado-livre/config')>()), configML }));
vi.mock('@/modules/mercado-livre/contas', async (importar) => ({ ...(await importar<typeof import('@/modules/mercado-livre/contas')>()), desconectarConta }));

import { desconectarAcao } from './acoes';

beforeEach(() => {
  exigirPermissao.mockReset().mockResolvedValue({ id: 'u1', perfil: 'GESTOR' });
  configML.mockReset();
  desconectarConta.mockReset();
  redirect.mockReset();
});

describe('desconectarAcao (extra: guarda de modo)', () => {
  it('no modo bitbrain recusa com mensagem e não apaga nada (nem as contas diretas)', async () => {
    configML.mockReturnValue({ modo: 'bitbrain' });
    expect(await desconectarAcao()).toEqual({ erros: ['No modo Bitbrain não há conexão direta com o Mercado Livre.'] });
    expect(desconectarConta).not.toHaveBeenCalled();
    expect(redirect).not.toHaveBeenCalled();
  });

  it('fora do modo bitbrain desconecta e volta à tela', async () => {
    configML.mockReturnValue({ modo: 'api' });
    await desconectarAcao();
    expect(desconectarConta).toHaveBeenCalledTimes(1);
    expect(redirect).toHaveBeenCalledWith('/configuracoes/mercado-livre?ok=desconectada');
  });
});
