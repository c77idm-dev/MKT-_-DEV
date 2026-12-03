// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RegistroEnvio } from '@/components/midia/filaEnvios';
import type { ItemConferencia } from '@/modules/conferencia/leitura';
import type { ResultadoEan } from '@/modules/conferencia/itens';
import { FOTOS_DO_PACOTE_V2, type TipoEvidencia } from '@/modules/midia/dominio';
import type { EvidenciaServidor } from '../estadoSlot';
import type { RespostaAcao } from '../tipos';

let enviosAtuais: RegistroEnvio[] = [];
const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push, refresh: vi.fn() }) }));
vi.mock('../LeitorCodigo', () => ({ LeitorCodigo: () => null }));
vi.mock('@/components/midia/useFilaEnvios', () => ({
  useFilaEnvios: () => ({ envios: enviosAtuais, concluidos: [], adicionar: vi.fn(), tentarDeNovo: vi.fn(), descartar: vi.fn(), remover: vi.fn() }),
}));

import { TelaOperadorV2, type AcoesOperadorV2, type DevolucaoOperadorV2, type ModoOperadorV2 } from './TelaOperadorV2';

const item: ItemConferencia = {
  id: 'i1',
  unidade: 1,
  sku: 'SKU1',
  status: 'PENDENTE',
  descricao: 'Mouse sem fio',
  eanEsperado: '789',
  fotoUrl: null,
  serial: null,
  loteFabricacao: null,
  validade: null,
  eanLido: null,
  produtoRecebido: null,
  divergente: false,
  destino: null,
  motivo: null,
  observacao: null,
};

const DEV: DevolucaoOperadorV2 = {
  id: 'd1',
  codigo: 'DEV-000012',
  rastreio: null,
  canal: 'SHOPEE',
  empresaId: 'e1',
  empresaNome: 'Empresa A',
  dadosVersao: 1,
  decisaoVersao: 0,
  enviadaAnaliseEm: null,
  analisadaEm: null,
  analisadaPorNome: null,
  analiseObservacao: null,
  editadaAposDecisaoEm: null,
  correcaoPedidaMotivo: null,
  vencida: false,
};

function fotos(tipos: readonly TipoEvidencia[], situacao: EvidenciaServidor['situacao'] = 'PRONTA'): EvidenciaServidor[] {
  return tipos.map((tipo, i) => ({ id: `e${i}-${tipo}`, tipo, itemId: null, situacao, url: null, erro: null }));
}

function acoesDe(parcial: Partial<AcoesOperadorV2> = {}): AcoesOperadorV2 {
  return {
    salvarItem: vi.fn(async () => ({ ok: true }) as RespostaAcao),
    registrarEan: vi.fn(async () => ({ ok: true, resultado: { situacao: 'confere', produtoRecebido: null, sugerirMotivo: null } }) as RespostaAcao<{ resultado: ResultadoEan }>),
    enviar: vi.fn(async () => ({ ok: true, destino: '/bancada?enviada=DEV-000012' }) as RespostaAcao<{ destino: string }>),
    desistir: vi.fn(async () => ({ ok: true, destino: '/bancada' }) as RespostaAcao<{ destino: string }>),
    editarUnidade: vi.fn(async () => ({ ok: true, dadosVersao: 2, voltouParaAnalise: false }) as RespostaAcao<{ dadosVersao: number; voltouParaAnalise: boolean }>),
    guardar: vi.fn(async () => ({ ok: true, destino: '/bancada?guardada=DEV-000012' }) as RespostaAcao<{ destino: string }>),
    ...parcial,
  };
}

function montar(modo: ModoOperadorV2, evidencias: EvidenciaServidor[], acoes = acoesDe(), devolucao: Partial<DevolucaoOperadorV2> = {}, itens = [item]) {
  return render(<TelaOperadorV2 modo={modo} devolucao={{ ...DEV, ...devolucao }} itens={itens} evidencias={evidencias} videoObrigatorio="SEMPRE" acoes={acoes} />);
}

