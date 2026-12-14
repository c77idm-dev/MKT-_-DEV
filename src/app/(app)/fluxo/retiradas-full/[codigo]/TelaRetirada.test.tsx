// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RegistroEnvio } from '@/components/midia/filaEnvios';
import type { ItemRetiradaVista } from '@/modules/retiradas/consultas';

const fila = vi.hoisted(() => ({ envios: [] as unknown[], descartar: vi.fn<(id: string) => Promise<void>>(async () => undefined), ordem: [] as string[] }));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/components/conferencia/LeitorCodigo', () => ({ LeitorCodigo: () => null }));
vi.mock('@/components/midia/useFilaEnvios', () => ({
  useFilaEnvios: () => ({ envios: fila.envios, concluidos: [], adicionar: vi.fn(), tentarDeNovo: vi.fn(), descartar: fila.descartar }),
}));

import { TelaRetirada, type AcoesRetirada } from './TelaRetirada';

const RETIRADA = { id: 'r1', codigo: 'RF-000001', codigoEtiqueta: 'FULL123' };

function item(p: Partial<ItemRetiradaVista> = {}): ItemRetiradaVista {
  return { id: 'i1', produtoId: 'p1', sku: 'SKU1', descricao: 'Fone Bluetooth', eanLido: '789', quantidade: 1, semCadastro: false, destino: null, motivo: null, observacao: null, pedidoMl: null, ...p };
}

function acoesDe(parcial: Partial<AcoesRetirada> = {}): AcoesRetirada {
  return {
    bipar: vi.fn(async () => ({ ok: true as const, itens: [item()] })),
    quantidade: vi.fn(async () => ({ ok: true as const, itens: [item()] })),
    remover: vi.fn(async () => ({ ok: true as const, itens: [] })),
    concluir: vi.fn(async () => ({ ok: true as const, itens: [] })),
    destino: vi.fn(async () => ({ ok: true as const, itens: [item({ destino: 'BOM' })] })),
    dividir: vi.fn(async () => ({ ok: true as const, itens: [item()] })),
    juntar: vi.fn(async () => ({ ok: true as const, itens: [item()] })),
    etiquetaAmarela: { procurar: vi.fn(), darChegada: vi.fn(), criarEDarChegada: vi.fn() },
    ...parcial,
  };
}

afterEach(() => {
  cleanup();
  fila.envios = [];
  fila.ordem.length = 0;
  fila.descartar.mockClear();
});

function envio(p: Partial<RegistroEnvio>): RegistroEnvio {
  return { idCliente: 'c1', devolucaoId: 'r1', retirada: true, itemId: null, tipo: 'FOTO_1_ETIQUETA', estado: 'pendente', tentativas: 0, progresso: 0, criadoEm: 1, arquivo: new Blob(['x']), ...p } as RegistroEnvio;
}

