// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EvidenciaServidor } from '@/components/conferencia/estadoSlot';
import type { RegistroEnvio } from '@/components/midia/filaEnvios';
import { FOTOS_DO_PACOTE_V2, type TipoEvidencia } from '@/modules/midia/dominio';
import type { ItemRetiradaVista } from '@/modules/retiradas/consultas';

const apoio = vi.hoisted(() => ({ envios: [] as unknown[], push: vi.fn(), refresh: vi.fn() }));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: apoio.push, refresh: apoio.refresh }) }));
vi.mock('@/components/conferencia/LeitorCodigo', () => ({ LeitorCodigo: () => null }));
vi.mock('@/components/midia/useFilaEnvios', () => ({
  useFilaEnvios: () => ({ envios: apoio.envios, concluidos: [], adicionar: vi.fn(), tentarDeNovo: vi.fn(), descartar: vi.fn(async () => undefined) }),
}));

import { TelaRetiradaV2, type AcoesRetiradaV2, type ModoRetiradaV2, type RetiradaOperadorV2 } from './TelaRetiradaV2';

const RETIRADA: RetiradaOperadorV2 = {
  id: 'r1',
  codigo: 'RF-000001',
  codigoEtiqueta: 'FULL123',
  dadosVersao: 1,
  decisaoVersao: 1,
  enviadaAnaliseEm: null,
  analisadaEm: null,
  analisadaPorNome: null,
  analiseObservacao: null,
  editadaAposDecisaoEm: null,
  correcaoPedidaMotivo: null,
  vencida: false,
};

function item(p: Partial<ItemRetiradaVista> = {}): ItemRetiradaVista {
  return { id: 'i1', produtoId: 'p1', sku: 'SKU1', descricao: 'Fone Bluetooth', eanLido: '789', quantidade: 2, semCadastro: false, destino: null, motivo: null, observacao: null, ...p };
}

let n = 0;
function foto(tipo: TipoEvidencia, itemId: string | null, situacao: EvidenciaServidor['situacao'] = 'PRONTA'): EvidenciaServidor {
  n += 1;
  return { id: `e${n}`, tipo, itemId, situacao, erro: null, url: null };
}
const todas = (itemId: string, menos: TipoEvidencia[] = []) => FOTOS_DO_PACOTE_V2.filter((t) => !menos.includes(t)).map((t) => foto(t, itemId));

function acoesDe(parcial: Partial<AcoesRetiradaV2> = {}): AcoesRetiradaV2 {
  const ok = async () => ({ ok: true as const, itens: [item()], semDefeito: [] });
  return {
    bipar: vi.fn(ok),
    quantidade: vi.fn(ok),
    remover: vi.fn(ok),
    separar: vi.fn(ok),
    juntar: vi.fn(ok),
    semDefeito: vi.fn(async () => ({ ok: true as const, itens: [item()], semDefeito: ['i1'] })),
    concluir: vi.fn(ok),
    enviar: vi.fn(async () => ({ ok: true as const, destino: '/bancada?enviada=RF-000001' })),
    guardar: vi.fn(async () => ({ ok: true as const, destino: '/bancada?guardada=RF-000001' })),
    etiquetaAmarela: { procurar: vi.fn(), darChegada: vi.fn(), criarEDarChegada: vi.fn() },
    ...parcial,
  };
}

function tela(p: { modo?: ModoRetiradaV2; retirada?: Partial<RetiradaOperadorV2>; itens?: ItemRetiradaVista[]; evidencias?: EvidenciaServidor[]; acoes?: AcoesRetiradaV2 } = {}) {
  const acoes = p.acoes ?? acoesDe();
  render(
    <TelaRetiradaV2
      modo={p.modo ?? 'aberta'}
      retirada={{ ...RETIRADA, ...p.retirada }}
      itensIniciais={p.itens ?? [item()]}
      semDefeitoInicial={[]}
      chegadasEtiquetaAmarelaIniciais={0}
      evidencias={p.evidencias ?? []}
      acoes={acoes}
    />,
  );
  return acoes;
}

function envio(p: Partial<RegistroEnvio>): RegistroEnvio {
  return { idCliente: 'c1', devolucaoId: 'r1', retirada: true, itemId: null, tipo: 'FOTO_1_ETIQUETA', estado: 'pendente', tentativas: 0, progresso: 0, criadoEm: 1, arquivo: new Blob(['x']), ...p } as RegistroEnvio;
}

afterEach(() => {
  cleanup();
  apoio.envios = [];
  apoio.push.mockClear();
  apoio.refresh.mockClear();
});