const enviar = () => screen.getByRole('button', { name: 'Enviar para o Gestor analisar' }) as HTMLButtonElement;

beforeEach(() => {
  enviosAtuais = [];
  push.mockReset();
});
afterEach(() => cleanup());

describe('TelaOperadorV2: conferência (12 fotos)', () => {
  it('cabeçalho com a empresa, as três seções "n de N" e a barra "n de 12"', () => {
    montar('conferencia', fotos(['PROD_FRENTE', 'PROD_VERSO', 'ETIQ_1']));
    expect(screen.getByText('Empresa A · Shopee · Mouse sem fio · 1 un.')).toBeTruthy();
    expect(screen.getByRole('region', { name: /^Produto/ }).textContent).toContain('2 de 8');
    expect(screen.getByRole('region', { name: /^Etiqueta/ }).textContent).toContain('1 de 3');
    expect(screen.getByRole('region', { name: /^Código de barras/ }).textContent).toContain('0 de 1');
    expect(screen.getByRole('progressbar', { name: 'Fotos tiradas: 3 de 12' })).toBeTruthy();
    expect(within(screen.getByRole('group', { name: 'Foto Frente' })).getByLabelText('Refazer a foto Frente')).toBeTruthy();
    expect(within(screen.getByRole('group', { name: 'Foto Base' })).getByLabelText('Tirar a foto Base')).toBeTruthy();
  });

  it('com 11 de 12, "Enviar" fica desabilitado e diz o que falta', () => {
    montar('conferencia', fotos([...FOTOS_DO_PACOTE_V2.filter((t) => t !== 'ETIQ_3'), 'VIDEO_PROVA']));
    expect(enviar().disabled).toBe(true);
    expect(screen.getByText('Falta: Foto da etiqueta: Etiq. 3.')).toBeTruthy();
  });

  it('foto na fila do aparelho sem sinal: "N fotos ainda na fila (sem sinal)"', () => {
    enviosAtuais = [
      { idCliente: 'a', estado: 'pendente', tentativas: 2, tipo: 'ETIQ_3', itemId: null, arquivo: new Blob(['x']), devolucaoId: 'd1', criadoEm: 1, progresso: 0 } as unknown as RegistroEnvio,
      { idCliente: 'b', estado: 'erro', tentativas: 1, tipo: 'PROD_TOPO', itemId: null, arquivo: new Blob(['x']), devolucaoId: 'd1', criadoEm: 2, progresso: 0 } as unknown as RegistroEnvio,
    ];
    montar('conferencia', fotos([...FOTOS_DO_PACOTE_V2, 'VIDEO_PROVA']));
    expect(enviar().disabled).toBe(true);
    expect(screen.getByText('2 fotos ainda na fila (sem sinal)')).toBeTruthy();
  });

  it('com as 12 prontas e o vídeo, envia e volta à Bancada', async () => {
    const acoes = acoesDe();
    montar('conferencia', fotos([...FOTOS_DO_PACOTE_V2, 'VIDEO_PROVA']), acoes);
    expect(enviar().disabled).toBe(false);
    await act(async () => fireEvent.click(enviar()));
    expect(acoes.enviar).toHaveBeenCalledWith('d1', 'DEV-000012', { semDefeito: false });
    expect(push).toHaveBeenCalledWith('/bancada?enviada=DEV-000012');
  });

  it('foto ainda processando no servidor: espera', () => {
    montar('conferencia', [...fotos(FOTOS_DO_PACOTE_V2.filter((t) => t !== 'ETIQ_1')), ...fotos(['ETIQ_1'], 'PROCESSANDO'), ...fotos(['VIDEO_PROVA'])]);
    expect(enviar().disabled).toBe(true);
    expect(screen.getByText('Aguarde: 1 foto sendo processada.')).toBeTruthy();
  });

  it('"Sem defeito" dispensa a foto Defeito', async () => {
    const acoes = acoesDe();
    montar('conferencia', fotos([...FOTOS_DO_PACOTE_V2.filter((t) => t !== 'PROD_DEFEITO'), 'VIDEO_PROVA']), acoes);
    expect(enviar().disabled).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: /Sem defeito/ }));
    expect(enviar().disabled).toBe(false);
    await act(async () => fireEvent.click(enviar()));
    expect(acoes.enviar).toHaveBeenCalledWith('d1', 'DEV-000012', { semDefeito: true });
  });

  it('os dados da unidade não têm destino: só S/N, lote, validade, observação e "ausente"', async () => {
    const acoes = acoesDe();
    montar('conferencia', [], acoes);
    expect(screen.queryByText(/Estoque Bom/)).toBeNull();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Não veio no pacote (ausente)' })));
    expect(acoes.salvarItem).toHaveBeenCalledWith('d1', 'i1', { serial: '', loteFabricacao: '', validade: '', observacao: '', ausente: true });
  });
});

