// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TRAVA_TOQUE_DUPLO_MS } from '@/components/venda/useTravaToqueDuplo';
import type { ItemRetiradaVista } from '@/modules/retiradas/consultas';
import type { Perfil } from '@/modules/auth/perfis';
import type { SituacaoRetirada } from '@/modules/retiradas/dominio';
import type { EstadoCorrigirRetirada } from './acoes';
import { CorrigirRetirada } from './CorrigirRetirada';

beforeAll(() => {
  Element.prototype.scrollIntoView = () => undefined;
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['performance'] });
});
afterEach(() => {
  vi.useRealTimers();
});

const ITEM_BOM: ItemRetiradaVista = { id: 'i1', produtoId: 'p1', sku: 'SKU1', descricao: 'Fone', eanLido: '789', quantidade: 2, semCadastro: false, destino: 'BOM', motivo: null, observacao: null };

function montar(situacao: SituacaoRetirada, perfil: Perfil = 'GESTOR', itens: ItemRetiradaVista[] = []) {
  const acoes = {
    reabrir: vi.fn(async (): Promise<EstadoCorrigirRetirada> => ({ erros: [] })),
    apagar: vi.fn(async (): Promise<EstadoCorrigirRetirada> => ({ erros: [] })),
    trocarDestino: vi.fn(async (): Promise<EstadoCorrigirRetirada> => ({ erros: [] })),
  };
  const tela = render(<CorrigirRetirada codigo="RF-000007" situacao={situacao} perfil={perfil} itens={itens} acoes={acoes} />);
  return { acoes, ...tela };
}

describe('CorrigirRetirada: trocar o destino do item (E30, extra)', () => {
  it('só na Conferida: mostra o destino de agora, vem marcado o outro e pede a confirmação com o aviso da planilha', async () => {
    const { acoes, unmount } = montar('CONFERIDA', 'GESTOR', [ITEM_BOM]);
    expect(screen.getByText('Agora: Estoque Bom')).toBeTruthy();
    expect((screen.getByLabelText('Novo destino') as HTMLSelectElement).value).toBe('PROBLEMA');
    fireEvent.click(screen.getByRole('button', { name: 'Trocar destino' }));
    expect(screen.getByText(/O item passa para o Estoque Problema e sai da planilha Volta ao armazém/)).toBeTruthy();
    await new Promise((ok) => setTimeout(ok, 0));
    fireEvent.click(screen.getByRole('button', { name: 'Sim, trocar o destino' }));
    expect(acoes.trocarDestino).not.toHaveBeenCalled();
    vi.advanceTimersByTime(TRAVA_TOQUE_DUPLO_MS);
    // O Problema pede o motivo (campo obrigatório do formulário).
    expect((screen.getByLabelText('Motivo do Estoque Problema') as HTMLSelectElement).required).toBe(true);
    unmount();
    montar('ABERTA', 'GESTOR', [ITEM_BOM]);
    expect(screen.queryByText('Trocar o destino de um item')).toBeNull();
  });
});

describe('CorrigirRetirada: "Corrigir (Gestor) (extra)" na Retirada do Full (E29)', () => {
  it('só o Gestor vê a seção, recolhida', () => {
    for (const perfil of ['OPERADOR', 'FISCAL'] as const) {
      const { container, unmount } = montar('CONFERIDA', perfil);
      expect(container.innerHTML).toBe('');
      unmount();
    }
    const { container } = montar('CONFERIDA');
    const bloco = container.querySelector('details');
    expect(bloco?.open).toBe(false);
    expect(bloco?.querySelector('summary')?.textContent).toBe('Corrigir (Gestor) (extra)');
  });

  it('Reabrir só na Conferida; Apagar nas duas', () => {
    const { unmount } = montar('CONFERIDA');
    expect(screen.getByRole('button', { name: 'Reabrir a retirada' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Apagar retirada' })).toBeTruthy();
    unmount();
    montar('ABERTA');
    expect(screen.queryByRole('button', { name: 'Reabrir a retirada' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Apagar retirada' })).toBeTruthy();
  });

  it('reabrir: um toque', async () => {
    const { acoes } = montar('CONFERIDA');
    // (extra, revisão da E29) A data da primeira conclusão fica na planilha.
    expect(screen.getByText(/A data da primeira conclusão fica na planilha Volta ao armazém: o item que já estava lá não muda de data/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reabrir a retirada' }));
    await vi.waitFor(() => expect(acoes.reabrir).toHaveBeenCalledTimes(1));
  });

  it('apagar pede a confirmação, diz que as devoluções da etiqueta amarela não mudam, e vale o toque duplo', async () => {
    const { acoes } = montar('ABERTA');
    expect(screen.getByText(/As devoluções que chegaram pela etiqueta amarela nesta retirada não mudam/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Apagar retirada' }));
    expect(screen.getByText('Tem certeza? A RF-000007 sai da lista de Retiradas do Full e da planilha Volta ao armazém e vai para Apagadas.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Sim, apagar retirada' }));
    await new Promise((ok) => setTimeout(ok, 0));
    expect(acoes.apagar).not.toHaveBeenCalled();
    vi.advanceTimersByTime(TRAVA_TOQUE_DUPLO_MS);
    fireEvent.click(screen.getByRole('button', { name: 'Sim, apagar retirada' }));
    await vi.waitFor(() => expect(acoes.apagar).toHaveBeenCalledTimes(1));
  });
});
