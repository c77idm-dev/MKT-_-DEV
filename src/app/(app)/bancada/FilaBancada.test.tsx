// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TRAVA_TOQUE_DUPLO_MS } from '@/components/venda/useTravaToqueDuplo';
import type { CartaoFila, CartaoRetiradaFila, FilaBancada as Fila } from '@/modules/bancada/fila';

const mocks = vi.hoisted(() => ({ abrirConferencia: vi.fn() }));
vi.mock('../fluxo/conferencia/acoes', () => ({ abrirConferenciaAcao: mocks.abrirConferencia }));

import { FilaBancada } from './FilaBancada';

function cartao(codigo: string, mudancas: Partial<CartaoFila> = {}): CartaoFila {
  return {
    id: `id-${codigo}`,
    codigo,
    titulo: `Produto ${codigo}`,
    chegouEm: new Date('2026-11-27T13:30:00Z'),
    urgenteML: false,
    naoIdentificada: false,
    foto: null,
    selos: [],
    ...mudancas,
  };
}

const VAZIA: Fila = { esperando: [], totalEsperando: 0, continuar: [], aguardandoGestor: [], paraGuardar: [], retiradas: [] };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['performance'] });
  mocks.abrirConferencia.mockReset().mockResolvedValue({ erros: [] });
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('FilaBancada (E29)', () => {
  it('"Esperando conferência (N)": cada devolução com "Conferir", que abre a conferência dela', async () => {
    render(
      <FilaBancada
        fila={{
          ...VAZIA,
          esperando: [cartao('DEV-000002', { urgenteML: true, selos: [{ texto: 'Urgente', tom: 'erro' }] }), cartao('DEV-000001')],
          totalEsperando: 2,
        }}
      />,
    );
    const secao = screen.getByRole('region', { name: 'Esperando conferência (2)' });
    const itens = within(secao).getAllByRole('listitem');
    expect(itens.map((i) => within(i).getByRole('link', { name: /^DEV-/ }).textContent)).toEqual(['DEV-000002', 'DEV-000001']);
    expect(within(itens[0]).getByText('Urgente')).toBeTruthy();
    expect(within(itens[0]).getByText('Produto DEV-000002')).toBeTruthy();
    expect(within(itens[0]).getByRole('link', { name: 'DEV-000002' }).getAttribute('href')).toBe('/fluxo/devolucoes/DEV-000002');
    const conferir = within(itens[1]).getByRole('button', { name: 'Conferir DEV-000001' });
    act(() => vi.advanceTimersByTime(TRAVA_TOQUE_DUPLO_MS));
    await act(async () => fireEvent.click(conferir));
    expect(Object.fromEntries((mocks.abrirConferencia.mock.calls[0][1] as FormData).entries())).toEqual({ codigo: 'DEV-000001' });
  });

  it('as conferências da pessoa aparecem primeiro, com "Continuar" para a tela da conferência', () => {
    render(<FilaBancada fila={{ ...VAZIA, continuar: [cartao('DEV-000005')], esperando: [cartao('DEV-000001')], totalEsperando: 1 }} />);
    const secao = screen.getByRole('region', { name: 'Esperando conferência (1)' });
    const itens = within(secao).getAllByRole('listitem');
    const continuar = within(itens[0]).getByRole('link', { name: 'Continuar DEV-000005' });
    expect(continuar.getAttribute('href')).toBe('/fluxo/devolucoes/DEV-000005/conferencia');
    expect(within(itens[0]).getByText('Em conferência com você')).toBeTruthy();
    expect(within(itens[1]).getByRole('button', { name: 'Conferir DEV-000001' })).toBeTruthy();
  });

  it('a não identificada não tem "Conferir": espera o Gestor', () => {
    render(<FilaBancada fila={{ ...VAZIA, esperando: [cartao('DEV-000009', { naoIdentificada: true, titulo: 'Pacote não identificado' })], totalEsperando: 1 }} />);
    const item = within(screen.getByRole('region', { name: 'Esperando conferência (1)' })).getByRole('listitem');
    expect(within(item).queryByRole('button')).toBeNull();
    expect(item.textContent).toContain('O Gestor liga ao pedido antes da conferência.');
  });

  it('mostra quantas ficaram de fora quando a lista é longa', () => {
    render(<FilaBancada fila={{ ...VAZIA, esperando: [cartao('DEV-000001')], totalEsperando: 51 }} />);
    expect(screen.getByRole('region', { name: 'Esperando conferência (51)' }).textContent).toContain('Mostrando 1 de 51');
  });

  it('"Retirada do Full aberta": cada uma com "Continuar"', () => {
    render(
      <FilaBancada
        fila={{ ...VAZIA, retiradas: [{ id: 'r1', codigo: 'RF-000003', codigoEtiqueta: '48609944489', abertaEm: new Date('2026-11-27T13:00:00Z'), correcaoPedida: null }] }}
      />,
    );
    const secao = screen.getByRole('region', { name: 'Retirada do Full aberta' });
    expect(secao.textContent).toContain('48609944489');
    expect(within(secao).getByRole('link', { name: 'Continuar RF-000003' }).getAttribute('href')).toBe('/fluxo/retiradas-full/RF-000003');
  });

  it('cada lista vazia tem um texto curto', () => {
    render(<FilaBancada fila={VAZIA} />);
    expect(screen.getByRole('region', { name: 'Esperando conferência (0)' }).textContent).toContain('Nenhuma devolução esperando conferência.');
    expect(screen.getByRole('region', { name: 'Retirada do Full aberta' }).textContent).toContain('Nenhuma retirada do Full aberta.');
  });
});

