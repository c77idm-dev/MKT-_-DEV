import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  exigir: vi.fn(),
  revalidar: vi.fn(),
  redirecionar: vi.fn((url: string) => {
    throw new Error(`REDIRECT ${url}`);
  }),
  reabrir: vi.fn(),
  apagar: vi.fn(),
  trocar: vi.fn(),
  mudarEmpresa: vi.fn(),
}));
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidar }));
vi.mock('next/navigation', () => ({ redirect: mocks.redirecionar }));
vi.mock('@/db', () => ({ obterDb: () => ({ db: true }) }));
vi.mock('@/modules/auth/servidor', () => ({ exigirPermissao: mocks.exigir }));
vi.mock('@/modules/retiradas/correcoes', () => ({ reabrirRetirada: mocks.reabrir, apagarRetirada: mocks.apagar, restaurarRetirada: vi.fn(), trocarDestinoItemRetirada: mocks.trocar }));
vi.mock('@/modules/retiradas/retiradas', () => ({}));
vi.mock('@/modules/retiradas/mudar-empresa', () => ({ mudarEmpresaDaRetirada: mocks.mudarEmpresa }));
vi.mock('@/modules/retiradas/consultas', () => ({ listarItensRetirada: vi.fn() }));
vi.mock('@/modules/mercado-livre/ficha-venda', () => ({ fichasDasDevolucoes: vi.fn() }));

import { ErroRetirada } from '@/modules/retiradas/erros';
import { apagarRetiradaAcao, mudarEmpresaRetiradaAcao, reabrirRetiradaAcao, trocarDestinoRetiradaAcao } from './acoes';

const GESTOR = { id: 'g1', perfil: 'GESTOR' };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.exigir.mockResolvedValue(GESTOR);
});

