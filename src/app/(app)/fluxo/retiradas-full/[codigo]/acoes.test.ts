import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FichaVenda } from '@/modules/mercado-livre/ficha-venda';

const mocks = vi.hoisted(() => ({
  procurar: vi.fn(),
  darChegada: vi.fn(),
  criarPeloPedido: vi.fn(),
  fichas: vi.fn(),
  revalidar: vi.fn(),
  decidir: vi.fn(),
  dividir: vi.fn(),
  juntar: vi.fn(),
  separar: vi.fn(),
  semDefeito: vi.fn(),
  enviar: vi.fn(),
  guardar: vi.fn(),
  pedido: vi.fn(),
  itens: vi.fn(async (): Promise<{ id: string; pedidoMl: string | null }[]> => []),
  motivos: vi.fn(),
  adiantar: vi.fn(),
  naHora: vi.fn(async () => 'ja_lida'),
}));
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidar }));
vi.mock('@/db', () => ({ obterDb: () => ({ db: true }) }));
const usuarioDaVez = vi.hoisted(() => ({ perfil: 'OPERADOR' }));
vi.mock('@/modules/auth/servidor', () => ({ exigirPermissao: vi.fn(async () => ({ id: 'u1', perfil: usuarioDaVez.perfil })) }));
vi.mock('@/modules/retiradas/retiradas', () => ({
  procurarPelaEtiquetaAmarela: mocks.procurar,
  darChegadaPelaEtiquetaAmarela: mocks.darChegada,
  criarPeloPedidoMLEDarChegada: mocks.criarPeloPedido,
  alterarQuantidade: vi.fn(),
  biparProduto: vi.fn(),
  concluirRetirada: vi.fn(),
  removerItem: vi.fn(),
  decidirDestinoItem: mocks.decidir,
  dividirItem: mocks.dividir,
  juntarItem: mocks.juntar,
  itensSemDefeito: vi.fn(async () => []),
  separarItem: mocks.separar,
  marcarSemDefeito: mocks.semDefeito,
  processoDaRetirada: vi.fn(async () => ({ empresaId: 'e1' })),
  informarPedidoDoItem: mocks.pedido,
}));
vi.mock('@/modules/retiradas/enviar-analise', async (original) => ({
  ...(await original<typeof import('@/modules/retiradas/enviar-analise')>()),
  enviarRetiradaParaAnalise: mocks.enviar,
}));
vi.mock('@/modules/retiradas/guardar', () => ({ guardarRetirada: mocks.guardar }));
vi.mock('@/modules/retiradas/consultas', () => ({ listarItensRetirada: mocks.itens }));
vi.mock('@/modules/retiradas/motivo-do-pedido', () => ({
  motivosDosItensDaRetirada: mocks.motivos,
  contaDaRetirada: vi.fn(async () => 'loja-1'),
  lerReclamacaoDoItemNaHora: mocks.naHora,
}));
vi.mock('@/modules/mercado-livre/pedidos-reclamacoes', () => ({ adiantarBuscaDosPedidos: mocks.adiantar }));
vi.mock('@/modules/fila/fila', () => ({ obterFila: () => ({ fila: true }) }));
vi.mock('@/modules/mercado-livre/ficha-venda', () => ({ fichasDasDevolucoes: mocks.fichas }));
vi.mock('@/modules/empresas/acesso', () => ({ exigirAcessoRetirada: vi.fn(async () => ({ empresaId: 'e1' })) }));

import { ErroDevolucao } from '@/modules/devolucoes/erros';
import { ErroRetirada } from '@/modules/retiradas/erros';
import { ErroPendenciasRetirada } from '@/modules/retiradas/enviar-analise';
import {
  criarPeloPedidoMLEtiquetaAmarelaAcao,
  darChegadaEtiquetaAmarelaAcao,
  destinoAcao,
  dividirAcao,
  enviarParaAnaliseAcao,
  guardarAcao,
  juntarAcao,
  pedidoDoItemAcao,
  procurarEtiquetaAmarelaAcao,
  semDefeitoAcao,
  separarAcao,
} from './acoes';

const PEDIDO = '2000018992531744';