describe('TelaRetirada (melhoria 3)', () => {
  it('remover o item descarta antes as fotos dele que estão na fila do aparelho (senão ficariam presas com erro 400)', async () => {
    fila.envios = [
      envio({ idCliente: 'foto-item-1', itemId: 'i1', tipo: 'FOTO_3_PRODUTO', estado: 'erro' }),
      envio({ idCliente: 'foto-item-2', itemId: 'i1', tipo: 'FOTO_3_PRODUTO', estado: 'pendente' }),
      envio({ idCliente: 'foto-outro', itemId: 'i9', tipo: 'FOTO_3_PRODUTO' }),
      envio({ idCliente: 'foto-etiqueta', itemId: null }),
    ];
    fila.descartar.mockImplementation(async (id: string) => void fila.ordem.push(`descartar:${id}`));
    const remover = vi.fn(async () => {
      fila.ordem.push('remover');
      return { ok: true as const, itens: [] };
    });
    render(<TelaRetirada retirada={RETIRADA} itensIniciais={[item()]} evidencias={[]} acoes={acoesDe({ remover })} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remover Fone Bluetooth' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Toque de novo para remover Fone Bluetooth' })));
    expect(fila.ordem).toEqual(['descartar:foto-item-1', 'descartar:foto-item-2', 'remover']);
  });

  it('Concluir espera as fotos dos itens que ainda estão subindo (depois de conferida, o servidor recusaria com 409)', async () => {
    fila.envios = [envio({ idCliente: 'foto-item', itemId: 'i1', tipo: 'FOTO_3_PRODUTO', estado: 'enviando' })];
    const acoes = acoesDe();
    const evidencias = [{ id: 'e1', tipo: 'FOTO_1_ETIQUETA' as const, itemId: null, situacao: 'PRONTA' as const, url: null, erro: null }];
    render(<TelaRetirada retirada={RETIRADA} itensIniciais={[item({ destino: 'BOM' })]} evidencias={evidencias} acoes={acoes} />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Concluir retirada' })));
    expect(screen.getByRole('alert').textContent).toBe('Espere as fotos dos itens terminarem de enviar.');
    expect(acoes.concluir).not.toHaveBeenCalled();
  });

  it('Concluir descarta as fotos de item que o servidor recusou de vez (ficariam presas no aparelho)', async () => {
    fila.envios = [envio({ idCliente: 'recusada', itemId: 'i1', tipo: 'FOTO_3_PRODUTO', estado: 'erro' })];
    const acoes = acoesDe();
    const evidencias = [{ id: 'e1', tipo: 'FOTO_1_ETIQUETA' as const, itemId: null, situacao: 'PRONTA' as const, url: null, erro: null }];
    render(<TelaRetirada retirada={RETIRADA} itensIniciais={[item({ destino: 'BOM' })]} evidencias={evidencias} acoes={acoes} />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Concluir retirada' })));
    expect(acoes.concluir).toHaveBeenCalledWith('r1');
    expect(fila.descartar).toHaveBeenCalledWith('recusada');
  });

  it('(extra, 11/12) avisa o que é a retirada, sem dizer que não é devolução', () => {
    render(<TelaRetirada retirada={RETIRADA} itensIniciais={[]} evidencias={[]} acoes={acoesDe()} />);
    expect(screen.getByText('Retirada do Full: produtos voltando do armazém do Mercado Livre (pode incluir devoluções de clientes). Não tem reclamação nem NF de devolução. Confira os itens e guarde no estoque.')).toBeTruthy();
  });

  it('Concluir sem foto nem item mostra as pendências em alerta, com o foco nelas, sem chamar o servidor', async () => {
    const acoes = acoesDe();
    render(<TelaRetirada retirada={RETIRADA} itensIniciais={[]} evidencias={[]} acoes={acoes} />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Concluir retirada' })));
    const alerta = screen.getByRole('alert');
    expect(alerta.textContent).toContain('Tire a foto da etiqueta.');
    expect(alerta.textContent).toContain('Bipe pelo menos 1 produto.');
    expect(document.activeElement).toBe(alerta);
    expect(acoes.concluir).not.toHaveBeenCalled();
  });

  it('(extra, E27; decisão do usuário de 24/11) só com a chegada de uma devolução pela etiqueta amarela, Concluir chama o servidor', async () => {
    const acoes = acoesDe();
    const evidencias = [{ id: 'e1', tipo: 'FOTO_1_ETIQUETA' as const, itemId: null, situacao: 'PRONTA' as const, url: null, erro: null }];
    render(<TelaRetirada retirada={RETIRADA} itensIniciais={[]} chegadasEtiquetaAmarelaIniciais={1} evidencias={evidencias} acoes={acoes} />);
    expect(screen.getByText('0 itens · 1 devolução pela etiqueta amarela (extra) · RF-000001')).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Concluir retirada' })));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(acoes.concluir).toHaveBeenCalledWith('r1');
  });

  it('EAN sem cadastro pede a descrição curta e inclui o item com o selo "sem cadastro"', async () => {
    const bipar = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, itens: [], pedirDescricao: '555' })
      .mockResolvedValueOnce({ ok: true, itens: [item({ id: 'i2', produtoId: null, sku: null, descricao: 'Cabo USB-C', eanLido: '555', semCadastro: true })] });
    render(<TelaRetirada retirada={RETIRADA} itensIniciais={[]} evidencias={[]} acoes={acoesDe({ bipar })} />);
    fireEvent.change(screen.getByLabelText('EAN do produto'), { target: { value: '555' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Somar' })));
    expect(bipar).toHaveBeenCalledWith('r1', '555', null);
    fireEvent.change(screen.getByLabelText('Descrição curta'), { target: { value: 'Cabo USB-C' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Incluir sem cadastro' })));
    expect(bipar).toHaveBeenLastCalledWith('r1', '555', 'Cabo USB-C');
    expect(screen.getByText('sem cadastro')).toBeTruthy();
    expect(screen.queryByLabelText('Descrição curta')).toBeNull();
  });

  it('Remover pede o segundo toque antes de tirar o item', async () => {
    const acoes = acoesDe();
    render(<TelaRetirada retirada={RETIRADA} itensIniciais={[item()]} evidencias={[]} acoes={acoes} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remover Fone Bluetooth' }));
    expect(acoes.remover).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Toque de novo para remover Fone Bluetooth' })));
    expect(acoes.remover).toHaveBeenCalledWith('r1', 'i1');
  });

  it('o − fica desabilitado com 1 e o + chama o servidor', async () => {
    const acoes = acoesDe();
    render(<TelaRetirada retirada={RETIRADA} itensIniciais={[item()]} evidencias={[]} acoes={acoes} />);
    expect((screen.getByRole('button', { name: 'Diminuir Fone Bluetooth' }) as HTMLButtonElement).disabled).toBe(true);
    // A quantidade é lida como "Quantidade: 1" por texto escondido (sem aria-label num span, que o leitor de tela ignora).
    const rotulo = screen.getByText('Quantidade:');
    expect(rotulo.className).toContain('sr-only');
    expect(rotulo.parentElement?.textContent).toBe('Quantidade: 1');
    expect(rotulo.parentElement?.hasAttribute('aria-label')).toBe(false);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Aumentar Fone Bluetooth' })));
    expect(acoes.quantidade).toHaveBeenCalledWith('r1', 'i1', 1);
  });

  describe('(extra, E30) o destino de cada item', () => {
    const FOTO = [{ id: 'e1', tipo: 'FOTO_1_ETIQUETA' as const, itemId: null, situacao: 'PRONTA' as const, url: null, erro: null }];

    it('Estoque Bom salva ao escolher, sem motivo', async () => {
      const acoes = acoesDe();
      render(<TelaRetirada retirada={RETIRADA} itensIniciais={[item()]} evidencias={[]} acoes={acoes} />);
      await act(async () => fireEvent.click(screen.getByRole('radio', { name: 'Estoque Bom' })));
      expect(acoes.destino).toHaveBeenCalledWith('r1', 'i1', { destino: 'BOM', motivo: null, observacao: '' });
    });

    it('Estoque Problema pede o motivo e só salva com ele; a observação vai junto', async () => {
      const acoes = acoesDe();
      render(<TelaRetirada retirada={RETIRADA} itensIniciais={[item()]} evidencias={[]} acoes={acoes} />);
      await act(async () => fireEvent.click(screen.getByRole('radio', { name: 'Estoque Problema' })));
      expect(acoes.destino).not.toHaveBeenCalled();
      fireEvent.change(screen.getByLabelText('Observação (opcional)'), { target: { value: 'caixa rasgada' } });
      await act(async () => fireEvent.change(screen.getByLabelText('Motivo do problema'), { target: { value: 'AVARIADO' } }));
      expect(acoes.destino).toHaveBeenCalledWith('r1', 'i1', { destino: 'PROBLEMA', motivo: 'AVARIADO', observacao: 'caixa rasgada' });
    });

    it('Concluir com item sem destino, ou Problema sem motivo, avisa e não chama o servidor', async () => {
      const acoes = acoesDe();
      render(<TelaRetirada retirada={RETIRADA} itensIniciais={[item()]} evidencias={FOTO} acoes={acoes} />);
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Concluir retirada' })));
      expect(screen.getByRole('alert').textContent).toBe('Escolha o destino do item que falta: Estoque Bom ou Estoque Problema.');
      await act(async () => fireEvent.click(screen.getByRole('radio', { name: 'Estoque Problema' })));
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Concluir retirada' })));
      expect(screen.getByRole('alert').textContent).toBe('Escolha o motivo do Estoque Problema.');
      expect(acoes.concluir).not.toHaveBeenCalled();
    });

    it('enquanto o destino salva, o Concluir continua habilitado (o toque nele tira o foco da observação, que salva)', async () => {
      const acoes = acoesDe({ destino: vi.fn(() => new Promise<never>(() => undefined)) });
      render(<TelaRetirada retirada={RETIRADA} itensIniciais={[item()]} evidencias={[]} acoes={acoes} />);
      await act(async () => fireEvent.click(screen.getByRole('radio', { name: 'Estoque Bom' })));
      expect(acoes.destino).toHaveBeenCalled();
      expect((screen.getByRole('button', { name: 'Concluir retirada' }) as HTMLButtonElement).disabled).toBe(false);
    });

    it('o destino já salvo vem marcado, e Concluir passa', async () => {
      const acoes = acoesDe();
      render(<TelaRetirada retirada={RETIRADA} itensIniciais={[item({ destino: 'PROBLEMA', motivo: 'USADO', observacao: 'riscado' })]} evidencias={FOTO} acoes={acoes} />);
      expect((screen.getByRole('radio', { name: 'Estoque Problema' }) as HTMLInputElement).checked).toBe(true);
      expect((screen.getByLabelText('Motivo do problema') as HTMLSelectElement).value).toBe('USADO');
      expect((screen.getByLabelText('Observação (opcional)') as HTMLTextAreaElement).value).toBe('riscado');
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Concluir retirada' })));
      expect(acoes.concluir).toHaveBeenCalledWith('r1');
    });
  });

  describe('(extra, E30) dividir e juntar', () => {
    it('só o item com 2 ou mais unidades tem "Dividir este item"; o formulário pede quantidade e motivo e chama o servidor', async () => {
      const acoes = acoesDe();
      const { unmount } = render(<TelaRetirada retirada={RETIRADA} itensIniciais={[item()]} evidencias={[]} acoes={acoes} />);
      expect(screen.queryByRole('button', { name: 'Dividir este item' })).toBeNull();
      unmount();
      render(<TelaRetirada retirada={RETIRADA} itensIniciais={[item({ quantidade: 5 })]} evidencias={[]} acoes={acoes} />);
      fireEvent.click(screen.getByRole('button', { name: 'Dividir este item' }));
      const dividir = screen.getByRole('button', { name: /^Dividir$/ }) as HTMLButtonElement;
      expect(dividir.disabled).toBe(true);
      fireEvent.change(screen.getByLabelText(/Quantas unidades vão para o Estoque Problema/), { target: { value: '1' } });
      fireEvent.change(screen.getByLabelText('Motivo do problema'), { target: { value: 'AVARIADO' } });
      fireEvent.change(screen.getAllByLabelText('Observação (opcional)')[0], { target: { value: 'rasgada' } });
      await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Dividir$/ })));
      expect(acoes.dividir).toHaveBeenCalledWith('r1', 'i1', { quantidade: 1, motivo: 'AVARIADO', observacao: 'rasgada' });
    });

    it('quantidade fora de 1 até quantidade − 1 não habilita o Dividir', () => {
      render(<TelaRetirada retirada={RETIRADA} itensIniciais={[item({ quantidade: 5 })]} evidencias={[]} acoes={acoesDe()} />);
      fireEvent.click(screen.getByRole('button', { name: 'Dividir este item' }));
      fireEvent.change(screen.getByLabelText('Motivo do problema'), { target: { value: 'USADO' } });
      for (const v of ['0', '5', '2.5', '']) {
        fireEvent.change(screen.getByLabelText(/Quantas unidades vão para o Estoque Problema/), { target: { value: v } });
        expect((screen.getByRole('button', { name: /^Dividir$/ }) as HTMLButtonElement).disabled, v).toBe(true);
      }
    });

    it('"Juntar de volta" aparece nas duas linhas do mesmo produto e chama o servidor', async () => {
      const acoes = acoesDe();
      const linhas = [item({ id: 'a', quantidade: 4 }), item({ id: 'b', quantidade: 1, destino: 'PROBLEMA', motivo: 'USADO' })];
      render(<TelaRetirada retirada={RETIRADA} itensIniciais={linhas} evidencias={[]} acoes={acoes} />);
      const botoes = screen.getAllByRole('button', { name: 'Juntar de volta' });
      expect(botoes).toHaveLength(2);
      await act(async () => fireEvent.click(botoes[1]));
      expect(acoes.juntar).toHaveBeenCalledWith('r1', 'b');
    });
  });
});
