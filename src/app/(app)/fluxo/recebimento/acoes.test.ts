import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FichaVenda } from '@/modules/mercado-livre/ficha-venda';

const mocks = vi.hoisted(() => ({
  receber: vi.fn(),
  devolucaoPeloCodigo: vi.fn(),
  obterRetirada: vi.fn(),
  darChegada: vi.fn(),
  fichas: vi.fn(),
  revalidar: vi.fn(),
}));
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidar }));
vi.mock('@/modules/empresas/escopo-servidor', () => ({
  CAMINHO_SEM_EMPRESA: '/empresa/sem-empresa',
  empresaParaCriar: vi.fn(async () => 'empresa-teste'),
  empresasEAtiva: vi.fn(async () => ({ permitidas: [], ativa: { id: 'empresa-teste' } })),
}));
vi.mock('@/modules/empresas/acesso', () => ({
  exigirAcessoEmpresa: vi.fn(async (_db: unknown, _u: unknown, id: string) => ({ id })),
  exigirAcessoDevolucaoPorCodigo: vi.fn(async () => ({ empresaId: 'empresa-teste', devolucaoId: 'd' })),
  exigirAcessoRetirada: vi.fn(async () => ({ empresaId: 'empresa-teste' })),
}));
vi.mock('@/db', () => ({ obterDb: () => ({ db: true }) }));
vi.mock('@/modules/auth/servidor', () => ({ exigirPermissao: vi.fn(async () => ({ id: 'u1', perfil: 'OPERADOR' })) }));
vi.mock('@/modules/devolucoes/recebimento', () => ({
  receberPorRastreio: mocks.receber,
  darChegadaPeloPedido: mocks.darChegada,
  criarNaoIdentificada: vi.fn(),
  criarSemNumero: vi.fn(),
  devolucaoPeloCodigo: mocks.devolucaoPeloCodigo,
}));
vi.mock('@/modules/retiradas/consultas', () => ({ obterRetirada: mocks.obterRetirada }));
vi.mock('@/modules/mercado-livre/ficha-venda', () => ({ fichasDasDevolucoes: mocks.fichas }));

import { ErroDevolucao } from '@/modules/devolucoes/erros';
import { registrarChegadaAcao, type EstadoRecebimento } from './acoes';

const INICIAL: EstadoRecebimento = { tipo: 'inicial' };
const PEDIDO = '2000018992531744';

function ficha(devolucaoId: string, codigo: string): FichaVenda {
  return { devolucaoId, codigo, status: 'PENDENTE_CHEGADA', conta: null, motivo: null, situacaoReclamacao: null, temReclamacao: true, vendas: [], produtos: [] };
}

/** A resposta `escolher` do servidor: as que esperam o pacote ([id, código]) e todos os códigos do pedido. */
function escolher(codigoLido: string, esperando: [string, string][], codigosDoPedido: string[]) {
  return { tipo: 'escolher', codigoLido, ids: esperando.map(([id]) => id), codigos: esperando.map(([, c]) => c), codigosDoPedido, achadaPor: 'PEDIDO_ML' };
}

