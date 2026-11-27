import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Perfil } from '@/modules/auth/perfis';

const mocks = vi.hoisted(() => ({
  perfil: 'OPERADOR' as Perfil,
  concluir: vi.fn(async () => ({ status: 'AGUARDANDO_NF' })),
  desistir: vi.fn(async () => undefined),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/db', () => ({ obterDb: () => ({}) }));
vi.mock('@/modules/auth/servidor', () => ({ exigirPermissao: vi.fn(async () => ({ id: 'u1', perfil: mocks.perfil })) }));
vi.mock('@/modules/conferencia/concluir', () => ({ concluirConferencia: mocks.concluir }));
vi.mock('@/modules/conferencia/trava', () => ({ desistirConferencia: mocks.desistir }));

import { concluirAcao, desistirAcao } from './acoes';

const ID = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('concluirAcao: para onde vai depois da conferência (E29, extra)', () => {
  it('o Operador volta à Bancada, que mostra "DEV-… conferida."', async () => {
    mocks.perfil = 'OPERADOR';
    expect(await concluirAcao(ID, 'DEV-000123')).toEqual({ ok: true, destino: '/bancada?conferida=DEV-000123' });
    expect(mocks.concluir).toHaveBeenCalledOnce();
  });

  it('o Gestor continua indo ao detalhe da devolução', async () => {
    mocks.perfil = 'GESTOR';
    expect(await concluirAcao(ID, 'DEV-000123')).toEqual({ ok: true, destino: '/fluxo/devolucoes/DEV-000123' });
  });

  it('(revisão da E29) desistir leva o Operador de volta à Bancada; o Gestor, ao detalhe', async () => {
    mocks.perfil = 'OPERADOR';
    expect(await desistirAcao(ID, 'DEV-000123')).toEqual({ ok: true, destino: '/bancada' });
    mocks.perfil = 'GESTOR';
    expect(await desistirAcao(ID, 'DEV-000123')).toEqual({ ok: true, destino: '/fluxo/devolucoes/DEV-000123' });
  });
});
