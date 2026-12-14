// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EvidenciaServidor } from '@/components/conferencia/estadoSlot';
import type { RegistroEnvio } from '@/components/midia/filaEnvios';
import { FOTOS_DO_PACOTE_V2, type TipoEvidencia } from '@/modules/midia/dominio';
import type { VideoObrigatorio } from '@/modules/configuracoes/dominio';
import type { ItemRetiradaVista } from '@/modules/retiradas/consultas';
import type { MotivoDoItem } from '@/modules/retiradas/motivo-do-pedido';

const apoio = vi.hoisted(() => ({ envios: [] as unknown[], push: vi.fn(), refresh: vi.fn(), adicionar: vi.fn(async () => undefined) }));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: apoio.push, refresh: apoio.refresh }) }));
vi.mock('@/components/conferencia/LeitorCodigo', () => ({ LeitorCodigo: () => null }));
vi.mock('@/components/midia/useFilaEnvios', () => ({
  useFilaEnvios: () => ({ envios: apoio.envios, concluidos: [], adicionar: apoio.adicionar, tentarDeNovo: vi.fn(), descartar: vi.fn(async () => undefined) }),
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
  return { id: 'i1', produtoId: 'p1', sku: 'SKU1', descricao: 'Fone Bluetooth', eanLido: '789', quantidade: 2, semCadastro: false, destino: null, motivo: null, observacao: null, pedidoMl: null, ...p };
}

let n = 0;
function foto(tipo: TipoEvidencia, itemId: string | null, situacao: EvidenciaServidor['situacao'] = 'PRONTA'): EvidenciaServidor {
  n += 1;
  return { id: `e${n}`, tipo, itemId, situacao, erro: null, url: null };
}
const todas = (itemId: string, menos: TipoEvidencia[] = []) => FOTOS_DO_PACOTE_V2.filter((t) => !menos.includes(t)).map((t) => foto(t, itemId));
/** (extra, 11/12) As 12 e o Vídeo de Prova do item. */
const tudo = (itemId: string) => [...todas(itemId), foto('VIDEO_PROVA', itemId)];

function acoesDe(parcial: Partial<AcoesRetiradaV2> = {}): AcoesRetiradaV2 {
  const ok = async () => ({ ok: true as const, itens: [item()], semDefeito: [] });
  return {
    bipar: vi.fn(ok),
    quantidade: vi.fn(ok),
    remover: vi.fn(ok),
    separar: vi.fn(ok),
    juntar: vi.fn(ok),
    semDefeito: vi.fn(async () => ({ ok: true as const, itens: [item()], semDefeito: ['i1'] })),
    pedido: vi.fn(ok),
    concluir: vi.fn(ok),
    enviar: vi.fn(async () => ({ ok: true as const, destino: '/bancada?enviada=RF-000001' })),
    guardar: vi.fn(async () => ({ ok: true as const, destino: '/bancada?guardada=RF-000001' })),
    etiquetaAmarela: { procurar: vi.fn(), darChegada: vi.fn(), criarEDarChegada: vi.fn() },
    ...parcial,
  };
}

function tela(
  p: {
    modo?: ModoRetiradaV2;
    retirada?: Partial<RetiradaOperadorV2>;
    itens?: ItemRetiradaVista[];
    evidencias?: EvidenciaServidor[];
    acoes?: AcoesRetiradaV2;
    videoObrigatorio?: VideoObrigatorio;
    motivos?: Record<string, MotivoDoItem>;
  } = {},
) {
  const acoes = p.acoes ?? acoesDe();
  render(
    <TelaRetiradaV2
      modo={p.modo ?? 'aberta'}
      videoObrigatorio={p.videoObrigatorio ?? 'SEMPRE'}
      retirada={{ ...RETIRADA, ...p.retirada }}
      itensIniciais={p.itens ?? [item()]}
      semDefeitoInicial={[]}
      chegadasEtiquetaAmarelaIniciais={0}
      evidencias={p.evidencias ?? []}
      motivosIniciais={p.motivos}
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
  apoio.adicionar.mockClear();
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
    const acoes = tela({ evidencias: [foto('FOTO_1_ETIQUETA', null), ...tudo('i1')] });
    const enviar = screen.getByRole('button', { name: /Enviar para o Gestor analisar/ });
    expect(enviar).toHaveProperty('disabled', false);
    await act(async () => fireEvent.click(enviar));
    expect(acoes.enviar).toHaveBeenCalledWith('r1', 'RF-000001');
    expect(apoio.push).toHaveBeenCalledWith('/bancada?enviada=RF-000001');
  });

  it('foto processando trava o envio com o aviso; foto na fila sem sinal diz "N fotos ainda na fila (sem sinal)"', () => {
    tela({ evidencias: [foto('FOTO_1_ETIQUETA', null, 'PROCESSANDO'), ...tudo('i1')] });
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

describe('TelaRetiradaV2: Vídeo de Prova por item ((extra, 11/12))', () => {
  it('"Sempre": o cartão diz que falta o vídeo, o "Enviar" trava com o item e o painel diz "Obrigatório nesta retirada."', () => {
    tela({ evidencias: [foto('FOTO_1_ETIQUETA', null), ...todas('i1')] });
    expect(screen.getByTestId('item-i1').textContent).toContain('Vídeo de Prova: falta');
    expect(screen.getByRole('button', { name: /Enviar para o Gestor analisar/ })).toHaveProperty('disabled', true);
    expect(screen.getByText('Falta: Item 1 (SKU SKU1): falta o Vídeo de Prova.')).toBeTruthy();
    fireEvent.click(within(screen.getByTestId('item-i1')).getByRole('button', { name: /Fotografar/ }));
    const video = within(screen.getByRole('dialog')).getByRole('region', { name: 'Vídeo de Prova' });
    expect(video.textContent).toContain('Obrigatório nesta retirada.');
    expect(video.textContent).toContain('Um vídeo contínuo, sem cortes, mostrando o teste de funcionamento ou o defeito. Grave em 1080p, com até 2 minutos.');
  });

  it('"Sempre" com o vídeo: o cartão mostra enviado e o "Enviar" libera; o vídeo ainda convertendo não trava (como na devolução)', () => {
    tela({ evidencias: [foto('FOTO_1_ETIQUETA', null), ...todas('i1'), foto('VIDEO_PROVA', 'i1', 'PROCESSANDO')] });
    expect(screen.getByTestId('item-i1').textContent).toContain('Vídeo de Prova: enviado');
    expect(screen.getByRole('button', { name: /Enviar para o Gestor analisar/ })).toHaveProperty('disabled', false);
  });

  it('"Só quando houver problema": opcional, envia sem o vídeo', () => {
    tela({ videoObrigatorio: 'SO_PROBLEMA', evidencias: [foto('FOTO_1_ETIQUETA', null), ...todas('i1')] });
    expect(screen.getByTestId('item-i1').textContent).toContain('Vídeo de Prova: opcional');
    expect(screen.getByRole('button', { name: /Enviar para o Gestor analisar/ })).toHaveProperty('disabled', false);
    fireEvent.click(within(screen.getByTestId('item-i1')).getByRole('button', { name: /Fotografar/ }));
    expect(within(screen.getByRole('dialog')).getByRole('region', { name: 'Vídeo de Prova' }).textContent).toContain('Opcional nesta retirada.');
  });

  it('o vídeo escolhido vai para a fila do item como está (sem virar JPEG); acima de 300 MB é recusado na hora, com o aviso no painel', async () => {
    // O jsdom não rola: a tela leva o foco e a rolagem até a caixa de erros.
    Element.prototype.scrollIntoView = vi.fn();
    tela();
    fireEvent.click(within(screen.getByTestId('item-i1')).getByRole('button', { name: /Fotografar/ }));
    const regiao = within(screen.getByRole('dialog')).getByRole('region', { name: 'Vídeo de Prova' });
    const arquivo = new File(['abc'], 'prova.mp4', { type: 'video/mp4' });
    await act(async () => fireEvent.change(within(regiao).getByLabelText('Escolher arquivo de vídeo'), { target: { files: [arquivo] } }));
    expect(apoio.adicionar).toHaveBeenCalledTimes(1);
    expect(apoio.adicionar).toHaveBeenCalledWith(expect.objectContaining({ itemId: 'i1', tipo: 'VIDEO_PROVA', nome: 'prova.mp4', tipoConteudo: 'video/mp4', arquivo }));
    const grande = new File(['x'], 'grande.mp4', { type: 'video/mp4' });
    Object.defineProperty(grande, 'size', { value: 301 * 1024 * 1024 });
    await act(async () => fireEvent.change(within(regiao).getByLabelText('Escolher arquivo de vídeo'), { target: { files: [grande] } }));
    expect(apoio.adicionar).toHaveBeenCalledTimes(1);
    expect(within(screen.getByRole('dialog')).getByText('Vídeo grande demais (máximo 300 MB). Grave em 1080p, com até 2 minutos.')).toBeTruthy();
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

describe('TelaRetiradaV2: pedido da etiqueta amarela e motivo do cliente (extra, 14/12)', () => {
  const PEDIDO = '2000019276477104';
  const ACHADO: MotivoDoItem = {
    tipo: 'achado',
    pedido: PEDIDO,
    motivo: { motivoReclamacao: 'O produto tem defeito ou não funciona', motivoAnotado: null, mensagens: [{ texto: 'Não liga de jeito nenhum.', enviadaEm: '2026-12-09T13:00:00.000Z' }], chatPosVenda: [] },
  };

  it('sem pedido: "Informar o pedido"; o número do QR (triage) é recusado sem ir ao servidor', async () => {
    const acoes = tela();
    const cartao = within(screen.getByTestId('item-i1'));
    fireEvent.click(cartao.getByRole('button', { name: /Tem etiqueta amarela\? Informar o pedido/ }));
    fireEvent.change(cartao.getByLabelText('ID do pedido (etiqueta amarela)'), { target: { value: '1000087064940' } });
    await act(async () => fireEvent.click(cartao.getByRole('button', { name: /Salvar pedido/ })));
    expect(cartao.getByRole('alert').textContent).toContain('Esse é o número do triage (o do QR)');
    expect(acoes.pedido).not.toHaveBeenCalled();
  });

  it('salva o pedido (com o "#" da etiqueta) e mostra o motivo do cliente que voltou do servidor', async () => {
    const acoes = acoesDe({
      pedido: vi.fn(async () => ({ ok: true as const, itens: [item({ pedidoMl: PEDIDO })], semDefeito: [], motivos: { i1: ACHADO } })),
    });
    tela({ acoes });
    const cartao = within(screen.getByTestId('item-i1'));
    fireEvent.click(cartao.getByRole('button', { name: /Informar o pedido/ }));
    fireEvent.change(cartao.getByLabelText('ID do pedido (etiqueta amarela)'), { target: { value: `#${PEDIDO}` } });
    await act(async () => fireEvent.click(cartao.getByRole('button', { name: /Salvar pedido/ })));
    expect(acoes.pedido).toHaveBeenCalledWith('r1', 'i1', PEDIDO);
    expect(cartao.getByText(PEDIDO)).toBeTruthy();
    const quadro = cartao.getByRole('region', { name: 'Motivo do cliente' });
    expect(quadro.textContent).toContain('O produto tem defeito ou não funciona');
    expect(quadro.textContent).toContain('Não liga de jeito nenhum.');
    expect(cartao.queryByLabelText('ID do pedido (etiqueta amarela)')).toBeNull();
  });

  it('sem reclamação: "ainda não encontrada"; com a busca das antigas andando, diz que ainda está terminando', () => {
    tela({
      itens: [item({ pedidoMl: PEDIDO }), item({ id: 'i2', pedidoMl: '2000000000000002' })],
      motivos: { i1: { tipo: 'nao_achado', pedido: PEDIDO, buscando: false }, i2: { tipo: 'nao_achado', pedido: '2000000000000002', buscando: true } },
    });
    expect(screen.getByTestId('sem-reclamacao-i1').textContent).toBe('Reclamação ainda não encontrada para este pedido.');
    expect(screen.getByTestId('sem-reclamacao-i2').textContent).toContain('ainda está terminando');
  });

  it('aguardando o Gestor: o pedido e o motivo só leitura (sem trocar)', () => {
    tela({ modo: 'aguardando', itens: [item({ pedidoMl: PEDIDO })], motivos: { i1: ACHADO }, evidencias: todas('i1') });
    const cartao = within(screen.getByTestId('item-i1'));
    expect(cartao.getByRole('region', { name: 'Motivo do cliente' })).toBeTruthy();
    expect(cartao.queryByRole('button', { name: /Trocar pedido/ })).toBeNull();
    expect(cartao.queryByRole('button', { name: /Informar o pedido/ })).toBeNull();
  });
});
