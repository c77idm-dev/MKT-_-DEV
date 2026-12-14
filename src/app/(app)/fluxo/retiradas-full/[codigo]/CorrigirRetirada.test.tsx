// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TRAVA_TOQUE_DUPLO_MS } from '@/components/venda/useTravaToqueDuplo';
import type { ItemRetiradaVista } from '@/modules/retiradas/consultas';
import type { Perfil } from '@/modules/auth/perfis';
import type { SituacaoRetirada } from '@/modules/retiradas/dominio';
import type { EstadoCorrigirRetirada } from './acoes';
import { CorrigirRetirada, type DadosMudarEmpresaRetirada } from './CorrigirRetirada';

beforeAll(() => {
  Element.prototype.scrollIntoView = () => undefined;
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['performance'] });
});
afterEach(() => {
  vi.useRealTimers();
});

const ITEM_BOM: ItemRetiradaVista = { id: 'i1', produtoId: 'p1', sku: 'SKU1', descricao: 'Fone', eanLido: '789', quantidade: 2, semCadastro: false, destino: 'BOM', motivo: null, observacao: null, pedidoMl: null };

function montar(situacao: SituacaoRetirada, perfil: Perfil = 'GESTOR', itens: ItemRetiradaVista[] = [], fluxoVersao?: number, empresas?: DadosMudarEmpresaRetirada) {
  const acoes = {
    reabrir: vi.fn(async (): Promise<EstadoCorrigirRetirada> => ({ erros: [] })),
    apagar: vi.fn(async (): Promise<EstadoCorrigirRetirada> => ({ erros: [] })),
    trocarDestino: vi.fn(async (): Promise<EstadoCorrigirRetirada> => ({ erros: [] })),
    mudarEmpresa: vi.fn(async (): Promise<EstadoCorrigirRetirada> => ({ erros: [] })),
    pedido: vi.fn(async (): Promise<EstadoCorrigirRetirada> => ({ erros: [] })),
  };
  const tela = render(
    <CorrigirRetirada codigo="RF-000007" situacao={situacao} perfil={perfil} itens={itens} acoes={acoes} fluxoVersao={fluxoVersao} empresas={empresas} />,
  );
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

describe('(E35) CorrigirRetirada no fluxo 2', () => {
  it('Reabrir também em Aguardando análise e Aguardando guardar, com o texto do fluxo 2; trocar destino continua só na Conferida', () => {
    for (const situacao of ['AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR'] as const) {
      const { unmount } = montar(situacao, 'GESTOR', [ITEM_BOM], 2);
      expect(screen.getByRole('button', { name: 'Reabrir a retirada' })).toBeTruthy();
      expect(screen.getByText(/depois, o Operador envia para o Gestor analisar de novo/)).toBeTruthy();
      expect(screen.queryByText(/A data da primeira conclusão fica na planilha/)).toBeNull();
      expect(screen.queryByText('Trocar o destino de um item')).toBeNull();
      unmount();
    }
    montar('AGUARDANDO_GUARDAR', 'GESTOR', [], 2);
    expect(screen.getByText(/a decisão do Gestor e o "Guardei" são desfeitos/)).toBeTruthy();
  });

  it('Conferida do fluxo 2: texto do fluxo 2 e o aviso da planilha; fluxo 1 mantém o texto de hoje', () => {
    const { unmount } = montar('CONFERIDA', 'GESTOR', [], 2);
    expect(screen.getByText(/O envio, a decisão do Gestor e o "Guardei" são desfeitos \(a foto do guardado sai\)/)).toBeTruthy();
    expect(screen.getByText(/A data da primeira conclusão fica na planilha/)).toBeTruthy();
    unmount();
    montar('CONFERIDA');
    expect(screen.getByText('Volta para Aberta, para corrigir os itens e as quantidades. Depois, conclua a retirada de novo.')).toBeTruthy();
  });
});

describe('CorrigirRetirada: mudar de empresa (extra, 11/12)', () => {
  const EMPRESAS: DadosMudarEmpresaRetirada = { atual: 'IDMSHOP', opcoes: [{ id: 'e2', nome: 'GENERAL' }] };

  it('mostra a empresa de hoje, pede a nova e o motivo; o botão diz para qual empresa e envia', async () => {
    const { acoes } = montar('AGUARDANDO_GUARDAR', 'GESTOR', [], 2, EMPRESAS);
    const form = screen.getByRole('form', { name: 'Mudar de empresa (extra)' });
    expect(form.textContent).toContain('Hoje: IDMSHOP');
    const botao = screen.getByRole('button', { name: 'Mudar de empresa' }) as HTMLButtonElement;
    expect(botao.disabled).toBe(true);
    expect((screen.getByLabelText('Motivo') as HTMLTextAreaElement).required).toBe(true);
    fireEvent.change(screen.getByLabelText('Nova empresa'), { target: { value: 'e2' } });
    fireEvent.change(screen.getByLabelText('Motivo'), { target: { value: 'Códigos da sacola trocados' } });
    fireEvent.submit(form);
    await vi.waitFor(() => expect(acoes.mudarEmpresa).toHaveBeenCalledTimes(1));
    const dados = acoes.mudarEmpresa.mock.calls[0] as unknown as [EstadoCorrigirRetirada, FormData];
    expect(dados[1].get('empresaId')).toBe('e2');
    expect(dados[1].get('motivo')).toBe('Códigos da sacola trocados');
  });

  it('aparece em qualquer situação; na Conferida avisa da planilha Volta ao armazém', () => {
    const { unmount } = montar('ABERTA', 'GESTOR', [], 2, EMPRESAS);
    expect(screen.getByRole('form', { name: 'Mudar de empresa (extra)' })).toBeTruthy();
    unmount();
    montar('CONFERIDA', 'GESTOR', [], 1, EMPRESAS);
    expect(screen.getByText(/os itens passam para a planilha Volta ao armazém da nova empresa/)).toBeTruthy();
  });

  it('sem outra empresa para escolher, ou para quem não é Gestor, não aparece', () => {
    const { unmount } = montar('AGUARDANDO_GUARDAR', 'GESTOR', [], 2, { atual: 'IDMSHOP', opcoes: [] });
    expect(screen.queryByRole('form', { name: 'Mudar de empresa (extra)' })).toBeNull();
    unmount();
    montar('AGUARDANDO_GUARDAR', 'FISCAL', [], 2, EMPRESAS);
    expect(screen.queryByText('Mudar de empresa (extra)')).toBeNull();
  });
});

describe('CorrigirRetirada: pedido da etiqueta amarela do item (extra, 14/12)', () => {
  const PEDIDO = '2000019276477104';
  const COM_PEDIDO: ItemRetiradaVista = { ...ITEM_BOM, pedidoMl: PEDIDO };

  it('o Gestor salva o pedido em qualquer situação do fluxo 2 (aqui, Aguardando guardar)', async () => {
    const { acoes } = montar('AGUARDANDO_GUARDAR', 'GESTOR', [ITEM_BOM], 2);
    const form = screen.getByRole('form', { name: /^Pedido da etiqueta amarela:\s*Fone \(2\)/ });
    expect(form.textContent).toContain('Agora: sem pedido');
    expect(screen.queryByRole('button', { name: /Tirar o pedido/ })).toBeNull();
    fireEvent.change(screen.getByLabelText('ID do pedido (etiqueta amarela)'), { target: { value: `#${PEDIDO}` } });
    fireEvent.click(screen.getByRole('button', { name: /Salvar pedido/ }));
    await vi.waitFor(() => expect(acoes.pedido).toHaveBeenCalledTimes(1));
    const dados = acoes.pedido.mock.calls[0] as unknown as [EstadoCorrigirRetirada, FormData];
    expect([dados[1].get('item'), dados[1].get('pedido'), dados[1].get('tirar')]).toEqual(['i1', `#${PEDIDO}`, '0']);
  });

  it('com pedido: mostra o de agora e "Tirar o pedido" envia a remoção', async () => {
    const { acoes } = montar('CONFERIDA', 'GESTOR', [COM_PEDIDO], 2);
    expect(screen.getByRole('form', { name: /^Pedido da etiqueta amarela:\s*Fone \(2\)/ }).textContent).toContain(`Agora: pedido ${PEDIDO}`);
    expect((screen.getByLabelText('ID do pedido (etiqueta amarela)') as HTMLInputElement).value).toBe(PEDIDO);
    fireEvent.click(screen.getByRole('button', { name: /Tirar o pedido/ }));
    await vi.waitFor(() => expect(acoes.pedido).toHaveBeenCalledTimes(1));
    const dados = acoes.pedido.mock.calls[0] as unknown as [EstadoCorrigirRetirada, FormData];
    expect(dados[1].get('tirar')).toBe('1');
  });

  it('só no fluxo 2 e só para o Gestor', () => {
    const { unmount } = montar('CONFERIDA', 'GESTOR', [ITEM_BOM], 1);
    expect(screen.queryByText('Pedido da etiqueta amarela dos itens (extra)')).toBeNull();
    unmount();
    const { container } = montar('AGUARDANDO_GUARDAR', 'OPERADOR', [ITEM_BOM], 2);
    expect(container.innerHTML).toBe('');
  });
});
