// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TRAVA_TOQUE_DUPLO_MS } from '@/components/venda/useTravaToqueDuplo';

const mocks = vi.hoisted(() => ({ procurar: vi.fn() }));
vi.mock('../acoes', () => ({ procurarEmpresaPeloPedidoAcao: mocks.procurar }));
vi.mock('@/components/conferencia/LeitorCodigo', () => ({ LeitorCodigo: () => null }));

import { EmpresaDaRetirada } from './EmpresaDaRetirada';

const GENERAL = { id: '11111111-1111-4111-8111-111111111111', nome: 'GENERAL', codigoSacola: 'IDMS' };
const IDMSHOP = { id: '22222222-2222-4222-8222-222222222222', nome: 'IDMSHOP', codigoSacola: 'JK' };
const HOW = { id: '33333333-3333-4333-8333-333333333333', nome: 'HOW', codigoSacola: null };
const acao = vi.fn();

function passarTrava() {
  act(() => vi.advanceTimersByTime(TRAVA_TOQUE_DUPLO_MS));
}

function tocar(nome: string) {
  passarTrava();
  fireEvent.click(screen.getByRole('button', { name: nome }));
}

function escolhida(): string {
  return screen.getByTestId('empresa-da-retirada-escolhida').textContent ?? '';
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['performance'] });
  mocks.procurar.mockReset();
  acao.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('EmpresaDaRetirada (extra, 11/12): a empresa da retirada nova, antes de abrir', () => {
  it('"Tem etiqueta amarela": o pedido acha a dona; "Empresa: GENERAL" e "Abrir retirada na GENERAL" com a empresa no formulário', async () => {
    mocks.procurar.mockResolvedValue({ tipo: 'achada', pedido: '2000019276477104', empresa: GENERAL });
    render(<EmpresaDaRetirada etiqueta="48755572973" empresas={[GENERAL, IDMSHOP, HOW]} acao={acao} estado={{ erro: null }} pendente={false} />);
    expect(screen.queryByRole('button', { name: /^Abrir retirada/ })).toBeNull();
    tocar('Tem etiqueta amarela');
    fireEvent.change(screen.getByLabelText('ID do pedido (etiqueta amarela)'), { target: { value: '#2000019276477104' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Procurar a empresa' })));
    expect(mocks.procurar).toHaveBeenCalledWith('2000019276477104');
    expect(escolhida()).toContain('Empresa:GENERAL');
    expect(escolhida()).toContain('sacola IDMS');
    const form = screen.getByRole('button', { name: 'Abrir retirada na GENERAL' }).closest('form')!;
    expect(Object.fromEntries(new FormData(form).entries())).toEqual({ codigoEtiqueta: '48755572973', empresaId: GENERAL.id });
  });

  it('o número do QR (triage) não vai ao servidor: a tela pede o ID do pedido', () => {
    render(<EmpresaDaRetirada etiqueta="FULL1" empresas={[GENERAL, IDMSHOP]} acao={acao} estado={{ erro: null }} pendente={false} />);
    tocar('Tem etiqueta amarela');
    fireEvent.change(screen.getByLabelText('ID do pedido (etiqueta amarela)'), { target: { value: '1000087064940' } });
    fireEvent.click(screen.getByRole('button', { name: 'Procurar a empresa' }));
    expect(mocks.procurar).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('Esse é o número do triage (o do QR). Digite o ID do pedido, o número que começa com 2000.');
  });

  it('nenhuma dona (ou o ML fora do ar): a mensagem e o caminho do código da sacola', async () => {
    mocks.procurar.mockResolvedValue({ tipo: 'sem_empresa', mensagem: 'Este pedido não é de nenhuma empresa que você acessa.' });
    render(<EmpresaDaRetirada etiqueta="FULL1" empresas={[GENERAL, IDMSHOP]} acao={acao} estado={{ erro: null }} pendente={false} />);
    tocar('Tem etiqueta amarela');
    fireEvent.change(screen.getByLabelText('ID do pedido (etiqueta amarela)'), { target: { value: '2000019276477104' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Procurar a empresa' })));
    const alerta = screen.getByRole('alert');
    expect(alerta.textContent).toContain('Este pedido não é de nenhuma empresa que você acessa.');
    fireEvent.click(within(alerta).getByRole('button', { name: 'Escolher pelo código da sacola' }));
    expect(screen.getByRole('group', { name: 'Qual código está escrito na sacola?' })).toBeTruthy();
  });

  it('"Sem etiqueta amarela": um botão por código; "Sem código escrito" vale a única empresa sem código', () => {
    render(<EmpresaDaRetirada etiqueta="FULL1" empresas={[GENERAL, IDMSHOP, HOW]} acao={acao} estado={{ erro: null }} pendente={false} />);
    tocar('Sem etiqueta amarela');
    const grupo = screen.getByRole('group', { name: 'Qual código está escrito na sacola?' });
    expect(within(grupo).getAllByRole('button').map((b) => b.textContent)).toEqual(['IDMS', 'JK', 'Sem código escrito', 'Voltar']);
    tocar('IDMS');
    expect(escolhida()).toContain('GENERAL');
    expect(screen.getByRole('button', { name: 'Abrir retirada na GENERAL' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Escolher outra empresa' }));
    tocar('Sem etiqueta amarela');
    tocar('Sem código escrito');
    expect(screen.getByRole('button', { name: 'Abrir retirada na HOW' })).toBeTruthy();
  });

  it('nenhuma empresa com código: a lista simples das empresas (nunca a ativa sozinha)', () => {
    const semCodigo = [
      { ...GENERAL, codigoSacola: null },
      { ...IDMSHOP, codigoSacola: null },
    ];
    render(<EmpresaDaRetirada etiqueta="FULL1" empresas={semCodigo} acao={acao} estado={{ erro: null }} pendente={false} />);
    tocar('Sem etiqueta amarela');
    const grupo = screen.getByRole('group', { name: 'Escolha a empresa da retirada' });
    expect(within(grupo).getAllByRole('button').map((b) => b.textContent)).toEqual(['GENERAL', 'IDMSHOP', 'Voltar']);
    tocar('IDMSHOP');
    expect(screen.getByRole('button', { name: 'Abrir retirada na IDMSHOP' })).toBeTruthy();
  });

  it('uma empresa só: já vem escolhida, sem "Escolher outra"; o erro do servidor aparece', () => {
    render(<EmpresaDaRetirada etiqueta="FULL1" empresas={[HOW]} acao={acao} estado={{ erro: 'Código da etiqueta longo demais.' }} pendente={false} />);
    expect(escolhida()).toContain('HOW');
    expect(screen.queryByRole('button', { name: 'Escolher outra empresa' })).toBeNull();
    expect(screen.getByRole('alert').textContent).toBe('Código da etiqueta longo demais.');
  });
});