describe('FilaBancada: fluxo novo (E34)', () => {
  it('"Continuar" mostra as fotos tiradas; a correção pedida pelo Gestor tem o motivo e "Corrigir"', () => {
    render(
      <FilaBancada
        fila={{
          ...VAZIA,
          continuar: [
            cartao('DEV-000010', { fotosV2: 7, correcaoPedida: null }),
            cartao('DEV-000011', { fotosV2: 12, correcaoPedida: 'Etiqueta desfocada', semDono: true }),
          ],
        }}
      />,
    );
    const itens = within(screen.getByRole('region', { name: 'Esperando conferência (0)' })).getAllByRole('listitem');
    expect(itens[0].textContent).toContain('Fotos: 7 de 12');
    expect(within(itens[0]).getByRole('link', { name: 'Continuar DEV-000010' }).getAttribute('href')).toBe('/fluxo/devolucoes/DEV-000010/conferencia');
    expect(itens[1].textContent).toContain('O Gestor pediu: Etiqueta desfocada');
    expect(within(itens[1]).getByRole('button', { name: 'Corrigir DEV-000011' })).toBeTruthy();
  });

  it('"Aguardando o Gestor": quando foi enviada e "Ver e editar"', () => {
    render(<FilaBancada fila={{ ...VAZIA, aguardandoGestor: [{ ...cartao('DEV-000012'), enviadaEm: new Date('2026-12-03T12:12:00Z') }] }} />);
    const secao = screen.getByRole('region', { name: 'Aguardando o Gestor (1)' });
    expect(secao.textContent).toContain('Enviada em 03/12/2026 09:12');
    expect(within(secao).getByRole('link', { name: 'Ver e editar DEV-000012' }).getAttribute('href')).toBe('/fluxo/devolucoes/DEV-000012/conferencia');
    expect(secao.textContent).toContain('Ainda dá para editar as fotos e os dados enquanto o Gestor não decidiu (na Retirada do Full, só as fotos).');
  });

  it('"Para guardar": a decisão ("Problema", nunca "ruim"), a observação e o cartão vermelho da vencida', () => {
    const base = { decisaoVersao: 1, editada: false, analisadaEm: new Date('2026-12-02T13:00:00Z'), observacao: null };
    render(
      <FilaBancada
        fila={{
          ...VAZIA,
          paraGuardar: [
            { ...cartao('DEV-000013'), ...base, destino: 'PROBLEMA', vencida: true, observacao: 'Tela trincada' },
            { ...cartao('DEV-000014'), ...base, destino: 'BOM', vencida: false, editada: true },
          ],
        }}
      />,
    );
    const itens = within(screen.getByRole('region', { name: 'Para guardar (2)' })).getAllByRole('listitem');
    expect(itens[0].textContent).toContain('Estoque Problema');
    expect(itens[0].textContent).toContain('Guardar hoje: passou do dia da decisão');
    expect(itens[0].textContent).toContain('Obs. do Gestor: Tela trincada');
    expect(itens[0].getAttribute('data-vencida')).toBe('sim');
    expect(itens[0].className).toContain('border-erro');
    expect(itens[1].textContent).toContain('Estoque Bom');
    expect(itens[1].textContent).toContain('Editada: aguarde o Gestor');
    expect(itens[1].getAttribute('data-vencida')).toBeNull();
    expect(within(itens[1]).getByRole('link', { name: 'Guardar DEV-000014' }).getAttribute('href')).toBe('/fluxo/devolucoes/DEV-000014/conferencia');
    expect(document.body.textContent?.toLowerCase()).not.toContain('ruim');
  });
});