function form(campos: Record<string, string>): FormData {
  const dados = new FormData();
  for (const [k, v] of Object.entries(campos)) dados.set(k, v);
  return dados;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('registrarChegadaAcao pelo número do pedido (extra, E27)', () => {
  it('achada pelo pedido: mostra a ficha (ou a lista) e não registra nada', async () => {
    mocks.receber.mockResolvedValue(escolher(PEDIDO, [['a', 'DEV-000001'], ['b', 'DEV-000002']], ['DEV-000001', 'DEV-000002']));
    mocks.fichas.mockResolvedValue([ficha('a', 'DEV-000001'), ficha('b', 'DEV-000002')]);
    const estado = await registrarChegadaAcao(INICIAL, form({ intencao: 'receber', rastreio: PEDIDO }));
    expect(mocks.fichas).toHaveBeenCalledWith({ db: true }, ['a', 'b']);
    expect(estado).toMatchObject({
      tipo: 'escolher',
      codigoLido: PEDIDO,
      fichas: [{ codigo: 'DEV-000001' }, { codigo: 'DEV-000002' }],
      nota: 'Achadas pelo número do pedido do ML (extra).',
    });
    expect(mocks.darChegada).not.toHaveBeenCalled();
    expect(mocks.revalidar).not.toHaveBeenCalled();
  });

  it('pela câmera, o mesmo pedido com a ficha aberta: a ficha fica (o mesmo estado, sem montar de novo)', async () => {
    const aberta: EstadoRecebimento = { tipo: 'escolher', codigoLido: PEDIDO, lidaEm: 1, fichas: [ficha('a', 'DEV-000001')], nota: 'n' };
    mocks.receber.mockResolvedValue(escolher(PEDIDO.slice(1), [['a', 'DEV-000001']], ['DEV-000001']));
    mocks.fichas.mockResolvedValue([ficha('a', 'DEV-000001')]);
    expect(await registrarChegadaAcao(aberta, form({ intencao: 'receber', rastreio: PEDIDO.slice(1), origem: 'camera' }))).toBe(aberta);
    // Pelo campo, a resposta é nova.
    const pelo = await registrarChegadaAcao(aberta, form({ intencao: 'receber', rastreio: PEDIDO.slice(1) }));
    expect(pelo).not.toBe(aberta);
    expect(pelo).toMatchObject({ tipo: 'escolher', codigoLido: PEDIDO.slice(1) });
  });

  it('nenhuma ficha (a devolução saiu do ML entre a busca e a ficha): pede para ler de novo', async () => {
    mocks.receber.mockResolvedValue(escolher(PEDIDO, [['a', 'DEV-000001']], ['DEV-000001']));
    mocks.fichas.mockResolvedValue([]);
    expect(await registrarChegadaAcao(INICIAL, form({ intencao: 'receber', rastreio: PEDIDO }))).toEqual({
      tipo: 'erro',
      mensagem: 'A situação desta devolução mudou agora. Leia o pacote de novo.',
    });
  });

  it('"Dar chegada" registra só a devolução tocada, com o pedido lido', async () => {
    const aberta: EstadoRecebimento = {
      tipo: 'escolher',
      codigoLido: PEDIDO,
      lidaEm: 1,
      fichas: [ficha('a', 'DEV-000001'), ficha('b', 'DEV-000002')],
      nota: 'n',
    };
    mocks.darChegada.mockResolvedValue({ tipo: 'recebidas', codigos: ['DEV-000002'], em: new Date('2026-11-24T10:30:00-03:00'), achadaPor: 'PEDIDO_ML', doArmazemML: ['DEV-000002'] });
    const estado = await registrarChegadaAcao(aberta, form({ intencao: 'dar_chegada', devolucaoId: 'b', codigoLido: PEDIDO }));
    expect(mocks.darChegada).toHaveBeenCalledWith({ db: true }, { devolucaoId: 'b', codigoLido: PEDIDO, empresaId: 'empresa-teste' }, { id: 'u1', perfil: 'OPERADOR' });
    expect(mocks.receber).not.toHaveBeenCalled();
    expect(estado).toEqual({
      tipo: 'sucesso',
      titulo: 'Chegada registrada',
      mensagem: 'DEV-000002 · voltou do armazém do ML (extra) · 24/11/2026 10:30',
      codigos: ['DEV-000002'],
      nota: 'Achada pelo número do pedido do ML (extra).',
    });
    expect(mocks.revalidar).toHaveBeenCalledWith('/fluxo');
  });

  it('"Dar chegada" de novo (outro celular já deu): "Este pacote já chegou"; cancelada: "Fale com o Gestor"', async () => {
    mocks.darChegada.mockResolvedValueOnce({ tipo: 'ja_recebida', codigo: 'DEV-000002', status: 'AGUARDANDO_CONFERENCIA', recebidaEm: null, achadaPor: 'PEDIDO_ML' });
    expect(await registrarChegadaAcao(INICIAL, form({ intencao: 'dar_chegada', devolucaoId: 'b', codigoLido: PEDIDO }))).toMatchObject({
      tipo: 'aviso',
      titulo: 'Este pacote já chegou',
      codigos: ['DEV-000002'],
    });
    mocks.darChegada.mockResolvedValueOnce({ tipo: 'bloqueada', codigo: 'DEV-000002', status: 'CANCELADA', achadaPor: 'PEDIDO_ML' });
    expect(await registrarChegadaAcao(INICIAL, form({ intencao: 'dar_chegada', devolucaoId: 'b', codigoLido: PEDIDO }))).toMatchObject({
      tipo: 'aviso',
      titulo: 'Fale com o Gestor',
      mensagem: 'DEV-000002 está cancelada. Separe o pacote e avise o Gestor.',
    });
  });

  it('"Dar chegada" com erro de regra: a mensagem vai para a tela', async () => {
    mocks.darChegada.mockRejectedValue(new ErroDevolucao('Esta devolução não é deste pedido. Leia o número do pedido de novo.'));
    expect(await registrarChegadaAcao(INICIAL, form({ intencao: 'dar_chegada', devolucaoId: 'x', codigoLido: PEDIDO }))).toEqual({
      tipo: 'erro',
      mensagem: 'Esta devolução não é deste pedido. Leia o número do pedido de novo.',
    });
  });
});

describe('registrarChegadaAcao: o cartão verde diante de outro código do mesmo pedido, pela câmera (extra, E27)', () => {
  /** O cartão verde da chegada da DEV-000001 (A), dada pelo rastreio: sem nada do pedido. */
  const VERDE_A: EstadoRecebimento = {
    tipo: 'sucesso',
    titulo: 'Chegada registrada',
    mensagem: 'DEV-000001 · 24/11/2026 10:30',
    codigos: ['DEV-000001'],
  };

  it('a câmera lê o pedido depois do rastreio: o cartão fica, sem a ficha da outra devolução, e avisa a que ainda espera', async () => {
    mocks.receber.mockResolvedValue(escolher(PEDIDO.slice(1), [['b', 'DEV-000002']], ['DEV-000001', 'DEV-000002']));
    const estado = await registrarChegadaAcao(VERDE_A, form({ intencao: 'receber', rastreio: PEDIDO.slice(1), origem: 'camera' }));
    expect(estado).toEqual({ ...VERDE_A, aindaEsperam: ['DEV-000002'] });
    expect(mocks.fichas).not.toHaveBeenCalled();
    expect(mocks.darChegada).not.toHaveBeenCalled();
    // A câmera relê a mesma etiqueta: nada muda (o mesmo estado).
    expect(await registrarChegadaAcao(estado, form({ intencao: 'receber', rastreio: PEDIDO, origem: 'camera' }))).toBe(estado);
  });

  it('pelo campo (digitação ou leitor USB), o mesmo pedido mostra a ficha da que espera o pacote', async () => {
    mocks.receber.mockResolvedValue(escolher(PEDIDO, [['b', 'DEV-000002']], ['DEV-000001', 'DEV-000002']));
    mocks.fichas.mockResolvedValue([ficha('b', 'DEV-000002')]);
    expect(await registrarChegadaAcao(VERDE_A, form({ intencao: 'receber', rastreio: PEDIDO }))).toMatchObject({
      tipo: 'escolher',
      fichas: [{ codigo: 'DEV-000002' }],
    });
  });

  it('outro pedido pela câmera: a ficha dele aparece', async () => {
    mocks.receber.mockResolvedValue(escolher('2000011112222333', [['c', 'DEV-000003']], ['DEV-000003']));
    mocks.fichas.mockResolvedValue([ficha('c', 'DEV-000003')]);
    expect(await registrarChegadaAcao(VERDE_A, form({ intencao: 'receber', rastreio: '2000011112222333', origem: 'camera' }))).toMatchObject({
      tipo: 'escolher',
      fichas: [{ codigo: 'DEV-000003' }],
    });
  });

  it('o "já chegou" da mais recente do pedido, que é outra devolução: o cartão fica e o aviso sai (nenhuma espera mais)', async () => {
    const comAviso: EstadoRecebimento = { ...VERDE_A, aindaEsperam: ['DEV-000002'] };
    mocks.receber.mockResolvedValue({
      tipo: 'ja_recebida',
      codigo: 'DEV-000002',
      status: 'AGUARDANDO_CONFERENCIA',
      recebidaEm: new Date('2026-11-20T10:00:00-03:00'),
      achadaPor: 'PEDIDO_ML',
      codigosDoPedido: ['DEV-000001', 'DEV-000002'],
    });
    expect(await registrarChegadaAcao(VERDE_A, form({ intencao: 'receber', rastreio: PEDIDO, origem: 'camera' }))).toBe(VERDE_A);
    expect(await registrarChegadaAcao(comAviso, form({ intencao: 'receber', rastreio: PEDIDO, origem: 'camera' }))).toEqual(VERDE_A);
    // Pelo campo, o aviso aparece como sempre.
    expect(await registrarChegadaAcao(VERDE_A, form({ intencao: 'receber', rastreio: PEDIDO }))).toMatchObject({
      tipo: 'aviso',
      titulo: 'Este pacote já chegou',
      codigos: ['DEV-000002'],
    });
  });

  it('a mais recente do pedido está cancelada: pela câmera, o cartão da devolução do pedido fica', async () => {
    mocks.receber.mockResolvedValue({ tipo: 'bloqueada', codigo: 'DEV-000003', status: 'CANCELADA', achadaPor: 'PEDIDO_ML', codigosDoPedido: ['DEV-000001', 'DEV-000003'] });
    expect(await registrarChegadaAcao(VERDE_A, form({ intencao: 'receber', rastreio: PEDIDO, origem: 'camera' }))).toBe(VERDE_A);
    expect(await registrarChegadaAcao(VERDE_A, form({ intencao: 'receber', rastreio: PEDIDO }))).toMatchObject({ tipo: 'aviso', titulo: 'Fale com o Gestor' });
  });

  it('"Fale com o Gestor" pelo rastreio (sem o pedido), mesmo da devolução do cartão: o aviso aparece, como na E25', async () => {
    mocks.receber.mockResolvedValue({ tipo: 'bloqueada', codigo: 'DEV-000001', status: 'CANCELADA' });
    expect(await registrarChegadaAcao(VERDE_A, form({ intencao: 'receber', rastreio: 'MM48503476449BRSP02', origem: 'camera' }))).toMatchObject({
      tipo: 'aviso',
      titulo: 'Fale com o Gestor',
      codigos: ['DEV-000001'],
    });
  });

  it('o rastreio de A de novo pela câmera ("já chegou" pelo rastreio): o cartão fica como está, com o aviso', async () => {
    const comAviso: EstadoRecebimento = { ...VERDE_A, aindaEsperam: ['DEV-000002'] };
    mocks.receber.mockResolvedValue({ tipo: 'ja_recebida', codigo: 'DEV-000001', status: 'AGUARDANDO_CONFERENCIA', recebidaEm: new Date() });
    expect(await registrarChegadaAcao(comAviso, form({ intencao: 'receber', rastreio: 'MM48503476449BRSP02', origem: 'camera' }))).toBe(comAviso);
  });

  it('depois de "Dar chegada" numa devolução da lista, o mesmo pedido pela câmera também não troca o cartão', async () => {
    const aberta: EstadoRecebimento = {
      tipo: 'escolher',
      codigoLido: PEDIDO,
      lidaEm: 1,
      fichas: [ficha('a', 'DEV-000001'), ficha('b', 'DEV-000002')],
      nota: 'n',
    };
    mocks.darChegada.mockResolvedValue({ tipo: 'recebidas', codigos: ['DEV-000001'], em: new Date('2026-11-24T10:30:00-03:00'), achadaPor: 'PEDIDO_ML' });
    const verde = await registrarChegadaAcao(aberta, form({ intencao: 'dar_chegada', devolucaoId: 'a', codigoLido: PEDIDO }));
    mocks.receber.mockResolvedValue(escolher(PEDIDO, [['b', 'DEV-000002']], ['DEV-000001', 'DEV-000002']));
    expect(await registrarChegadaAcao(verde, form({ intencao: 'receber', rastreio: PEDIDO, origem: 'camera' }))).toEqual({
      ...verde,
      aindaEsperam: ['DEV-000002'],
    });
    expect(mocks.fichas).not.toHaveBeenCalled();
  });
});

describe('registrarChegadaAcao: o amarelo "Este pacote já chegou" diante do número do pedido, pela câmera (extra, E27; 24/11)', () => {
  /** A DEV-000001 (A) já tinha chegado; a câmera leu o rastreio dela. B, do mesmo pedido, ainda espera o pacote. */
  const RASTREIO_A = 'MM48503476449BRSP02';
  const JA_A = { tipo: 'ja_recebida', codigo: 'DEV-000001', status: 'AGUARDANDO_CONFERENCIA', recebidaEm: new Date('2026-11-23T17:30:00-03:00') };

  async function amareloDeA(): Promise<EstadoRecebimento> {
    mocks.receber.mockResolvedValueOnce(JA_A);
    const estado = await registrarChegadaAcao(INICIAL, form({ intencao: 'receber', rastreio: RASTREIO_A, origem: 'camera' }));
    expect(estado).toMatchObject({ tipo: 'aviso', titulo: 'Este pacote já chegou', codigos: ['DEV-000001'] });
    return estado;
  }

  it('a câmera lê o pedido depois do rastreio: o amarelo fica, sem a ficha da outra devolução, e avisa a que ainda espera', async () => {
    const amarelo = await amareloDeA();
    mocks.receber.mockResolvedValue(escolher(PEDIDO.slice(1), [['b', 'DEV-000002']], ['DEV-000001', 'DEV-000002']));
    const estado = await registrarChegadaAcao(amarelo, form({ intencao: 'receber', rastreio: PEDIDO.slice(1), origem: 'camera' }));
    expect(estado).toEqual({ ...amarelo, aindaEsperam: ['DEV-000002'] });
    expect(mocks.fichas).not.toHaveBeenCalled();
    expect(mocks.darChegada).not.toHaveBeenCalled();
    // A câmera relê a mesma etiqueta: nada muda (o mesmo estado).
    expect(await registrarChegadaAcao(estado, form({ intencao: 'receber', rastreio: PEDIDO, origem: 'camera' }))).toBe(estado);
  });

  it('com o aviso, a câmera relê o rastreio (ou o número do envio) de A: o amarelo fica como está, com o aviso', async () => {
    const amarelo = await amareloDeA();
    const comAviso = { ...amarelo, aindaEsperam: ['DEV-000002'] } as EstadoRecebimento;
    mocks.receber.mockResolvedValueOnce(JA_A);
    expect(await registrarChegadaAcao(comAviso, form({ intencao: 'receber', rastreio: RASTREIO_A, origem: 'camera' }))).toBe(comAviso);
    mocks.receber.mockResolvedValueOnce({ ...JA_A, achadaPor: 'ENVIO_ML' });
    expect(await registrarChegadaAcao(comAviso, form({ intencao: 'receber', rastreio: '48503476449', origem: 'camera' }))).toBe(comAviso);
    // Pelo campo, o "já chegou" aparece de novo, sem o aviso (como antes).
    mocks.receber.mockResolvedValueOnce(JA_A);
    const peloCampo = await registrarChegadaAcao(comAviso, form({ intencao: 'receber', rastreio: RASTREIO_A }));
    expect(peloCampo).toMatchObject({ tipo: 'aviso', titulo: 'Este pacote já chegou', codigos: ['DEV-000001'] });
    expect(peloCampo).not.toHaveProperty('aindaEsperam');
  });

  it('pelo campo (digitação ou leitor USB), o mesmo pedido mostra a ficha da que espera o pacote, como antes', async () => {
    const amarelo = await amareloDeA();
    mocks.receber.mockResolvedValue(escolher(PEDIDO, [['b', 'DEV-000002']], ['DEV-000001', 'DEV-000002']));
    mocks.fichas.mockResolvedValue([ficha('b', 'DEV-000002')]);
    expect(await registrarChegadaAcao(amarelo, form({ intencao: 'receber', rastreio: PEDIDO }))).toMatchObject({
      tipo: 'escolher',
      fichas: [{ codigo: 'DEV-000002' }],
    });
  });

  it('outro pedido pela câmera: a ficha dele aparece', async () => {
    const amarelo = await amareloDeA();
    mocks.receber.mockResolvedValue(escolher('2000011112222333', [['c', 'DEV-000003']], ['DEV-000003']));
    mocks.fichas.mockResolvedValue([ficha('c', 'DEV-000003')]);
    expect(await registrarChegadaAcao(amarelo, form({ intencao: 'receber', rastreio: '2000011112222333', origem: 'camera' }))).toMatchObject({
      tipo: 'escolher',
      fichas: [{ codigo: 'DEV-000003' }],
    });
  });

  it('o pedido só tem devoluções que já chegaram (o "já chegou" é da mais recente, outra): pela câmera o amarelo de A fica e o aviso sai', async () => {
    const amarelo = await amareloDeA();
    const comAviso = { ...amarelo, aindaEsperam: ['DEV-000002'] } as EstadoRecebimento;
    mocks.receber.mockResolvedValue({
      tipo: 'ja_recebida',
      codigo: 'DEV-000002',
      status: 'AGUARDANDO_CONFERENCIA',
      recebidaEm: new Date('2026-11-24T09:00:00-03:00'),
      achadaPor: 'PEDIDO_ML',
      codigosDoPedido: ['DEV-000001', 'DEV-000002'],
    });
    expect(await registrarChegadaAcao(amarelo, form({ intencao: 'receber', rastreio: PEDIDO, origem: 'camera' }))).toBe(amarelo);
    expect(await registrarChegadaAcao(comAviso, form({ intencao: 'receber', rastreio: PEDIDO, origem: 'camera' }))).toEqual(amarelo);
    // Pelo campo, o "já chegou" da mais recente aparece como sempre.
    expect(await registrarChegadaAcao(amarelo, form({ intencao: 'receber', rastreio: PEDIDO }))).toMatchObject({
      tipo: 'aviso',
      titulo: 'Este pacote já chegou',
      codigos: ['DEV-000002'],
    });
  });

  it('"Fale com o Gestor" de A (pelo rastreio) não ganhou a proteção: o pedido pela câmera mostra a ficha de B, como antes', async () => {
    mocks.receber.mockResolvedValueOnce({ tipo: 'bloqueada', codigo: 'DEV-000001', status: 'CANCELADA' });
    const gestor = await registrarChegadaAcao(INICIAL, form({ intencao: 'receber', rastreio: RASTREIO_A, origem: 'camera' }));
    expect(gestor).toMatchObject({ tipo: 'aviso', titulo: 'Fale com o Gestor' });
    mocks.receber.mockResolvedValue(escolher(PEDIDO, [['b', 'DEV-000002']], ['DEV-000001', 'DEV-000002']));
    mocks.fichas.mockResolvedValue([ficha('b', 'DEV-000002')]);
    expect(await registrarChegadaAcao(gestor, form({ intencao: 'receber', rastreio: PEDIDO, origem: 'camera' }))).toMatchObject({
      tipo: 'escolher',
      fichas: [{ codigo: 'DEV-000002' }],
    });
  });

  it('o "já chegou" depois de "Dar chegada" (outro celular deu antes) também fica diante do pedido pela câmera', async () => {
    mocks.darChegada.mockResolvedValueOnce({ tipo: 'ja_recebida', codigo: 'DEV-000001', status: 'AGUARDANDO_CONFERENCIA', recebidaEm: null, achadaPor: 'PEDIDO_ML' });
    const amarelo = await registrarChegadaAcao(INICIAL, form({ intencao: 'dar_chegada', devolucaoId: 'a', codigoLido: PEDIDO }));
    expect(amarelo).toMatchObject({ tipo: 'aviso', titulo: 'Este pacote já chegou' });
    mocks.receber.mockResolvedValue(escolher(PEDIDO, [['b', 'DEV-000002']], ['DEV-000001', 'DEV-000002']));
    expect(await registrarChegadaAcao(amarelo, form({ intencao: 'receber', rastreio: PEDIDO, origem: 'camera' }))).toEqual({
      ...amarelo,
      aindaEsperam: ['DEV-000002'],
    });
    expect(mocks.fichas).not.toHaveBeenCalled();
  });
});

describe('registrarChegadaAcao na Bancada (E29)', () => {
  it('a chegada registrada atualiza também a fila da Bancada', async () => {
    mocks.receber.mockResolvedValue({ tipo: 'recebidas', codigos: ['DEV-000001'], em: new Date('2026-11-27T10:30:00-03:00') });
    await registrarChegadaAcao(INICIAL, form({ intencao: 'receber', rastreio: 'BR1' }));
    expect(mocks.revalidar).toHaveBeenCalledWith('/bancada');
  });

  it('a não identificada ("Devolução de cliente") também', async () => {
    const { criarNaoIdentificada } = await import('@/modules/devolucoes/recebimento');
    vi.mocked(criarNaoIdentificada).mockResolvedValue({ id: 'n', codigo: 'DEV-000009', unidades: 0 });
    await registrarChegadaAcao(INICIAL, form({ intencao: 'criar_nao_identificada', rastreio: 'XYZ' }));
    expect(mocks.revalidar).toHaveBeenCalledWith('/bancada');
  });
});

describe('(extra, E31) a não identificada com o marketplace escolhido', () => {
  it('manda o canal escolhido ao serviço e o diz na mensagem; sem canal ("Não sei"), como antes', async () => {
    const { criarNaoIdentificada } = await import('@/modules/devolucoes/recebimento');
    vi.mocked(criarNaoIdentificada).mockClear();
    vi.mocked(criarNaoIdentificada).mockResolvedValue({ id: 'n', codigo: 'DEV-000009', unidades: 0 });
    const r = await registrarChegadaAcao(INICIAL, form({ intencao: 'criar_nao_identificada', rastreio: 'XYZ', canal: 'SHOPEE' }));
    expect(vi.mocked(criarNaoIdentificada).mock.calls[0][5]).toBe('SHOPEE');
    expect(r).toMatchObject({ tipo: 'sucesso', naoIdentificada: { id: 'n', codigo: 'DEV-000009' } });
    expect(r.tipo === 'sucesso' && r.mensagem).toContain('(marketplace: Shopee)');

    const semCanal = await registrarChegadaAcao(INICIAL, form({ intencao: 'criar_nao_identificada', rastreio: 'XYZ' }));
    expect(vi.mocked(criarNaoIdentificada).mock.calls[1][5]).toBeNull();
    expect(semCanal.tipo === 'sucesso' && semCanal.mensagem).not.toContain('marketplace');
  });

  it('recusa um canal que não existe, sem registrar nada', async () => {
    const { criarNaoIdentificada } = await import('@/modules/devolucoes/recebimento');
    vi.mocked(criarNaoIdentificada).mockClear();
    expect(await registrarChegadaAcao(INICIAL, form({ intencao: 'criar_nao_identificada', rastreio: 'XYZ', canal: 'OLX' }))).toEqual({
      tipo: 'erro',
      mensagem: 'Marketplace desconhecido. Escolha de novo.',
    });
    expect(criarNaoIdentificada).not.toHaveBeenCalled();
  });
});

describe('(extra, E32) a não identificada com os produtos informados pelo Operador', () => {
  async function criar() {
    const { criarNaoIdentificada } = await import('@/modules/devolucoes/recebimento');
    vi.mocked(criarNaoIdentificada).mockClear();
    return vi.mocked(criarNaoIdentificada);
  }
  function comProdutos(campos: Record<string, string>, eans: string[], quantidades: string[]): FormData {
    const dados = form(campos);
    eans.forEach((e) => dados.append('produtoEan', e));
    quantidades.forEach((q) => dados.append('produtoQuantidade', q));
    return dados;
  }

  it('manda os produtos validados (o mesmo EAN soma) e o pedido ao serviço; a mensagem diz as unidades e que não espera o Gestor', async () => {
    const criarNaoIdentificada = await criar();
    criarNaoIdentificada.mockResolvedValue({ id: 'n', codigo: 'DEV-000009', unidades: 3 });
    const r = await registrarChegadaAcao(
      INICIAL,
      comProdutos({ intencao: 'criar_nao_identificada', rastreio: 'XYZ', canal: 'SHOPEE', pedido: 'SP-1' }, ['789 1', '7892', '7891'], ['1', '1', '1']),
    );
    expect(criarNaoIdentificada.mock.calls[0][5]).toBe('SHOPEE');
    expect(criarNaoIdentificada.mock.calls[0][6]).toEqual({
      itens: [
        { ean: '7891', quantidade: 2 },
        { ean: '7892', quantidade: 1 },
      ],
      pedido: 'SP-1',
    });
    expect(r).toMatchObject({ tipo: 'sucesso', titulo: 'Chegada registrada', naoIdentificada: { id: 'n', codigo: 'DEV-000009', comUnidades: true } });
    expect(r.tipo === 'sucesso' && r.mensagem).toContain('3 unidades');
    expect(r.tipo === 'sucesso' && r.mensagem).toContain('não precisa esperar o Gestor');
  });

  it('quantidade fora de 1 a 99 e EAN longo demais são recusados sem criar nada', async () => {
    const criarNaoIdentificada = await criar();
    for (const quantidade of ['0', '100', 'a', '1.5', '']) {
      const r = await registrarChegadaAcao(INICIAL, comProdutos({ intencao: 'criar_nao_identificada', rastreio: 'XYZ', canal: 'SHOPEE' }, ['7891'], [quantidade]));
      expect(r.tipo).toBe('erro');
    }
    const longo = await registrarChegadaAcao(INICIAL, comProdutos({ intencao: 'criar_nao_identificada', rastreio: 'XYZ' }, ['1'.repeat(51)], ['1']));
    expect(longo).toMatchObject({ tipo: 'erro', mensagem: 'Leia ou digite o código de barras (até 50 caracteres).' });
    expect(criarNaoIdentificada).not.toHaveBeenCalled();
  });

  it('"sem informar produtos" ignora os campos e registra como na E31; o pedido já com devolução vira aviso', async () => {
    const criarNaoIdentificada = await criar();
    criarNaoIdentificada.mockResolvedValue({ id: 'n', codigo: 'DEV-000009', unidades: 0 });
    const dados = comProdutos({ intencao: 'criar_nao_identificada', rastreio: 'XYZ', canal: 'SHOPEE', semProdutos: '1' }, ['7891'], ['1']);
    await registrarChegadaAcao(INICIAL, dados);
    expect(criarNaoIdentificada.mock.calls[0][6]).toBeUndefined();
    criarNaoIdentificada.mockResolvedValue({ id: 'n', codigo: 'DEV-000010', unidades: 1, pedidoJaTem: 'DEV-000003' });
    const r = await registrarChegadaAcao(INICIAL, comProdutos({ intencao: 'criar_nao_identificada', rastreio: 'XYZ2', canal: 'SHOPEE', pedido: 'P1' }, ['7891'], ['1']));
    expect(r.tipo === 'sucesso' && r.mensagem).toContain('já tem a devolução DEV-000003');
  });
});

describe('(extra, E40, Suporte nº 132) o pacote sem nenhum número', () => {
  const ID_ENVIO = '5f0c1a52-8f3e-4c1e-9d2a-3b4c5d6e7f80';
  async function criar() {
    const { criarSemNumero, criarNaoIdentificada } = await import('@/modules/devolucoes/recebimento');
    vi.mocked(criarSemNumero).mockReset();
    vi.mocked(criarNaoIdentificada).mockClear();
    return vi.mocked(criarSemNumero);
  }
  function comProdutos(campos: Record<string, string>, eans: string[], quantidades: string[]): FormData {
    const dados = form(campos);
    eans.forEach((e) => dados.append('produtoEan', e));
    quantidades.forEach((q) => dados.append('produtoQuantidade', q));
    return dados;
  }

  it('manda a chave do envio, a empresa, o canal e os produtos ao serviço; sem rastreio; o cartão pede para escrever o código no pacote', async () => {
    const criarSemNumero = await criar();
    criarSemNumero.mockResolvedValue({ id: 'n', codigo: 'DEV-000011', unidades: 2 });
    const r = await registrarChegadaAcao(INICIAL, comProdutos({ intencao: 'criar_sem_numero', idEnvio: ID_ENVIO, canal: 'SHOPEE', pedido: 'SP-2' }, ['7891'], ['2']));
    const [, idEnvio, usuario, empresa, , canal, produtos] = criarSemNumero.mock.calls[0];
    expect([idEnvio, usuario.id, empresa, canal]).toEqual([ID_ENVIO, 'u1', 'empresa-teste', 'SHOPEE']);
    expect(produtos).toEqual({ itens: [{ ean: '7891', quantidade: 2 }], pedido: 'SP-2' });
    const { criarNaoIdentificada } = await import('@/modules/devolucoes/recebimento');
    expect(criarNaoIdentificada).not.toHaveBeenCalled();
    expect(mocks.revalidar).toHaveBeenCalledWith('/bancada');
    expect(r).toMatchObject({ tipo: 'sucesso', titulo: 'Chegada registrada', codigos: ['DEV-000011'], naoIdentificada: { id: 'n', codigo: 'DEV-000011', comUnidades: true } });
    expect(r.tipo === 'sucesso' && r.mensagem).toContain('pacote sem nenhum número');
    expect(r.tipo === 'sucesso' && r.mensagem).toContain('2 unidades (marketplace: Shopee)');
    expect(r.tipo === 'sucesso' && r.mensagem).toContain('não precisa esperar o Gestor');
    expect(r.tipo === 'sucesso' && r.nota).toBe('Escreva DEV-000011 no pacote: é o único número dele (extra).');
  });

  it('sem produtos ("Não sei"): sem canal e sem "Conferir agora" (o Gestor liga antes)', async () => {
    const criarSemNumero = await criar();
    criarSemNumero.mockResolvedValue({ id: 'n', codigo: 'DEV-000012', unidades: 0 });
    const r = await registrarChegadaAcao(INICIAL, comProdutos({ intencao: 'criar_sem_numero', idEnvio: ID_ENVIO, semProdutos: '1' }, ['7891'], ['1']));
    expect(criarSemNumero.mock.calls[0][5]).toBeNull();
    expect(criarSemNumero.mock.calls[0][6]).toBeUndefined();
    expect(r).toMatchObject({ tipo: 'sucesso', titulo: 'Pacote sem número registrado', naoIdentificada: { id: 'n', codigo: 'DEV-000012' } });
    expect(r.tipo === 'sucesso' && r.naoIdentificada?.comUnidades).toBeUndefined();
    expect(r.tipo === 'sucesso' && r.mensagem).toContain('o Gestor liga à venda e à empresa certas depois');
  });

  it('o mesmo envio repetido mostra o mesmo cartão e diz que nada foi criado de novo', async () => {
    const criarSemNumero = await criar();
    criarSemNumero.mockResolvedValue({ id: 'n', codigo: 'DEV-000013', unidades: 1, jaRegistrada: true });
    const r = await registrarChegadaAcao(INICIAL, comProdutos({ intencao: 'criar_sem_numero', idEnvio: ID_ENVIO }, ['7891'], ['1']));
    expect(r).toMatchObject({ tipo: 'sucesso', codigos: ['DEV-000013'] });
    expect(r.tipo === 'sucesso' && r.nota).toContain('nada foi criado de novo');
  });

  it('canal inválido e produto inválido são recusados sem chamar o serviço; o erro do serviço vai para a tela', async () => {
    const criarSemNumero = await criar();
    expect(await registrarChegadaAcao(INICIAL, form({ intencao: 'criar_sem_numero', idEnvio: ID_ENVIO, canal: 'OLX' }))).toEqual({
      tipo: 'erro',
      mensagem: 'Marketplace desconhecido. Escolha de novo.',
    });
    expect((await registrarChegadaAcao(INICIAL, comProdutos({ intencao: 'criar_sem_numero', idEnvio: ID_ENVIO }, ['7891'], ['0']))).tipo).toBe('erro');
    expect(criarSemNumero).not.toHaveBeenCalled();
    criarSemNumero.mockRejectedValue(new ErroDevolucao('Não deu para registrar. Toque em "Pacote sem nenhum número" de novo.'));
    expect(await registrarChegadaAcao(INICIAL, comProdutos({ intencao: 'criar_sem_numero', idEnvio: 'x' }, ['7891'], ['1']))).toEqual({
      tipo: 'erro',
      mensagem: 'Não deu para registrar. Toque em "Pacote sem nenhum número" de novo.',
    });
  });
});

describe('(extra, revisão da E29) o código desconhecido pela câmera com o cartão que fica na tela', () => {
  const VERDE: EstadoRecebimento = { tipo: 'sucesso', titulo: 'Chegada registrada', mensagem: 'DEV-000001 · 27/11/2026 10:30', codigos: ['DEV-000001'] };
  const AMARELO: EstadoRecebimento = {
    tipo: 'aviso',
    titulo: 'Este pacote já chegou',
    mensagem: 'DEV-000001 já tinha chegado. Status: Aguardando conferência.',
    codigos: ['DEV-000001'],
    jaChegou: true,
  };
  const GESTOR: EstadoRecebimento = { tipo: 'aviso', titulo: 'Fale com o Gestor', mensagem: 'DEV-000001 está cancelada.', codigos: ['DEV-000001'] };
  const ENVIO_NOVO = '48609944489';

  it('o verde e o amarelo "já chegou" ficam (o mesmo estado): o envio novo do armazém é a mesma etiqueta', async () => {
    mocks.receber.mockResolvedValue({ tipo: 'nao_encontrada', rastreio: ENVIO_NOVO });
    for (const cartao of [VERDE, AMARELO]) {
      expect(await registrarChegadaAcao(cartao, form({ intencao: 'receber', rastreio: ENVIO_NOVO, origem: 'camera' }))).toBe(cartao);
    }
  });

  it('pelo campo, depois do "Próximo pacote" (proximo=1), sem cartão ou com o "Fale com o Gestor": a pergunta aparece', async () => {
    mocks.receber.mockResolvedValue({ tipo: 'nao_encontrada', rastreio: ENVIO_NOVO });
    const pergunta = { tipo: 'nao_encontrada', rastreio: ENVIO_NOVO };
    expect(await registrarChegadaAcao(VERDE, form({ intencao: 'receber', rastreio: ENVIO_NOVO }))).toEqual(pergunta);
    expect(await registrarChegadaAcao(VERDE, form({ intencao: 'receber', rastreio: ENVIO_NOVO, origem: 'camera', proximo: '1' }))).toEqual(pergunta);
    expect(await registrarChegadaAcao(INICIAL, form({ intencao: 'receber', rastreio: ENVIO_NOVO, origem: 'camera' }))).toEqual(pergunta);
    expect(await registrarChegadaAcao(GESTOR, form({ intencao: 'receber', rastreio: ENVIO_NOVO, origem: 'camera' }))).toEqual(pergunta);
  });

  it('o QR longo demais pela câmera com o cartão: o cartão fica (nada é procurado); pelo campo, o erro aparece', async () => {
    const qr = 'X'.repeat(61);
    expect(await registrarChegadaAcao(VERDE, form({ intencao: 'receber', rastreio: qr, origem: 'camera' }))).toBe(VERDE);
    expect(mocks.receber).not.toHaveBeenCalled();
    mocks.receber.mockRejectedValue(new ErroDevolucao('Código de rastreamento longo demais.'));
    expect(await registrarChegadaAcao(VERDE, form({ intencao: 'receber', rastreio: qr }))).toEqual({ tipo: 'erro', mensagem: 'Código de rastreamento longo demais.' });
  });

  it('a outra devolução achada pela câmera continua trocando o cartão (uma chegada nova)', async () => {
    mocks.receber.mockResolvedValue({ tipo: 'recebidas', codigos: ['DEV-000002'], em: new Date('2026-11-27T10:31:00-03:00') });
    expect(await registrarChegadaAcao(VERDE, form({ intencao: 'receber', rastreio: 'BR2', origem: 'camera' }))).toMatchObject({ tipo: 'sucesso', codigos: ['DEV-000002'] });
  });
});

describe('(extra, revisão da E29) o código do sistema (DEV-… ou RF-…) digitado no campo', () => {
  it('nunca vira "De onde veio este pacote?": nada é procurado nem registrado', async () => {
    mocks.devolucaoPeloCodigo.mockResolvedValue({ codigo: 'DEV-000123', status: 'AGUARDANDO_CONFERENCIA', naoIdentificada: false, conferenteId: null, unidades: 1 });
    const estado = await registrarChegadaAcao(INICIAL, form({ intencao: 'receber', rastreio: ' dev-000123 ' }));
    expect(estado).toMatchObject({ tipo: 'codigo_interno', titulo: 'Esta é a devolução DEV-000123', conferir: 'DEV-000123', codigos: ['DEV-000123'] });
    expect(mocks.devolucaoPeloCodigo).toHaveBeenCalledWith({ db: true }, 'DEV-000123');
    expect(mocks.receber).not.toHaveBeenCalled();
  });

  it('cada situação da devolução: espera o pacote, em conferência (de quem leu ou de outro), cancelada, outra etapa e não encontrada', async () => {
    const ler = async (status: string, extra: Record<string, unknown> = {}) => {
      mocks.devolucaoPeloCodigo.mockResolvedValue({ codigo: 'DEV-000123', status, naoIdentificada: false, conferenteId: null, unidades: 1, ...extra });
      return registrarChegadaAcao(INICIAL, form({ intencao: 'receber', rastreio: 'DEV-000123' }));
    };
    expect(await ler('PENDENTE_CHEGADA')).toMatchObject({
      titulo: 'Ainda espera o pacote',
      mensagem: 'DEV-000123 ainda espera o pacote. Leia a etiqueta do pacote (rastreio ou número do pedido).',
    });
    expect(await ler('EM_CONFERENCIA', { conferenteId: 'u1' })).toMatchObject({ mensagem: 'Está em conferência com você.', conferir: 'DEV-000123' });
    expect(await ler('EM_CONFERENCIA', { conferenteId: 'outro' })).not.toHaveProperty('conferir');
    expect(await ler('AGUARDANDO_CONFERENCIA', { naoIdentificada: true, unidades: 0 })).not.toHaveProperty('conferir');
    // (E32) Com as unidades que o Operador informou, a não identificada já pode ser conferida.
    expect(await ler('AGUARDANDO_CONFERENCIA', { naoIdentificada: true, unidades: 2 })).toMatchObject({ conferir: 'DEV-000123' });
    expect(await ler('CANCELADA')).toMatchObject({ titulo: 'Fale com o Gestor', mensagem: 'DEV-000123 está cancelada. Separe o pacote e avise o Gestor.' });
    expect(await ler('AGUARDANDO_NF')).toMatchObject({ titulo: 'Devolução DEV-000123', mensagem: 'Status: Aguardando NF.' });
    mocks.devolucaoPeloCodigo.mockResolvedValue(null);
    expect(await registrarChegadaAcao(INICIAL, form({ intencao: 'receber', rastreio: 'DEV-000999' }))).toEqual({ tipo: 'erro', mensagem: 'Devolução DEV-000999 não encontrada.' });
  });

  it('a retirada: a Aberta tem "Continuar"; a Conferida, "Ver a retirada"; a que não existe, não encontrada', async () => {
    mocks.obterRetirada.mockResolvedValue({ codigo: 'RF-000012', situacao: 'ABERTA' });
    expect(await registrarChegadaAcao(INICIAL, form({ intencao: 'receber', rastreio: 'RF-000012' }))).toMatchObject({
      tipo: 'codigo_interno',
      titulo: 'Esta é a retirada RF-000012',
      retirada: { codigo: 'RF-000012', rotulo: 'Continuar' },
    });
    mocks.obterRetirada.mockResolvedValue({ codigo: 'RF-000012', situacao: 'CONFERIDA' });
    expect(await registrarChegadaAcao(INICIAL, form({ intencao: 'receber', rastreio: 'RF-000012' }))).toMatchObject({
      mensagem: 'Esta Retirada do Full está conferida.',
      retirada: { codigo: 'RF-000012', rotulo: 'Ver a retirada' },
    });
    mocks.obterRetirada.mockResolvedValue(null);
    expect(await registrarChegadaAcao(INICIAL, form({ intencao: 'receber', rastreio: 'RF-000013' }))).toEqual({ tipo: 'erro', mensagem: 'Retirada RF-000013 não encontrada.' });
    expect(mocks.receber).not.toHaveBeenCalled();
  });
});
