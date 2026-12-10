import { beforeEach, describe, expect, it, vi } from 'vitest';

const exigirPermissao = vi.hoisted(() => vi.fn());
const voltarAoBitbrain = vi.hoisted(() => vi.fn());
const redirect = vi.hoisted(() => vi.fn());
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/headers', () => ({ cookies: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect }));
vi.mock('@/db', () => ({ obterDb: () => ({}) }));
// O servidor.ts começa com `import 'server-only'`, que quebra fora do Next.
vi.mock('@/modules/auth/servidor', () => ({ exigirPermissao }));
vi.mock('@/modules/mercado-livre/contas-diretas', async (importar) => ({
  ...(await importar<typeof import('@/modules/mercado-livre/contas-diretas')>()),
  voltarAoBitbrain,
}));

import { voltarAoBitbrainAcao } from './acoes-direta';

const form = (empresa: string) => {
  const f = new FormData();
  f.set('empresa', empresa);
  return f;
};

beforeEach(() => {
  exigirPermissao.mockReset().mockResolvedValue({ id: 'u1', perfil: 'GESTOR' });
  voltarAoBitbrain.mockReset();
  redirect.mockReset();
});

describe('voltarAoBitbrainAcao (extra)', () => {
  it('apagou a conexão: volta à tela com ok=voltou_bitbrain', async () => {
    voltarAoBitbrain.mockResolvedValue(true);
    await voltarAoBitbrainAcao(form('loja-a'));
    expect(redirect).toHaveBeenCalledWith('/configuracoes/mercado-livre?ok=voltou_bitbrain');
  });

  it('nada apagado (a conta já estava no Bitbrain): mensagem e sem ok=voltou_bitbrain', async () => {
    voltarAoBitbrain.mockResolvedValue(false);
    expect(await voltarAoBitbrainAcao(form('loja-a'))).toEqual({ erros: ['Esta conta já está no Bitbrain.'] });
    expect(redirect).not.toHaveBeenCalled();
  });
});