describe('FilaBancada: retirada do Full do fluxo novo (E35, D12)', () => {
  const retirada = (codigo: string, mudancas: Partial<CartaoRetiradaFila> = {}): CartaoRetiradaFila => ({
    tipo: 'RETIRADA',
    id: `id-${codigo}`,
    codigo,
    codigoEtiqueta: '48609944489',
    itens: 3,
    enviadaEm: new Date('2026-12-03T12:12:00Z'),
    analisadaEm: null,
    decisao: null,
    observacao: null,
    decisaoVersao: 0,
    editada: false,
    vencida: false,
    ...mudancas,
  });

  it('"Aguardando o Gestor": o selo "Retirada do Full", o código RF, os itens e "Ver e refazer fotos"', () => {
    render(<FilaBancada fila={{ ...VAZIA, aguardandoGestor: [retirada('RF-000020'), { ...cartao('DEV-000012'), enviadaEm: null }] }} />);
    const itens = within(screen.getByRole('region', { name: 'Aguardando o Gestor (2)' })).getAllByRole('listitem');
    expect(itens[0].textContent).toContain('Retirada do Full');
    expect(itens[0].textContent).toContain('3 itens');
    expect(itens[0].textContent).toContain('Enviada em 03/12/2026 09:12');
    expect(within(itens[0]).getByRole('link', { name: 'RF-000020' }).getAttribute('href')).toBe('/fluxo/retiradas-full/RF-000020');
    expect(within(itens[0]).getByRole('link', { name: 'Ver e refazer fotos RF-000020' }).getAttribute('href')).toBe('/fluxo/retiradas-full/RF-000020');
    expect(within(itens[0]).queryByRole('link', { name: /^Guardar/ })).toBeNull();
    expect(itens[1].textContent).not.toContain('Retirada do Full');
  });

  it('"Para guardar": a decisão (Bom, Problema ou mista), o vermelho de quem passou do dia e "Guardar"', () => {
    const decidida = { analisadaEm: new Date('2026-12-02T13:00:00Z'), decisaoVersao: 1 };
    render(
      <FilaBancada
        fila={{
          ...VAZIA,
          paraGuardar: [
            retirada('RF-000021', { ...decidida, decisao: 'MISTA', vencida: true, observacao: 'Uma com caixa amassada' }),
            retirada('RF-000022', { ...decidida, decisao: 'BOM', itens: 1, editada: true }),
          ],
        }}
      />,
    );
    const itens = within(screen.getByRole('region', { name: 'Para guardar (2)' })).getAllByRole('listitem');
    expect(itens[0].textContent).toContain('Mista (Bom e Problema)');
    expect(itens[0].textContent).toContain('Guardar hoje: passou do dia da decisão');
    expect(itens[0].textContent).toContain('Obs. do Gestor: Uma com caixa amassada');
    expect(itens[0].getAttribute('data-vencida')).toBe('sim');
    expect(itens[0].className).toContain('border-erro');
    expect(itens[1].textContent).toContain('1 item');
    expect(itens[1].textContent).toContain('Estoque Bom');
    expect(itens[1].textContent).toContain('Editada: aguarde o Gestor');
    expect(within(itens[1]).getByRole('link', { name: 'Guardar RF-000022' }).getAttribute('href')).toBe('/fluxo/retiradas-full/RF-000022');
    expect(within(itens[1]).getByRole('link', { name: 'Ver e refazer fotos RF-000022' })).toBeTruthy();
  });

  it('"Retirada do Full aberta" com a correção pedida pelo Gestor', () => {
    render(
      <FilaBancada
        fila={{
          ...VAZIA,
          retiradas: [{ id: 'r1', codigo: 'RF-000023', codigoEtiqueta: '1', abertaEm: new Date('2026-12-03T13:00:00Z'), correcaoPedida: 'Falta a foto do código' }],
        }}
      />,
    );
    const item = within(screen.getByRole('region', { name: 'Retirada do Full aberta' })).getByRole('listitem');
    expect(item.textContent).toContain('O Gestor pediu: Falta a foto do código');
    expect(item.className).toContain('border-atencao');
  });
});