function ficha(devolucaoId: string, codigo: string): FichaVenda {
  return { devolucaoId, codigo, status: 'NO_CD_MARKETPLACE', conta: null, motivo: null, situacaoReclamacao: null, temReclamacao: true, vendas: [], produtos: [] };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('etiqueta amarela na Retirada do Full (extra, E27)', () => {
  it('procurar: achada pelo pedido, a ficha (ou a lista), sem registrar nada', async () => {
    mocks.procurar.mockResolvedValue({ tipo: 'escolher', codigoLido: PEDIDO, ids: ['a'], achadaPor: 'PEDIDO_ML' });
    mocks.fichas.mockResolvedValue([ficha('a', 'DEV-000071')]);
    expect(await procurarEtiquetaAmarelaAcao('r1', ` ${PEDIDO} `)).toMatchObject({ tipo: 'escolher', codigoLido: PEDIDO, fichas: [{ codigo: 'DEV-000071' }] });
    expect(mocks.procurar).toHaveBeenCalledWith({ db: true }, 'r1', ` ${PEDIDO} `, { id: 'u1', perfil: 'OPERADOR' });
    expect(mocks.darChegada).not.toHaveBeenCalled();
  });

  it('procurar: não achou, já chegou ou bloqueada, cada uma com a sua mensagem', async () => {
    mocks.procurar.mockResolvedValueOnce({ tipo: 'nao_encontrada', rastreio: PEDIDO });
    expect(await procurarEtiquetaAmarelaAcao('r1', PEDIDO)).toEqual({
      tipo: 'erro',
      mensagem: `Nenhuma devolução do ML com o pedido ${PEDIDO}. Confira o número na etiqueta amarela.`,
    });
    mocks.procurar.mockResolvedValueOnce({ tipo: 'ja_recebida', codigo: 'DEV-000071', status: 'AGUARDANDO_CONFERENCIA', recebidaEm: null, achadaPor: 'PEDIDO_ML' });
    expect(await procurarEtiquetaAmarelaAcao('r1', PEDIDO)).toEqual({
      tipo: 'aviso',
      titulo: 'Este pacote já chegou',
      mensagem: 'DEV-000071 já tinha chegado. Status: Aguardando conferência.',
      codigos: ['DEV-000071'],
    });
    mocks.procurar.mockResolvedValueOnce({ tipo: 'bloqueada', codigo: 'DEV-000071', status: 'EXTRAVIADA', achadaPor: 'PEDIDO_ML' });
    expect(await procurarEtiquetaAmarelaAcao('r1', PEDIDO)).toMatchObject({
      tipo: 'aviso',
      titulo: 'Fale com o Gestor',
      mensagem: 'DEV-000071 está extraviada. Separe o pacote e avise o Gestor.',
    });
  });

  it('"Dar chegada nesta devolução": registra pela retirada e avisa que não entra nos itens', async () => {
    mocks.darChegada.mockResolvedValue({
      tipo: 'recebidas',
      codigos: ['DEV-000071'],
      em: new Date('2026-11-24T10:30:00-03:00'),
      achadaPor: 'PEDIDO_ML',
      doArmazemML: ['DEV-000071'],
    });
    expect(await darChegadaEtiquetaAmarelaAcao('r1', 'a', PEDIDO)).toEqual({
      tipo: 'chegada',
      codigos: ['DEV-000071'],
      mensagem: 'DEV-000071 · voltou do armazém do ML (extra) · 24/11/2026 10:30',
    });
    expect(mocks.darChegada).toHaveBeenCalledWith({ db: true }, 'r1', { devolucaoId: 'a', codigoLido: PEDIDO }, { id: 'u1', perfil: 'OPERADOR' });
    expect(mocks.revalidar).toHaveBeenCalledWith('/fluxo');
  });

  it('erros de regra (da retirada ou da devolução) vão para a tela', async () => {
    mocks.darChegada.mockRejectedValueOnce(new ErroRetirada('Esta retirada já foi conferida.'));
    expect(await darChegadaEtiquetaAmarelaAcao('r1', 'a', PEDIDO)).toEqual({ tipo: 'erro', mensagem: 'Esta retirada já foi conferida.' });
    mocks.procurar.mockRejectedValueOnce(new ErroDevolucao('O número do pedido tem só algarismos.'));
    expect(await procurarEtiquetaAmarelaAcao('r1', 'AB')).toEqual({ tipo: 'erro', mensagem: 'O número do pedido tem só algarismos.' });
  });
});

describe('etiqueta amarela pelo pedido do ML (extra, 08/12)', () => {
  const PEDIDO_ML = '2000018490532372';
  const venda = {
    pedidoId: PEDIDO_ML,
    vendidaEm: new Date('2026-09-16T13:20:00Z'),
    situacao: 'paid',
    situacaoEnvio: null,
    itens: [{ anuncioId: 'MLB111', titulo: 'Brinquedo dinossauro', sku: '104824', variacaoId: null, quantidade: 1, valorUnitario: 99.9 }],
  };

  it('procurar: o pedido lido no ML vira o cartão (data em Brasília, título, SKU e quantidade), sem o valor', async () => {
    mocks.procurar.mockResolvedValue({ tipo: 'pedido_no_ml', codigoLido: PEDIDO_ML.slice(1), venda });
    expect(await procurarEtiquetaAmarelaAcao('r1', PEDIDO_ML.slice(1))).toEqual({
      tipo: 'pedido_no_ml',
      codigoLido: PEDIDO_ML.slice(1),
      lidaEm: expect.any(Number),
      pedido: PEDIDO_ML,
      vendidaEm: '16/09/2026 10:20',
      itens: [{ titulo: 'Brinquedo dinossauro', sku: '104824', quantidade: 1 }],
    });
  });

  it('procurar: o pedido de outra conta e o ML fora do ar, cada um com a sua mensagem', async () => {
    mocks.procurar.mockResolvedValueOnce({ tipo: 'pedido_fora_da_conta', pedido: PEDIDO_ML, empresa: 'Megadino 2' });
    expect(await procurarEtiquetaAmarelaAcao('r1', PEDIDO_ML)).toEqual({
      tipo: 'erro',
      mensagem: `O pedido ${PEDIDO_ML} não é da conta Megadino 2 no Mercado Livre. Confira o número na etiqueta amarela e a empresa da retirada.`,
    });
    mocks.procurar.mockResolvedValueOnce({ tipo: 'ml_indisponivel', pedido: PEDIDO_ML });
    expect(await procurarEtiquetaAmarelaAcao('r1', PEDIDO_ML)).toEqual({ tipo: 'erro', mensagem: 'O Mercado Livre não respondeu agora. Tente de novo em 1 minuto.' });
  });

  it('(extra, 11/12) procurar: o pedido é de outra empresa que a pessoa acessa; só o Gestor ganha o atalho do "Mudar de empresa"', async () => {
    const dona = { id: 'g', nome: 'GENERAL', codigoSacola: 'IDMS' };
    const mensagem = `O pedido ${PEDIDO_ML} é da empresa GENERAL, não da IDMSHOP. Peça ao Gestor para mudar a empresa desta retirada (Corrigir › Mudar de empresa).`;
    mocks.procurar.mockResolvedValue({ tipo: 'pedido_de_outra_empresa', pedido: PEDIDO_ML, empresa: 'IDMSHOP', dona });
    expect(await procurarEtiquetaAmarelaAcao('r1', PEDIDO_ML)).toEqual({ tipo: 'outra_empresa_ml', mensagem, dona: 'GENERAL', podeMudar: false });
    usuarioDaVez.perfil = 'GESTOR';
    try {
      expect(await procurarEtiquetaAmarelaAcao('r1', PEDIDO_ML)).toEqual({ tipo: 'outra_empresa_ml', mensagem, dona: 'GENERAL', podeMudar: true });
    } finally {
      usuarioDaVez.perfil = 'OPERADOR';
    }
  });

  it('"Criar a devolução e dar chegada": só a retirada e o número vão ao serviço; a chegada vem marcada como criada', async () => {
    mocks.criarPeloPedido.mockResolvedValue({ tipo: 'recebidas', codigos: ['DEV-000900'], em: new Date('2026-12-08T11:00:00-03:00'), achadaPor: 'PEDIDO_ML' });
    expect(await criarPeloPedidoMLEtiquetaAmarelaAcao('r1', ` ${PEDIDO_ML} `)).toEqual({
      tipo: 'chegada',
      codigos: ['DEV-000900'],
      mensagem: 'DEV-000900 · 08/12/2026 11:00',
      criada: true,
    });
    expect(mocks.criarPeloPedido).toHaveBeenCalledWith({ db: true }, 'r1', ` ${PEDIDO_ML} `, { id: 'u1', perfil: 'OPERADOR' });
    expect(mocks.revalidar).toHaveBeenCalledWith('/fluxo');
  });

  it('"Criar a devolução e dar chegada": a devolução que apareceu no sistema volta como a ficha; a recusa vira mensagem', async () => {
    mocks.criarPeloPedido.mockResolvedValueOnce({ tipo: 'escolher', codigoLido: PEDIDO_ML, ids: ['a'], codigos: ['DEV-000071'], codigosDoPedido: ['DEV-000071'], achadaPor: 'PEDIDO_ML' });
    mocks.fichas.mockResolvedValue([ficha('a', 'DEV-000071')]);
    expect(await criarPeloPedidoMLEtiquetaAmarelaAcao('r1', PEDIDO_ML)).toMatchObject({ tipo: 'escolher', fichas: [{ codigo: 'DEV-000071' }] });
    mocks.criarPeloPedido.mockRejectedValueOnce(new ErroRetirada('Esta retirada já foi conferida.'));
    expect(await criarPeloPedidoMLEtiquetaAmarelaAcao('r1', PEDIDO_ML)).toEqual({ tipo: 'erro', mensagem: 'Esta retirada já foi conferida.' });
  });
});

describe('destino do item da retirada (extra, E30)', () => {
  it('passa a escolha ao serviço e devolve a lista atualizada; a recusa vira mensagem', async () => {
    expect(await destinoAcao('r1', 'i1', { destino: 'PROBLEMA', motivo: 'USADO', observacao: 'sem caixa' })).toEqual({ ok: true, itens: [], semDefeito: [] });
    expect(mocks.decidir).toHaveBeenCalledWith({ db: true }, 'r1', 'i1', { destino: 'PROBLEMA', motivo: 'USADO', observacao: 'sem caixa' }, { id: 'u1', perfil: 'OPERADOR' });
    mocks.decidir.mockRejectedValue(new ErroRetirada('Escolha o motivo do Estoque Problema.'));
    expect(await destinoAcao('r1', 'i1', { destino: 'PROBLEMA', motivo: null, observacao: '' })).toEqual({ ok: false, mensagem: 'Escolha o motivo do Estoque Problema.' });
  });
});

describe('dividir e juntar o item da retirada (extra, E30)', () => {
  it('passa a divisão ao serviço e devolve a lista; a recusa vira mensagem', async () => {
    expect(await dividirAcao('r1', 'i1', { quantidade: 1, motivo: 'USADO', observacao: 'x' })).toEqual({ ok: true, itens: [], semDefeito: [] });
    expect(mocks.dividir).toHaveBeenCalledWith({ db: true }, 'r1', 'i1', { quantidade: 1, motivo: 'USADO', observacao: 'x' }, { id: 'u1', perfil: 'OPERADOR' });
    mocks.dividir.mockRejectedValue(new ErroRetirada('Só dá para dividir um item com 2 ou mais unidades.'));
    expect(await dividirAcao('r1', 'i1', { quantidade: 1, motivo: null, observacao: '' })).toEqual({ ok: false, mensagem: 'Só dá para dividir um item com 2 ou mais unidades.' });
  });

  it('juntar chama o serviço com a linha', async () => {
    expect(await juntarAcao('r1', 'i2')).toEqual({ ok: true, itens: [], semDefeito: [] });
    expect(mocks.juntar).toHaveBeenCalledWith({ db: true }, 'r1', 'i2', { id: 'u1', perfil: 'OPERADOR' });
  });
});

describe('fluxo novo da retirada (extra, E35)', () => {
  it('separar e "Sem defeito" passam ao serviço e devolvem a lista com os itens "Sem defeito"', async () => {
    expect(await separarAcao('r1', 'i1', 2)).toEqual({ ok: true, itens: [], semDefeito: [] });
    expect(mocks.separar).toHaveBeenCalledWith({ db: true }, 'r1', 'i1', { quantidade: 2 }, { id: 'u1', perfil: 'OPERADOR' });
    expect(await semDefeitoAcao('r1', 'i1', true)).toEqual({ ok: true, itens: [], semDefeito: [] });
    expect(mocks.semDefeito).toHaveBeenCalledWith({ db: true }, { retiradaId: 'r1', itemId: 'i1', semDefeito: true }, { id: 'u1', perfil: 'OPERADOR' });
  });

  it('enviar: o Operador volta à Bancada da empresa com o aviso; o que falta vira a lista de erros', async () => {
    mocks.enviar.mockResolvedValueOnce({ dadosVersao: 1 });
    expect(await enviarParaAnaliseAcao('r1', 'RF-000001')).toEqual({ ok: true, destino: '/bancada?enviada=RF-000001&empresa=e1' });
    mocks.enviar.mockRejectedValueOnce(new ErroPendenciasRetirada(['Etiqueta da retirada', 'Item 1 (SKU 9): falta 1 foto']));
    expect(await enviarParaAnaliseAcao('r1', 'RF-000001')).toEqual({ ok: false, erros: ['Falta: Etiqueta da retirada.', 'Falta: Item 1 (SKU 9): falta 1 foto.'] });
    expect(await enviarParaAnaliseAcao('r1', 'DEV-000001')).toEqual({ ok: false, erros: ['Retirada não encontrada.'] });
  });

  it('"Guardei": passa as versões e volta à Bancada; a recusa vira erro', async () => {
    mocks.guardar.mockResolvedValueOnce({ situacao: 'CONFERIDA' });
    expect(await guardarAcao('r1', 'RF-000001', { dadosVersao: 1, decisaoVersao: 2 })).toEqual({ ok: true, destino: '/bancada?guardada=RF-000001&empresa=e1' });
    expect(mocks.guardar).toHaveBeenCalledWith({ db: true }, { retiradaId: 'r1', dadosVersao: 1, decisaoVersao: 2 }, { id: 'u1', perfil: 'OPERADOR' });
    mocks.guardar.mockRejectedValueOnce(new ErroRetirada('A decisão mudou. Confira e guarde de novo.'));
    expect(await guardarAcao('r1', 'RF-000001', { dadosVersao: 1, decisaoVersao: 1 })).toEqual({ ok: false, erros: ['A decisão mudou. Confira e guarde de novo.'] });
  });
});

describe('(extra, 14/12) pedido da etiqueta amarela no item', () => {
  it('grava pelo serviço e devolve o motivo dos itens com pedido', async () => {
    mocks.itens.mockResolvedValueOnce([{ id: 'i1', pedidoMl: PEDIDO }]);
    const achado = { tipo: 'achado', pedido: PEDIDO, motivo: { motivoReclamacao: 'Defeito', motivoAnotado: null, mensagens: [], chatPosVenda: [] } };
    mocks.motivos.mockResolvedValueOnce({ i1: achado });
    expect(await pedidoDoItemAcao('r1', 'i1', PEDIDO)).toEqual({ ok: true, itens: [{ id: 'i1', pedidoMl: PEDIDO }], semDefeito: [], motivos: { i1: achado } });
    expect(mocks.pedido).toHaveBeenCalledWith({ db: true }, { retiradaId: 'r1', itemId: 'i1', pedido: PEDIDO }, { id: 'u1', perfil: 'OPERADOR' });
    expect(mocks.adiantar).not.toHaveBeenCalled();
    // (extra, 14/12) Depois de gravar, a leitura na hora das mensagens da reclamação (antes de montar o motivo).
    expect(mocks.naHora).toHaveBeenCalledWith({ db: true }, { id: 'u1', perfil: 'OPERADOR' }, 'r1', 'i1');
    expect(mocks.naHora.mock.invocationCallOrder[0]).toBeLessThan(mocks.motivos.mock.invocationCallOrder[0]);
  });

  it('(extra, 14/12) tirar o pedido não lê nada na hora', async () => {
    mocks.naHora.mockClear();
    expect(await pedidoDoItemAcao('r1', 'i1', '  ')).toMatchObject({ ok: true });
    expect(mocks.naHora).not.toHaveBeenCalled();
  });

  it('sem reclamação e com a busca das antigas em andamento, adianta a busca da conta (a tela não espera)', async () => {
    mocks.itens.mockResolvedValueOnce([{ id: 'i1', pedidoMl: PEDIDO }]);
    mocks.motivos.mockResolvedValueOnce({ i1: { tipo: 'nao_achado', pedido: PEDIDO, buscando: true } });
    mocks.adiantar.mockRejectedValueOnce(new Error('fila fora'));
    const erro = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await pedidoDoItemAcao('r1', 'i1', PEDIDO)).toMatchObject({ ok: true, motivos: { i1: { tipo: 'nao_achado', buscando: true } } });
    expect(mocks.adiantar).toHaveBeenCalledWith({ db: true }, { fila: true }, 'loja-1', expect.any(Date));
    expect(erro).toHaveBeenCalledTimes(1);
    erro.mockRestore();
  });

  it('a recusa do serviço vira erro na tela', async () => {
    mocks.pedido.mockRejectedValueOnce(new ErroRetirada('Esse é o número do triage (o do QR).'));
    mocks.naHora.mockClear();
    expect(await pedidoDoItemAcao('r1', 'i1', '1000123456789')).toEqual({ ok: false, mensagem: 'Esse é o número do triage (o do QR).' });
    expect(mocks.naHora).not.toHaveBeenCalled();
  });
});