describe('TelaOperadorV2: aguardando o Gestor e guardar', () => {
  it('aguardando: avisa que dá para editar; salvar a unidade manda a versão vista', async () => {
    const acoes = acoesDe();
    montar('aguardando', fotos(FOTOS_DO_PACOTE_V2), acoes, { enviadaAnaliseEm: new Date('2026-12-03T12:12:00Z') });
    expect(screen.getByText(/Ainda dá para editar as fotos e os dados/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Enviar para o Gestor analisar' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Nº de série (S/N)'), { target: { value: 'SN9' } });
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Salvar a unidade 1' })));
    expect(acoes.editarUnidade).toHaveBeenCalledWith('d1', 'i1', 1, expect.objectContaining({ serial: 'SN9' }));
  });

  it('guardar: a decisão ("Estoque Problema"), "Guardei" só com a foto do guardado', async () => {
    const decidido = { ...item, destino: 'PROBLEMA' as const, motivo: 'AVARIADO' as const };
    const acoes = acoesDe();
    const { unmount } = montar('guardar', fotos(FOTOS_DO_PACOTE_V2), acoes, { decisaoVersao: 3, analisadaPorNome: 'Gestora', analiseObservacao: 'Tela trincada' }, [decidido]);
    expect(screen.getByRole('region', { name: 'O Gestor decidiu' }).textContent).toContain('Estoque Problema');
    expect(screen.getByRole('region', { name: 'O Gestor decidiu' }).textContent).toContain('Obs.: "Tela trincada"');
    const guardei = screen.getByRole('button', { name: 'Guardei no estoque' }) as HTMLButtonElement;
    expect(guardei.disabled).toBe(true);
    expect(screen.getByText('Tire a foto do produto guardado no estoque.')).toBeTruthy();
    unmount();
    montar('guardar', fotos([...FOTOS_DO_PACOTE_V2, 'GUARDADO']), acoes, { decisaoVersao: 3 }, [decidido]);
    const pronto = screen.getByRole('button', { name: 'Guardei no estoque' }) as HTMLButtonElement;
    expect(pronto.disabled).toBe(false);
    await act(async () => fireEvent.click(pronto));
    expect(acoes.guardar).toHaveBeenCalledWith('d1', 'DEV-000012', { dadosVersao: 1, decisaoVersao: 3 });
    expect(push).toHaveBeenCalledWith('/bancada?guardada=DEV-000012');
  });

  it('editada depois da decisão: "Guardei" bloqueado até o Gestor confirmar; vencida em vermelho', () => {
    const decidido = { ...item, destino: 'BOM' as const };
    montar('guardar', fotos([...FOTOS_DO_PACOTE_V2, 'GUARDADO']), acoesDe(), { editadaAposDecisaoEm: new Date(), vencida: true }, [decidido]);
    expect((screen.getByRole('button', { name: 'Guardei no estoque' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getAllByText(/aguarde o Gestor confirmar/i).length).toBeGreaterThan(0);
    expect(screen.getByRole('alert').textContent).toContain('Guarde hoje: passou do dia da decisão.');
  });
});