describe('Corrigir (Gestor) na Retirada do Full (E29)', () => {
  it('as duas ações exigem administrar; sem ela, o serviço nem é chamado', async () => {
    mocks.exigir.mockRejectedValue(new Error('NEXT_NOT_FOUND'));
    await expect(reabrirRetiradaAcao('r1', 'RF-000001')).rejects.toThrow('NEXT_NOT_FOUND');
    await expect(apagarRetiradaAcao('r1', 'RF-000001')).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mocks.exigir.mock.calls.map((c) => c[0])).toEqual(['administrar', 'administrar']);
    expect(mocks.reabrir).not.toHaveBeenCalled();
    expect(mocks.apagar).not.toHaveBeenCalled();
  });

  it('código fora do formato: retirada não encontrada', async () => {
    expect(await reabrirRetiradaAcao('r1', '../x')).toEqual({ erros: ['Retirada não encontrada.'] });
    expect(mocks.reabrir).not.toHaveBeenCalled();
  });

  it('reabrir volta à retirada com a confirmação; a recusa do servidor volta como erro', async () => {
    await expect(reabrirRetiradaAcao('r1', 'RF-000001')).rejects.toThrow('REDIRECT /fluxo/retiradas-full/RF-000001?ok=reaberta');
    expect(mocks.reabrir).toHaveBeenCalledWith({ db: true }, 'r1', GESTOR);
    expect(mocks.revalidar).toHaveBeenCalledWith('/fluxo', 'layout');
    mocks.reabrir.mockRejectedValue(new ErroRetirada('Esta retirada já está Aberta.'));
    expect(await reabrirRetiradaAcao('r1', 'RF-000001')).toEqual({ erros: ['Esta retirada já está Aberta.'] });
  });

  it('apagar vai para a lista das retiradas com o aviso de Apagadas', async () => {
    await expect(apagarRetiradaAcao('r1', 'RF-000001')).rejects.toThrow('REDIRECT /fluxo/retiradas-full?apagada=RF-000001');
    expect(mocks.apagar).toHaveBeenCalledWith({ db: true }, 'r1', GESTOR);
    mocks.apagar.mockRejectedValue(new ErroRetirada('Esta retirada já está apagada.'));
    expect(await apagarRetiradaAcao('r1', 'RF-000001')).toEqual({ erros: ['Esta retirada já está apagada.'] });
  });

  it('(E30) trocar o destino exige administrar, passa o item e o formulário ao serviço e volta à retirada com a confirmação', async () => {
    mocks.exigir.mockRejectedValueOnce(new Error('NEXT_NOT_FOUND'));
    await expect(trocarDestinoRetiradaAcao('r1', 'RF-000001', { erros: [] }, new FormData())).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mocks.exigir).toHaveBeenLastCalledWith('administrar');
    expect(mocks.trocar).not.toHaveBeenCalled();

    const dados = new FormData();
    dados.set('item', 'i1');
    dados.set('destino', 'PROBLEMA');
    dados.set('motivo', 'USADO');
    dados.set('observacao', 'sem caixa');
    await expect(trocarDestinoRetiradaAcao('r1', 'RF-000001', { erros: [] }, dados)).rejects.toThrow('REDIRECT /fluxo/retiradas-full/RF-000001?ok=destino_trocado');
    expect(mocks.trocar).toHaveBeenCalledWith({ db: true }, 'r1', 'i1', { destino: 'PROBLEMA', motivo: 'USADO', observacao: 'sem caixa' }, GESTOR);
    expect(mocks.revalidar).toHaveBeenCalledWith('/fluxo', 'layout');

    mocks.trocar.mockRejectedValue(new ErroRetirada('Nada mudou: o item já está assim.'));
    expect(await trocarDestinoRetiradaAcao('r1', 'RF-000001', { erros: [] }, dados)).toEqual({ erros: ['Nada mudou: o item já está assim.'] });
    expect(await trocarDestinoRetiradaAcao('r1', '../x', { erros: [] }, dados)).toEqual({ erros: ['Retirada não encontrada.'] });
  });

  it('(extra, 11/12) mudar de empresa exige administrar, pede a empresa, passa o motivo e volta à retirada com a confirmação', async () => {
    mocks.exigir.mockRejectedValueOnce(new Error('NEXT_NOT_FOUND'));
    await expect(mudarEmpresaRetiradaAcao('r1', 'RF-000013', { erros: [] }, new FormData())).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mocks.exigir).toHaveBeenLastCalledWith('administrar');
    expect(mocks.mudarEmpresa).not.toHaveBeenCalled();

    expect(await mudarEmpresaRetiradaAcao('r1', 'RF-000013', { erros: [] }, new FormData())).toEqual({ erros: ['Escolha a empresa.'] });
    expect(mocks.mudarEmpresa).not.toHaveBeenCalled();

    const dados = new FormData();
    dados.set('empresaId', 'e2');
    dados.set('motivo', 'Códigos da sacola trocados');
    expect(await mudarEmpresaRetiradaAcao('r1', '../x', { erros: [] }, dados)).toEqual({ erros: ['Retirada não encontrada.'] });
    await expect(mudarEmpresaRetiradaAcao('r1', 'RF-000013', { erros: [] }, dados)).rejects.toThrow('REDIRECT /fluxo/retiradas-full/RF-000013?ok=empresa_alterada');
    expect(mocks.mudarEmpresa).toHaveBeenCalledWith({ db: true }, { retiradaId: 'r1', empresaId: 'e2', motivo: 'Códigos da sacola trocados' }, GESTOR);
    expect(mocks.revalidar).toHaveBeenCalledWith('/fluxo', 'layout');

    mocks.mudarEmpresa.mockRejectedValue(new ErroRetirada('A retirada já é da empresa GENERAL.'));
    expect(await mudarEmpresaRetiradaAcao('r1', 'RF-000013', { erros: [] }, dados)).toEqual({ erros: ['A retirada já é da empresa GENERAL.'] });
  });
});