describe('TelaRetiradaV2: Aberta (E35, §9.1)', () => {
  it('cada item mostra "Fotos n de 12"; o "Enviar" fica desabilitado com a lista do que falta', () => {
    tela({ itens: [item(), item({ id: 'i2', sku: null, descricao: 'Capa' })], evidencias: [foto('FOTO_1_ETIQUETA', null), ...todas('i1', ['PROD_DEFEITO'])] });
    expect(screen.getByTestId('item-i1').textContent).toContain('Fotos 11 de 12');
    expect(screen.getByTestId('item-i2').textContent).toContain('Fotos 0 de 12');
    const enviar = screen.getByRole('button', { name: /Enviar para o Gestor analisar/ });
    expect(enviar).toHaveProperty('disabled', true);
    const falta = screen.getByRole('list', { name: 'O que falta para enviar' });
    expect(falta.textContent).toContain('Item 1 (SKU SKU1)');
    expect(falta.textContent).toContain('Item 2 (Capa)');
    expect(screen.queryByText(/Destino/)).toBeNull();
  });

  it('com tudo pronto, envia e volta para onde a ação manda', async () => {
    const acoes = tela({ evidencias: [foto('FOTO_1_ETIQUETA', null), ...todas('i1')] });
    const enviar = screen.getByRole('button', { name: /Enviar para o Gestor analisar/ });
    expect(enviar).toHaveProperty('disabled', false);
    await act(async () => fireEvent.click(enviar));
    expect(acoes.enviar).toHaveBeenCalledWith('r1', 'RF-000001');
    expect(apoio.push).toHaveBeenCalledWith('/bancada?enviada=RF-000001');
  });

  it('foto processando trava o envio com o aviso; foto na fila sem sinal diz "N fotos ainda na fila (sem sinal)"', () => {
    tela({ evidencias: [foto('FOTO_1_ETIQUETA', null, 'PROCESSANDO'), ...todas('i1')] });
    expect(screen.getByText('Aguarde: 1 foto sendo processada.')).toBeTruthy();
    cleanup();
    apoio.envios = [envio({ idCliente: 'a', tentativas: 2 }), envio({ idCliente: 'b', itemId: 'i1', tipo: 'PROD_FRENTE', tentativas: 1 })];
    tela({ evidencias: todas('i1') });
    expect(screen.getByText('2 fotos ainda na fila (sem sinal)')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Enviar para o Gestor analisar/ })).toHaveProperty('disabled', true);
  });

  it('o painel do item tem as 12 vagas e o "Sem defeito", que vai ao servidor', async () => {
    const acoes = tela();
    fireEvent.click(within(screen.getByTestId('item-i1')).getByRole('button', { name: /Fotografar/ }));
    const painel = screen.getByRole('dialog', { name: 'Fotos do item 1 (SKU SKU1)' });
    await act(async () => fireEvent.click(within(painel).getByRole('checkbox', { name: /Sem defeito/ })));
    expect(acoes.semDefeito).toHaveBeenCalledWith('r1', 'i1', true);
    fireEvent.click(within(painel).getByRole('button', { name: 'Voltar aos itens' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('item-i1').textContent).toContain('sem defeito');
  });

  it('a correção pedida pelo Gestor aparece em destaque', () => {
    tela({ retirada: { correcaoPedidaMotivo: 'A foto do código está tremida' } });
    expect(screen.getByRole('note').textContent).toContain('O Gestor pediu correção: A foto do código está tremida');
  });
});

describe('TelaRetiradaV2: aguardando o Gestor e guardar (E35, §6)', () => {
  it('aguardando: itens só leitura, sem bipar nem "Enviar"; o painel avisa que o Gestor verá a foto nova', () => {
    tela({ modo: 'aguardando', retirada: { enviadaAnaliseEm: new Date('2026-12-04T12:00:00Z') }, evidencias: todas('i1') });
    expect(screen.queryByRole('button', { name: /Enviar para o Gestor/ })).toBeNull();
    expect(screen.queryByLabelText('EAN do produto')).toBeNull();
    expect(screen.queryByRole('button', { name: /Remover/ })).toBeNull();
    fireEvent.click(within(screen.getByTestId('item-i1')).getByRole('button', { name: /Ver e refazer fotos/ }));
    expect(within(screen.getByRole('dialog')).getByText('O Gestor verá a foto nova.')).toBeTruthy();
  });

  it('guardar: a decisão por item; sem a foto do produto guardado o "Guardei" fica desabilitado', () => {
    tela({ modo: 'guardar', itens: [item({ destino: 'PROBLEMA', motivo: 'AVARIADO' })], evidencias: todas('i1') });
    expect(screen.getByTestId('decisao-i1').textContent).toContain('Estoque Problema');
    expect(screen.getByRole('button', { name: /Guardei no estoque/ })).toHaveProperty('disabled', true);
    expect(screen.getByText('Tire a foto do produto guardado no estoque.')).toBeTruthy();
  });

  it('guardar com a foto: manda as versões que a tela mostrou', async () => {
    const acoes = tela({ modo: 'guardar', retirada: { dadosVersao: 3, decisaoVersao: 2 }, itens: [item({ destino: 'BOM' })], evidencias: [foto('GUARDADO', null)] });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Guardei no estoque/ })));
    expect(acoes.guardar).toHaveBeenCalledWith('r1', 'RF-000001', { dadosVersao: 3, decisaoVersao: 2 });
    expect(apoio.push).toHaveBeenCalledWith('/bancada?guardada=RF-000001');
  });

  it('passou do dia da decisão: cartão vermelho "Guarde hoje"; editada depois da decisão: espera o Gestor', () => {
    tela({
      modo: 'guardar',
      retirada: { vencida: true, analisadaEm: new Date('2026-12-02T13:00:00Z'), editadaAposDecisaoEm: new Date('2026-12-04T13:00:00Z') },
      itens: [item({ destino: 'BOM' })],
      evidencias: [foto('GUARDADO', null)],
    });
    const decisao = screen.getByRole('region', { name: 'O Gestor decidiu' });
    expect(decisao.getAttribute('data-vencida')).toBe('sim');
    expect(decisao.textContent).toContain('Guarde hoje: decidida em 02/12');
    expect(screen.getByRole('button', { name: /Guardei no estoque/ })).toHaveProperty('disabled', true);
    expect(screen.getByText(/aguarde o Gestor confirmar a edição/)).toBeTruthy();
  });
});
