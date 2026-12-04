import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  exigir: vi.fn(),
  revalidar: vi.fn(),
  decidir: vi.fn(),
  confirmar: vi.fn(),
  corrigir: vi.fn(),
}));
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidar }));
vi.mock('@/db', () => ({ obterDb: () => ({ db: true }) }));
vi.mock('@/modules/auth/servidor', () => ({ exigirPermissao: mocks.exigir }));
vi.mock('@/modules/analise/retiradas', () => ({
  decidirAnaliseRetirada: mocks.decidir,
  confirmarDecisaoRetiradaAposEdicao: mocks.confirmar,
  pedirCorrecaoRetirada: mocks.corrigir,
}));

import { ErroRetirada } from '@/modules/retiradas/erros';
import { confirmarDecisaoRetiradaAcao, decidirRetiradaAcao, pedirCorrecaoRetiradaAcao } from './acoes-retirada';

const GESTOR = { id: 'g1', perfil: 'GESTOR' };
const INICIAL = { erros: [], ok: null };
const ITEM = '11111111-1111-4111-8111-111111111111';

function form(campos: [string, string][]): FormData {
  const f = new FormData();
  for (const [k, v] of campos) f.append(k, v);
  return f;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.exigir.mockResolvedValue(GESTOR);
});

describe('ações da análise da retirada (E35)', () => {
  it('exigem analisar_devolucoes antes de ler o corpo; sem ela o serviço nem é chamado', async () => {
    mocks.exigir.mockRejectedValue(new Error('NEXT_NOT_FOUND'));
    await expect(decidirRetiradaAcao(INICIAL, form([['geral', 'BOM']]))).rejects.toThrow('NEXT_NOT_FOUND');
    await expect(confirmarDecisaoRetiradaAcao(INICIAL, form([]))).rejects.toThrow('NEXT_NOT_FOUND');
    await expect(pedirCorrecaoRetiradaAcao(INICIAL, form([]))).rejects.toThrow('NEXT_NOT_FOUND');
    expect(mocks.exigir.mock.calls.map((c) => c[0])).toEqual(['analisar_devolucoes', 'analisar_devolucoes', 'analisar_devolucoes']);
    expect(mocks.decidir).not.toHaveBeenCalled();
    expect(mocks.confirmar).not.toHaveBeenCalled();
    expect(mocks.corrigir).not.toHaveBeenCalled();
  });

  it('decidir: o geral, o ajuste por item (Problema leva o motivo) e a versão vista', async () => {
    const r = await decidirRetiradaAcao(
      INICIAL,
      form([
        ['retiradaId', 'r1'],
        ['dadosVersao', '3'],
        ['geral', 'BOM'],
        [`item:${ITEM}`, 'PROBLEMA'],
        [`motivo:${ITEM}`, 'USADO'],
        ['observacao', 'Ok'],
      ]),
    );
    expect(r.ok).toContain('Decisão salva');
    expect(mocks.decidir).toHaveBeenCalledWith(
      { db: true },
      {
        retiradaId: 'r1',
        dadosVersao: 3,
        geral: { destino: 'BOM', motivo: null },
        porItem: [{ itemId: ITEM, destino: 'PROBLEMA', motivo: 'USADO' }],
        observacao: 'Ok',
      },
      GESTOR,
    );
    expect(mocks.revalidar).toHaveBeenCalledWith('/fluxo', 'layout');
  });

  it('decidir sem escolha não chama o serviço; a recusa do serviço volta como erro', async () => {
    expect(await decidirRetiradaAcao(INICIAL, form([['retiradaId', 'r1']]))).toEqual({ erros: ['Escolha Estoque Bom ou Estoque Problema.'], ok: null });
    expect(mocks.decidir).not.toHaveBeenCalled();
    mocks.decidir.mockRejectedValue(new ErroRetirada('O Operador refez fotos desta retirada. Revise e decida de novo.'));
    expect(await decidirRetiradaAcao(INICIAL, form([['geral', 'BOM'], ['dadosVersao', 'x']]))).toEqual({
      erros: ['O Operador refez fotos desta retirada. Revise e decida de novo.'],
      ok: null,
    });
    expect(mocks.decidir.mock.calls[0][1]).toMatchObject({ dadosVersao: -1 });
  });

  it('pedir correção: "etiqueta" e "<item>:<tipo>"; tipo desconhecido recusado', async () => {
    const r = await pedirCorrecaoRetiradaAcao(
      INICIAL,
      form([
        ['retiradaId', 'r1'],
        ['motivo', 'Refazer'],
        ['fotosRecusadas', 'etiqueta'],
        ['fotosRecusadas', `${ITEM}:ETIQ_2`],
      ]),
    );
    expect(r.ok).toContain('Correção pedida');
    expect(mocks.corrigir).toHaveBeenCalledWith(
      { db: true },
      {
        retiradaId: 'r1',
        motivo: 'Refazer',
        fotosRecusadas: [
          { itemId: null, tipo: 'FOTO_1_ETIQUETA' },
          { itemId: ITEM, tipo: 'ETIQ_2' },
        ],
      },
      GESTOR,
    );
    expect(await pedirCorrecaoRetiradaAcao(INICIAL, form([['fotosRecusadas', `${ITEM}:XPTO`]]))).toEqual({ erros: ['Foto recusada inválida.'], ok: null });
  });

  it('confirmar (Manter a decisão) passa a versão vista', async () => {
    const r = await confirmarDecisaoRetiradaAcao(INICIAL, form([['retiradaId', 'r1'], ['dadosVersao', '2']]));
    expect(r.ok).toContain('Decisão mantida');
    expect(mocks.confirmar).toHaveBeenCalledWith({ db: true }, { retiradaId: 'r1', dadosVersao: 2 }, GESTOR);
  });
});
