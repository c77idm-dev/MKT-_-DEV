// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TRAVA_TOQUE_DUPLO_MS } from '@/components/venda/useTravaToqueDuplo';
import type { FichaVenda } from '@/modules/mercado-livre/ficha-venda';
import type { EstadoRecebimento } from './acoes';

const mocks = vi.hoisted(() => ({
  /** As respostas do servidor, na ordem; sem resposta na fila, devolve o estado anterior. */
  respostas: [] as unknown[],
  registrar: vi.fn(),
  criarRetirada: vi.fn(),
  abrirConferencia: vi.fn(),
  descricaoDoEan: vi.fn(),
  abrir: vi.fn(),
  fechar: vi.fn(),
  situacao: 'parada' as 'parada' | 'abrindo' | 'lendo',
  aoLer: null as null | ((codigo: string) => void),
  pontoFino: true,
}));
vi.mock('./acoes', () => ({ registrarChegadaAcao: mocks.registrar, descricaoDoEanAcao: mocks.descricaoDoEan }));
vi.mock('../retiradas-full/acoes', () => ({ criarRetiradaAcao: mocks.criarRetirada, procurarEmpresaPeloPedidoAcao: vi.fn() }));
vi.mock('../conferencia/acoes', () => ({ abrirConferenciaAcao: mocks.abrirConferencia }));
vi.mock('../../empresa/acoes', () => ({ trocarEmpresaAcao: vi.fn() }));
vi.mock('@/components/leitor/useLeitorCamera', () => ({
  useLeitorCamera: (aoLer: (codigo: string) => void) => {
    mocks.aoLer = aoLer;
    return { videoRef: { current: null }, situacao: mocks.situacao, erro: null, abrir: mocks.abrir, fechar: mocks.fechar };
  },
}));
vi.mock('@/components/midia/useFilaEnvios', () => ({ useManterFilaAtiva: () => undefined }));
vi.mock('@/components/conferencia/FotosPacote', () => ({ FotosPacote: () => <p>Fotos do pacote</p> }));

import { FormularioRecebimento } from './FormularioRecebimento';

const VERDE: EstadoRecebimento = { tipo: 'sucesso', titulo: 'Chegada registrada', mensagem: 'DEV-000001 · 27/11/2026 10:30', codigos: ['DEV-000001'] };
const VERDE_DUAS: EstadoRecebimento = {
  tipo: 'sucesso',
  titulo: 'Chegada registrada',
  mensagem: 'DEV-000001, DEV-000002 · 27/11/2026 10:30',
  codigos: ['DEV-000001', 'DEV-000002'],
};
const AMARELO: EstadoRecebimento = {
  tipo: 'aviso',
  titulo: 'Este pacote já chegou',
  mensagem: 'DEV-000001 já tinha chegado em 27/11/2026 10:30. Status: Aguardando conferência.',
  codigos: ['DEV-000001'],
  jaChegou: true,
};

function ficha(devolucaoId: string, codigo: string): FichaVenda {
  return { devolucaoId, codigo, status: 'NO_CD_MARKETPLACE', conta: null, motivo: null, situacaoReclamacao: null, temReclamacao: true, vendas: [], produtos: [] };
}

const campos = (dados: FormData) => Object.fromEntries(dados.entries());

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['performance'] });
  mocks.respostas = [];
  mocks.situacao = 'parada';
  mocks.pontoFino = true;
  mocks.registrar.mockReset().mockImplementation(async (anterior: EstadoRecebimento) => (mocks.respostas.shift() as EstadoRecebimento | undefined) ?? anterior);
  mocks.criarRetirada.mockReset().mockResolvedValue({ erro: null });
  mocks.abrirConferencia.mockReset().mockResolvedValue({ erros: [] });
  mocks.descricaoDoEan.mockReset().mockImplementation(async (ean: string) => (ean === '7891000100103' ? { descricao: 'Fone Bluetooth', sku: 'FONE-1' } : { descricao: null, sku: null }));
  mocks.abrir.mockReset();
  mocks.fechar.mockReset();
  window.matchMedia = ((consulta: string) => ({ matches: consulta === '(pointer: fine)' ? mocks.pontoFino : false })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

/** Abre a Bancada ("Chegou um pacote") e lê o código pelo campo. */
async function lerPeloCampo(codigo: string) {
  if (!screen.queryByLabelText('Código de Rastreamento')) fireEvent.click(screen.getByRole('button', { name: 'Chegou um pacote' }));
  fireEvent.change(screen.getByLabelText('Código de Rastreamento'), { target: { value: codigo } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Registrar chegada' })));
}

/** Espera a trava do toque duplo (0,7 s) dos botões que acabaram de aparecer. */
function passarTrava() {
  act(() => vi.advanceTimersByTime(TRAVA_TOQUE_DUPLO_MS));
}

/** (extra, 11/12) Uma empresa só: o "De qual empresa é esta sacola?" já vem com ela, e a retirada nasce no "Abrir retirada na X". */
const UMA = { id: '33333333-3333-4333-8333-333333333333', nome: 'Empresa Única', codigoSacola: null };

/** (extra, 11/12) "É retirada do Full" abre a escolha da empresa; "Abrir retirada na X" cria (cada botão vale 0,7 s depois de aparecer). */
async function abrirRetiradaNa(nome: string) {
  passarTrava();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'É retirada do Full' })));
  passarTrava();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: `Abrir retirada na ${nome}` })));
}

const SEM_PRODUTOS = 'Registrar sem informar produtos (o Gestor liga depois)';

/** (E31) "Devolução de cliente" abre a escolha do marketplace; o botão escolhido vale 0,7 s depois de aparecer. (E32) Ele abre "Quais produtos vieram?". */
async function abrirProdutos(nome: string) {
  passarTrava();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Devolução de cliente' })));
  passarTrava();
  await act(async () => fireEvent.click(screen.getByRole('button', { name: nome })));
  passarTrava();
}

/** (E31, E32) O caminho da E31: escolhe o marketplace e registra sem informar produtos (o Gestor liga depois). */
async function escolherMarketplace(nome: string) {
  await abrirProdutos(nome);
  await act(async () => fireEvent.click(screen.getByRole('button', { name: SEM_PRODUTOS })));
}

/** (E32) Digita um EAN no campo da lista e soma. */
async function somarEan(ean: string) {
  fireEvent.change(screen.getByLabelText('EAN do produto'), { target: { value: ean } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Adicionar' })));
}

describe('"Chegou um pacote" (Bancada, E29)', () => {
  it('no começo só o botão grande; o toque abre o campo e, no celular, a câmera', () => {
    mocks.pontoFino = false;
    render(<FormularioRecebimento />);
    const botao = screen.getByRole('button', { name: 'Chegou um pacote' });
    expect(screen.queryByLabelText('Código de Rastreamento')).toBeNull();
    fireEvent.click(botao);
    expect(screen.getByLabelText('Código de Rastreamento')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Ler com a câmera' })).toBeTruthy();
    expect(mocks.abrir).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Chegou um pacote' })).toBeNull();
  });

  it('no computador (leitor USB ou teclado) o toque abre o campo com o foco nele, sem abrir a câmera', () => {
    render(<FormularioRecebimento />);
    fireEvent.click(screen.getByRole('button', { name: 'Chegou um pacote' }));
    expect(document.activeElement).toBe(screen.getByLabelText('Código de Rastreamento'));
    expect(mocks.abrir).not.toHaveBeenCalled();
  });
});

describe('depois da chegada (Bancada, E29)', () => {
  it('pelo rastreio: o cartão verde com "Conferir agora" e "Próximo pacote"; "Conferir agora" abre a conferência dessa devolução', async () => {
    mocks.respostas = [VERDE];
    render(<FormularioRecebimento />);
    await lerPeloCampo('BR123');
    expect(campos(mocks.registrar.mock.calls[0][1] as FormData)).toMatchObject({ intencao: 'receber', rastreio: 'BR123' });
    const cartao = screen.getByTestId('cartao-resultado');
    expect(cartao.textContent).toContain('Chegada registrada');
    const conferir = within(cartao).getByRole('button', { name: 'Conferir agora' });
    expect(within(cartao).getByRole('button', { name: 'Próximo pacote' })).toBeTruthy();
    // O toque logo que o cartão aparece não vale (toque duplo, como a ficha da E27).
    await act(async () => fireEvent.click(conferir));
    expect(mocks.abrirConferencia).not.toHaveBeenCalled();
    passarTrava();
    await act(async () => fireEvent.click(conferir));
    expect(mocks.abrirConferencia).toHaveBeenCalledTimes(1);
    expect(campos(mocks.abrirConferencia.mock.calls[0][1] as FormData)).toEqual({ codigo: 'DEV-000001' });
  });

  it('a chegada de mais de uma devolução: um "Conferir" para cada código', async () => {
    mocks.respostas = [VERDE_DUAS];
    render(<FormularioRecebimento />);
    await lerPeloCampo('BR123');
    const cartao = screen.getByTestId('cartao-resultado');
    expect(within(cartao).queryByRole('button', { name: 'Conferir agora' })).toBeNull();
    passarTrava();
    await act(async () => fireEvent.click(within(cartao).getByRole('button', { name: 'Conferir DEV-000002' })));
    expect(campos(mocks.abrirConferencia.mock.calls[0][1] as FormData)).toEqual({ codigo: 'DEV-000002' });
    expect(within(cartao).getByRole('button', { name: 'Conferir DEV-000001' })).toBeTruthy();
  });

  it('"Próximo pacote" limpa a tela e volta o foco ao campo', async () => {
    mocks.respostas = [VERDE];
    render(<FormularioRecebimento />);
    await lerPeloCampo('BR123');
    passarTrava();
    fireEvent.click(screen.getByRole('button', { name: 'Próximo pacote' }));
    expect(screen.queryByTestId('cartao-resultado')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Conferir agora' })).toBeNull();
    const campo = screen.getByLabelText('Código de Rastreamento') as HTMLInputElement;
    expect(document.activeElement).toBe(campo);
    expect(campo.value).toBe('');
  });

  it('no celular, "Próximo pacote" abre a câmera de novo se ela estava fechada', async () => {
    mocks.pontoFino = false;
    mocks.respostas = [VERDE];
    render(<FormularioRecebimento />);
    await lerPeloCampo('BR123');
    mocks.abrir.mockClear();
    passarTrava();
    fireEvent.click(screen.getByRole('button', { name: 'Próximo pacote' }));
    expect(mocks.abrir).toHaveBeenCalledTimes(1);
  });

  it('pelo número do pedido: depois do "Dar chegada", os mesmos dois botões', async () => {
    mocks.respostas = [
      { tipo: 'escolher', codigoLido: '2000018992531744', lidaEm: 1, fichas: [ficha('a', 'DEV-000001')], nota: 'Achada pelo número do pedido do ML (extra).' },
      VERDE,
    ];
    render(<FormularioRecebimento />);
    await lerPeloCampo('2000018992531744');
    passarTrava();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Dar chegada na DEV-000001' })));
    expect(campos(mocks.registrar.mock.calls[1][1] as FormData)).toEqual({ intencao: 'dar_chegada', devolucaoId: 'a', codigoLido: '2000018992531744' });
    expect(screen.getByRole('button', { name: 'Conferir agora' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Próximo pacote' })).toBeTruthy();
  });

  it('a não identificada não tem "Conferir agora" (o Gestor liga ao pedido antes); tem as fotos e "Próximo pacote"', async () => {
    mocks.respostas = [
      { tipo: 'nao_encontrada', rastreio: 'XYZ' },
      { tipo: 'sucesso', titulo: 'Pacote não identificado registrado', mensagem: 'DEV-000009 foi…', codigos: ['DEV-000009'], naoIdentificada: { id: 'n', codigo: 'DEV-000009' } },
    ];
    render(<FormularioRecebimento />);
    await lerPeloCampo('XYZ');
    passarTrava();
    await escolherMarketplace('Não sei');
    expect(screen.queryByRole('button', { name: /^Conferir/ })).toBeNull();
    expect(screen.getByText('Fotos do pacote')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Próximo pacote' })).toBeTruthy();
  });

  it('o aviso amarelo "Este pacote já chegou" continua igual, sem os botões novos', async () => {
    mocks.respostas = [AMARELO];
    render(<FormularioRecebimento />);
    await lerPeloCampo('BR123');
    const cartao = screen.getByTestId('cartao-resultado');
    expect(cartao.textContent).toContain('Este pacote já chegou');
    expect(within(cartao).getByRole('link', { name: 'DEV-000001' })).toBeTruthy();
    expect(within(cartao).queryByRole('button')).toBeNull();
  });
});

describe('"De onde veio este pacote?" (código desconhecido, E29)', () => {
  it('pergunta, com dois botões do mesmo tamanho e a dica de cada um', async () => {
    mocks.respostas = [{ tipo: 'nao_encontrada', rastreio: '48609944489' }];
    render(<FormularioRecebimento />);
    await lerPeloCampo('48609944489');
    const pergunta = screen.getByRole('region', { name: 'De onde veio este pacote?' });
    expect(pergunta.textContent).toContain('48609944489');
    const full = within(pergunta).getByRole('button', { name: 'É retirada do Full' });
    const cliente = within(pergunta).getByRole('button', { name: 'Devolução de cliente' });
    expect(full.className).toBe(cliente.className);
    expect(full.getAttribute('aria-describedby')).toBeTruthy();
    expect(document.getElementById(full.getAttribute('aria-describedby') ?? '')?.textContent).toBe("remetente MELI e 'Ret. ID' na etiqueta");
    expect(document.getElementById(cliente.getAttribute('aria-describedby') ?? '')?.textContent).toBe('escolha o marketplace a seguir');
    // Nada do cartão antigo.
    expect(screen.queryByText('Rastreio não encontrado')).toBeNull();
  });

  it('"É retirada do Full" pergunta a empresa e abre a retirada com o código lido e a empresa dita (extra, 11/12)', async () => {
    mocks.respostas = [{ tipo: 'nao_encontrada', rastreio: '48609944489' }];
    render(<FormularioRecebimento empresaId={UMA.id} empresas={[UMA]} />);
    await lerPeloCampo('48609944489');
    const full = screen.getByRole('button', { name: 'É retirada do Full' });
    await act(async () => fireEvent.click(full));
    expect(screen.queryByTestId('empresa-da-retirada')).toBeNull(); // toque duplo
    passarTrava();
    await act(async () => fireEvent.click(full));
    expect(screen.getByRole('heading', { name: 'De qual empresa é esta sacola?' })).toBeTruthy();
    expect(screen.getByTestId('empresa-da-retirada-escolhida').textContent).toContain('Empresa Única');
    const abrir = screen.getByRole('button', { name: 'Abrir retirada na Empresa Única' });
    await act(async () => fireEvent.click(abrir));
    expect(mocks.criarRetirada).not.toHaveBeenCalled(); // toque duplo no botão novo
    passarTrava();
    await act(async () => fireEvent.click(abrir));
    expect(mocks.criarRetirada).toHaveBeenCalledTimes(1);
    expect(campos(mocks.criarRetirada.mock.calls[0][1] as FormData)).toEqual({ codigoEtiqueta: '48609944489', empresaId: UMA.id });
    expect(mocks.registrar).toHaveBeenCalledTimes(1);
  });

  it('(extra, 11/12) "Não é retirada do Full" volta aos dois botões', async () => {
    mocks.respostas = [{ tipo: 'nao_encontrada', rastreio: '48609944489' }];
    render(<FormularioRecebimento empresaId={UMA.id} empresas={[UMA]} />);
    await lerPeloCampo('48609944489');
    passarTrava();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'É retirada do Full' })));
    fireEvent.click(screen.getByRole('button', { name: 'Não é retirada do Full' }));
    expect(screen.getByRole('button', { name: 'Devolução de cliente' })).toBeTruthy();
    expect(screen.queryByTestId('empresa-da-retirada')).toBeNull();
  });

  it('(E31) "Devolução de cliente" não registra nada: abre a escolha do marketplace (toque duplo travado), com o Voltar', async () => {
    mocks.respostas = [{ tipo: 'nao_encontrada', rastreio: 'BRXYZ' }];
    render(<FormularioRecebimento />);
    await lerPeloCampo('BRXYZ');
    const cliente = screen.getByRole('button', { name: 'Devolução de cliente' });
    await act(async () => fireEvent.click(cliente));
    expect(screen.queryByTestId('escolha-marketplace')).toBeNull(); // toque duplo
    passarTrava();
    await act(async () => fireEvent.click(cliente));
    const escolha = screen.getByRole('group', { name: 'De qual marketplace?' });
    expect(within(escolha).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'Mercado Livre',
      'Amazon',
      'Shopee',
      'Magalu',
      'TikTok Shop',
      'Shein',
      'Não seifica sem marketplace; o Gestor identifica',
      'Voltar',
    ]);
    expect(mocks.registrar).toHaveBeenCalledTimes(1);
    // A escolha acaba de aparecer: o toque duplo não cai em nenhum marketplace.
    await act(async () => fireEvent.click(within(escolha).getByRole('button', { name: 'Shopee' })));
    expect(screen.queryByTestId('produtos-do-pacote')).toBeNull();
    expect(mocks.registrar).toHaveBeenCalledTimes(1);
    passarTrava();
    await act(async () => fireEvent.click(within(escolha).getByRole('button', { name: 'Voltar' })));
    expect(screen.queryByTestId('escolha-marketplace')).toBeNull();
    expect(screen.getByRole('button', { name: 'É retirada do Full' })).toBeTruthy();
  });

  it.each([
    ['Mercado Livre', 'MERCADO_LIVRE'],
    ['Amazon', 'AMAZON'],
    ['Shopee', 'SHOPEE'],
    ['Magalu', 'MAGALU'],
    ['TikTok Shop', 'TIKTOK_SHOP'],
    ['Shein', 'SHEIN'],
  ])('(E31) "%s" registra a não identificada com o código lido e o canal %s', async (nome, canal) => {
    mocks.respostas = [{ tipo: 'nao_encontrada', rastreio: 'BRXYZ' }];
    render(<FormularioRecebimento />);
    await lerPeloCampo('BRXYZ');
    await escolherMarketplace(nome);
    expect(campos(mocks.registrar.mock.calls[1][1] as FormData)).toEqual({
      intencao: 'criar_nao_identificada',
      rastreio: 'BRXYZ',
      canal,
      ...(canal === 'MERCADO_LIVRE' ? {} : { pedido: '' }),
      semProdutos: '1',
    });
    expect(mocks.criarRetirada).not.toHaveBeenCalled();
  });

  it('(E31) "Não sei" registra a não identificada sem canal, como antes', async () => {
    mocks.respostas = [{ tipo: 'nao_encontrada', rastreio: 'BRXYZ' }];
    render(<FormularioRecebimento />);
    await lerPeloCampo('BRXYZ');
    await escolherMarketplace('Não sei');
    expect(campos(mocks.registrar.mock.calls[1][1] as FormData)).toEqual({ intencao: 'criar_nao_identificada', rastreio: 'BRXYZ', pedido: '', semProdutos: '1' });
    expect(mocks.criarRetirada).not.toHaveBeenCalled();
  });
});

describe('as proteções da câmera da E27 continuam (guarda.ts)', () => {
  it('com a pergunta "De onde veio" ou a ficha do pedido na tela, a câmera não manda nada', async () => {
    mocks.respostas = [{ tipo: 'nao_encontrada', rastreio: 'XYZ' }];
    render(<FormularioRecebimento />);
    await lerPeloCampo('XYZ');
    await act(async () => mocks.aoLer?.('OUTRO'));
    expect(mocks.registrar).toHaveBeenCalledTimes(1);

    mocks.respostas = [{ tipo: 'escolher', codigoLido: '2000018992531744', lidaEm: 2, fichas: [ficha('a', 'DEV-000001')], nota: 'n' }];
    await lerPeloCampo('2000018992531744');
    await act(async () => mocks.aoLer?.('48515208229'));
    expect(mocks.registrar).toHaveBeenCalledTimes(2);
  });

  it('com o cartão verde, a câmera manda a leitura com origem=camera (o servidor compara com o cartão)', async () => {
    mocks.respostas = [VERDE];
    render(<FormularioRecebimento />);
    await lerPeloCampo('BR123');
    await act(async () => mocks.aoLer?.('2000018992531744'));
    expect(mocks.registrar).toHaveBeenCalledTimes(2);
    const [anterior, dados] = mocks.registrar.mock.calls[1] as [EstadoRecebimento, FormData];
    expect(anterior).toEqual(VERDE);
    expect(campos(dados)).toMatchObject({ rastreio: '2000018992531744', origem: 'camera' });
  });

  it('depois de "Próximo pacote", o servidor ainda compara com o cartão verde: a mesma etiqueta lida de novo não volta a tela', async () => {
    mocks.respostas = [VERDE];
    render(<FormularioRecebimento />);
    await lerPeloCampo('BR123');
    passarTrava();
    fireEvent.click(screen.getByRole('button', { name: 'Próximo pacote' }));
    // A câmera relê outro código da mesma etiqueta: o servidor recebe o cartão verde e o devolve igual.
    mocks.respostas = [structuredClone(VERDE)];
    await act(async () => mocks.aoLer?.('2000018992531744'));
    expect(mocks.registrar.mock.calls[1][0]).toEqual(VERDE);
    expect(screen.queryByTestId('cartao-resultado')).toBeNull();
    // Com o aviso das devoluções do pedido que ainda esperam o pacote, o cartão volta (o aviso é novo).
    mocks.respostas = [{ ...VERDE, aindaEsperam: ['DEV-000002'] }];
    await act(async () => mocks.aoLer?.('2000018992531744'));
    expect(screen.getByTestId('aviso-ainda-esperam').textContent).toContain('DEV-000002');
  });
});

describe('(extra, revisão da E29) a câmera com o cartão na tela e depois do "Próximo pacote"', () => {
  it('antes do "Próximo pacote" a leitura da câmera não manda proximo; depois, manda proximo=1', async () => {
    mocks.respostas = [VERDE];
    render(<FormularioRecebimento />);
    await lerPeloCampo('BR123');
    await act(async () => mocks.aoLer?.('48609944489'));
    expect(campos(mocks.registrar.mock.calls[1][1] as FormData)).not.toHaveProperty('proximo');
    passarTrava();
    fireEvent.click(screen.getByRole('button', { name: 'Próximo pacote' }));
    await act(async () => mocks.aoLer?.('BR999'));
    expect(campos(mocks.registrar.mock.calls[2][1] as FormData)).toMatchObject({ rastreio: 'BR999', origem: 'camera', proximo: '1' });
  });

  it('depois do "Próximo pacote", o código que a câmera leu com o cartão na tela (a etiqueta antiga) é ignorado', async () => {
    mocks.respostas = [VERDE];
    render(<FormularioRecebimento />);
    await lerPeloCampo('BR123');
    await act(async () => mocks.aoLer?.('48609944489'));
    expect(mocks.registrar).toHaveBeenCalledTimes(2);
    passarTrava();
    fireEvent.click(screen.getByRole('button', { name: 'Próximo pacote' }));
    await act(async () => mocks.aoLer?.('48609944489'));
    expect(mocks.registrar).toHaveBeenCalledTimes(2);
    // A tela diz por que nada aconteceu, e o caminho se for mesmo outro pacote.
    expect(screen.getByText(/da etiqueta do pacote anterior/).textContent).toBe(
      'A câmera leu de novo 48609944489, da etiqueta do pacote anterior, e não mandou. Se este é outro pacote, digite o código no campo. (extra)',
    );
    // Outro código vai ao servidor; com a resposta nova, a dica sai.
    mocks.respostas = [{ tipo: 'nao_encontrada', rastreio: '48515208229' }];
    await act(async () => mocks.aoLer?.('48515208229'));
    expect(mocks.registrar).toHaveBeenCalledTimes(3);
    expect(screen.queryByText(/da etiqueta do pacote anterior/)).toBeNull();
    expect(screen.getByRole('region', { name: 'De onde veio este pacote?' })).toBeTruthy();
  });

  it('no toque, "Próximo pacote" leva o foco ao botão da câmera e anuncia que está pronto', async () => {
    mocks.pontoFino = false;
    mocks.respostas = [VERDE];
    render(<FormularioRecebimento />);
    await lerPeloCampo('BR123');
    passarTrava();
    fireEvent.click(screen.getByRole('button', { name: 'Próximo pacote' }));
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Ler com a câmera' }));
    expect(screen.getByRole('status').textContent).toBe('Pronto para o próximo pacote.');
  });
});

describe('(extra, revisão da E29) "De onde veio este pacote?"', () => {
  it('com "É retirada do Full" sendo enviado, "Devolução de cliente" fica travado (e o inverso)', async () => {
    mocks.respostas = [{ tipo: 'nao_encontrada', rastreio: '48609944489' }];
    // A promessa fica pendente até o fim do teste e então é resolvida: uma ação assíncrona pendente prende as transições
    // seguintes do React (os outros testes do arquivo).
    let resolver!: (valor: { erro: string | null }) => void;
    mocks.criarRetirada.mockImplementation(() => new Promise((r) => (resolver = r)));
    render(<FormularioRecebimento empresaId={UMA.id} empresas={[UMA]} />);
    await lerPeloCampo('48609944489');
    await abrirRetiradaNa(UMA.nome);
    expect(mocks.criarRetirada).toHaveBeenCalledTimes(1);
    // (extra, 11/12) Enquanto a retirada é criada, a volta aos dois botões e o "Ler outro código" ficam travados.
    expect((screen.getByRole('button', { name: 'Não é retirada do Full' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Ler outro código (extra)' }) as HTMLButtonElement).disabled).toBe(true);
    // Com erro, a retirada libera de novo a outra escolha (e a mensagem aparece).
    await act(async () => resolver({ erro: 'Código da etiqueta longo demais.' }));
    expect(screen.getByRole('alert').textContent).toBe('Código da etiqueta longo demais.');
    fireEvent.click(screen.getByRole('button', { name: 'Não é retirada do Full' }));
    expect((screen.getByRole('button', { name: 'Devolução de cliente' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('o inverso: com os produtos sendo enviados, o registro, o "sem produtos" e o Voltar ficam travados', async () => {
    mocks.respostas = [{ tipo: 'nao_encontrada', rastreio: 'BRXYZ' }];
    render(<FormularioRecebimento />);
    await lerPeloCampo('BRXYZ');
    await abrirProdutos('Shopee');
    await somarEan('7891000100103');
    let resolver!: (valor: EstadoRecebimento) => void;
    mocks.registrar.mockImplementation(() => new Promise((r) => (resolver = r)));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Registrar chegada e conferir' })));
    const produtos = within(screen.getByTestId('produtos-do-pacote'));
    expect((produtos.getByRole('button', { name: 'Registrando…' }) as HTMLButtonElement).disabled).toBe(true);
    expect((produtos.getByRole('button', { name: SEM_PRODUTOS }) as HTMLButtonElement).disabled).toBe(true);
    expect((produtos.getByRole('button', { name: 'Voltar' }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => resolver({ tipo: 'erro', mensagem: 'x' }));
  });

  it('"Ler outro código" tira a pergunta, limpa o campo e volta a aceitar a câmera; o código descartado que ela continua vendo é ignorado', async () => {
    mocks.respostas = [{ tipo: 'nao_encontrada', rastreio: '7891234567895' }];
    render(<FormularioRecebimento />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Chegou um pacote' })));
    await act(async () => mocks.aoLer?.('7891234567895'));
    expect(screen.getByRole('region', { name: 'De onde veio este pacote?' })).toBeTruthy();
    // Com a pergunta na tela, a câmera não manda nada.
    await act(async () => mocks.aoLer?.('BR555'));
    expect(mocks.registrar).toHaveBeenCalledTimes(1);
    const lerOutro = screen.getByRole('button', { name: 'Ler outro código (extra)' });
    expect(lerOutro.className).toContain('min-h-11');
    fireEvent.click(lerOutro);
    expect(screen.getByRole('region', { name: 'De onde veio este pacote?' })).toBeTruthy(); // toque duplo
    passarTrava();
    fireEvent.click(lerOutro);
    expect(screen.queryByRole('region', { name: 'De onde veio este pacote?' })).toBeNull();
    expect((screen.getByLabelText('Código de Rastreamento') as HTMLInputElement).value).toBe('');
    // O código de produto que a câmera continua vendo não traz a pergunta de volta.
    await act(async () => mocks.aoLer?.('7891234567895'));
    expect(mocks.registrar).toHaveBeenCalledTimes(1);
    // Outro código vai, pela câmera.
    await act(async () => mocks.aoLer?.('BR555'));
    expect(mocks.registrar).toHaveBeenCalledTimes(2);
    expect(campos(mocks.registrar.mock.calls[1][1] as FormData)).toMatchObject({ rastreio: 'BR555', origem: 'camera' });
  });

  it('a não identificada com a câmera aberta: a câmera fecha e as Fotos 1 e 2 aparecem embaixo do cartão', async () => {
    mocks.pontoFino = false;
    mocks.situacao = 'lendo';
    mocks.respostas = [
      { tipo: 'nao_encontrada', rastreio: 'XYZ' },
      { tipo: 'sucesso', titulo: 'Pacote não identificado registrado', mensagem: 'DEV-000009 foi…', codigos: ['DEV-000009'], naoIdentificada: { id: 'n', codigo: 'DEV-000009' } },
    ];
    const { rerender } = render(<FormularioRecebimento />);
    await lerPeloCampo('XYZ');
    passarTrava();
    await escolherMarketplace('Não sei');
    // (E32) Ao abrir "Quais produtos vieram?" a câmera daqui fecha (a lista tem o próprio leitor); depois do registro, de novo.
    expect(mocks.fechar).toHaveBeenCalled();
    const chamadas = mocks.fechar.mock.calls.length;
    mocks.situacao = 'parada';
    rerender(<FormularioRecebimento />);
    expect(screen.getByText('Fotos do pacote')).toBeTruthy();
    expect(mocks.fechar).toHaveBeenCalledTimes(chamadas);
  });
});

describe('(extra, revisão da E29) o código do sistema (DEV-… ou RF-…) no campo', () => {
  it('a devolução que espera a conferência: o cartão com "Conferir agora", sem "De onde veio"', async () => {
    mocks.respostas = [
      {
        tipo: 'codigo_interno',
        titulo: 'Esta é a devolução DEV-000123',
        mensagem: 'Já chegou e espera a conferência.',
        nota: 'Código do sistema, não da etiqueta: a chegada se registra pelo rastreio ou pelo número do pedido (extra).',
        codigos: ['DEV-000123'],
        conferir: 'DEV-000123',
      },
    ];
    render(<FormularioRecebimento />);
    await lerPeloCampo('DEV-000123');
    const cartao = screen.getByTestId('cartao-resultado');
    expect(cartao.textContent).toContain('Esta é a devolução DEV-000123');
    expect(cartao.textContent).toContain('(extra)');
    expect(within(cartao).getByRole('link', { name: 'DEV-000123' })).toBeTruthy();
    passarTrava();
    await act(async () => fireEvent.click(within(cartao).getByRole('button', { name: 'Conferir agora' })));
    expect(campos(mocks.abrirConferencia.mock.calls[0][1] as FormData)).toEqual({ codigo: 'DEV-000123' });
    expect(screen.queryByTestId('de-onde-veio')).toBeNull();
  });

  it('a retirada aberta: "Continuar" leva a ela', async () => {
    mocks.respostas = [
      { tipo: 'codigo_interno', titulo: 'Esta é a retirada RF-000012', mensagem: 'A Retirada do Full está aberta.', nota: 'n', codigos: [], retirada: { codigo: 'RF-000012', rotulo: 'Continuar' } },
    ];
    render(<FormularioRecebimento />);
    await lerPeloCampo('RF-000012');
    expect(screen.getByRole('link', { name: 'Continuar' }).getAttribute('href')).toBe('/fluxo/retiradas-full/RF-000012');
    expect(screen.queryByTestId('de-onde-veio')).toBeNull();
  });
});

describe('(extra, revisão da E29) a câmera alternando os códigos da etiqueta', () => {
  /** O servidor de verdade devolve cada resposta como objeto novo, mesmo igual ao anterior. */
  function servidorDevolveCopia() {
    mocks.registrar.mockImplementation(async (anterior: EstadoRecebimento) => (mocks.respostas.shift() as EstadoRecebimento | undefined) ?? structuredClone(anterior));
  }

  it('com o cartão verde na tela, dois códigos que alternam vão uma vez cada e "Conferir agora" e "Próximo pacote" continuam valendo', async () => {
    servidorDevolveCopia();
    mocks.respostas = [VERDE];
    render(<FormularioRecebimento />);
    await lerPeloCampo('BR123');
    passarTrava();
    await act(async () => mocks.aoLer?.('2000018992531744'));
    await act(async () => mocks.aoLer?.('48609944489'));
    await act(async () => mocks.aoLer?.('2000018992531744'));
    await act(async () => mocks.aoLer?.('48609944489'));
    // O campo + um envio de cada código da etiqueta; as leituras repetidas não vão ao servidor.
    expect(mocks.registrar).toHaveBeenCalledTimes(3);
    // A trava não recomeçou: o toque vale agora, sem esperar de novo.
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Conferir agora' })));
    expect(mocks.abrirConferencia).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Próximo pacote' }));
    expect(screen.queryByTestId('cartao-resultado')).toBeNull();
  });

  it('o mesmo vale para o amarelo "Este pacote já chegou" (o "Próximo pacote" é do verde)', async () => {
    servidorDevolveCopia();
    mocks.respostas = [AMARELO];
    render(<FormularioRecebimento />);
    await lerPeloCampo('BR123');
    await act(async () => mocks.aoLer?.('A1'));
    await act(async () => mocks.aoLer?.('A2'));
    await act(async () => mocks.aoLer?.('A1'));
    expect(mocks.registrar).toHaveBeenCalledTimes(3);
    expect(screen.getByTestId('cartao-resultado').textContent).toContain('Este pacote já chegou');
  });

  it('o aviso das que ainda esperam muda o cartão: aí a trava recomeça (o cartão empurra os botões)', async () => {
    servidorDevolveCopia();
    mocks.respostas = [VERDE, { ...VERDE, aindaEsperam: ['DEV-000002'] }];
    render(<FormularioRecebimento />);
    await lerPeloCampo('BR123');
    passarTrava();
    await act(async () => mocks.aoLer?.('PEDIDO1'));
    expect(screen.getByTestId('aviso-ainda-esperam')).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Conferir agora' })));
    expect(mocks.abrirConferencia).not.toHaveBeenCalled();
  });

  it('uma etiqueta com dois códigos desconhecidos: depois de "Ler outro código" em cada um, nenhum traz a pergunta de volta', async () => {
    servidorDevolveCopia();
    mocks.respostas = [
      { tipo: 'nao_encontrada', rastreio: 'EAN111' },
      { tipo: 'nao_encontrada', rastreio: 'QR222' },
    ];
    render(<FormularioRecebimento />);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Chegou um pacote' })));
    await act(async () => mocks.aoLer?.('EAN111'));
    passarTrava();
    fireEvent.click(screen.getByRole('button', { name: 'Ler outro código (extra)' }));
    await act(async () => mocks.aoLer?.('QR222'));
    expect(screen.getByRole('region', { name: 'De onde veio este pacote?' })).toBeTruthy();
    passarTrava();
    fireEvent.click(screen.getByRole('button', { name: 'Ler outro código (extra)' }));
    expect(mocks.registrar).toHaveBeenCalledTimes(2);
    // A câmera alterna entre os dois: nada vai ao servidor, a pergunta não volta, e a tela diz por quê.
    await act(async () => mocks.aoLer?.('EAN111'));
    await act(async () => mocks.aoLer?.('QR222'));
    await act(async () => mocks.aoLer?.('EAN111'));
    expect(mocks.registrar).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('region', { name: 'De onde veio este pacote?' })).toBeNull();
    expect(screen.getByText(/que você pulou/).textContent).toBe('A câmera leu de novo EAN111, que você pulou, e não mandou. Para registrar este código, digite no campo.');
    // Outro código ainda vai.
    await act(async () => mocks.aoLer?.('BR777'));
    expect(mocks.registrar).toHaveBeenCalledTimes(3);
  });
});

describe('(extra, revisão da E29) "Registrar chegada" enquanto a Retirada do Full é criada', () => {
  it('o botão e o campo esperam a retirada; com erro, voltam', async () => {
    mocks.respostas = [{ tipo: 'nao_encontrada', rastreio: '48609944489' }];
    let resolver!: (valor: { erro: string | null }) => void;
    mocks.criarRetirada.mockImplementation(() => new Promise((r) => (resolver = r)));
    render(<FormularioRecebimento empresaId={UMA.id} empresas={[UMA]} />);
    await lerPeloCampo('48609944489');
    passarTrava();
    expect((screen.getByRole('button', { name: 'Registrar chegada' }) as HTMLButtonElement).disabled).toBe(false);
    await abrirRetiradaNa(UMA.nome);
    expect((screen.getByRole('button', { name: 'Registrar chegada' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText('Código de Rastreamento') as HTMLInputElement).readOnly).toBe(true);
    await act(async () => resolver({ erro: 'Código da etiqueta longo demais.' }));
    expect((screen.getByRole('button', { name: 'Registrar chegada' }) as HTMLButtonElement).disabled).toBe(false);
    expect((screen.getByLabelText('Código de Rastreamento') as HTMLInputElement).readOnly).toBe(false);
  });
});

describe('(extra, E32) "Quais produtos vieram?": o Operador informa os produtos do pacote desconhecido', () => {
  async function abrirDoShopee(canal = 'Shopee') {
    mocks.respostas = [{ tipo: 'nao_encontrada', rastreio: 'BRSHOPEE1' }];
    render(<FormularioRecebimento />);
    await lerPeloCampo('BRSHOPEE1');
    await abrirProdutos(canal);
  }
  const produtos = () => within(screen.getByTestId('produtos-do-pacote'));

  it('mostra o marketplace, o leitor e o campo do EAN; o registro só vale com um produto', async () => {
    await abrirDoShopee();
    expect(screen.getByRole('heading', { name: 'Quais produtos vieram?' })).toBeTruthy();
    expect(produtos().getByText('Shopee')).toBeTruthy();
    expect(produtos().getByRole('button', { name: 'Ler código de barras' })).toBeTruthy();
    expect((produtos().getByRole('button', { name: 'Registrar chegada e conferir' }) as HTMLButtonElement).disabled).toBe(true);
    expect(produtos().getByText('Nenhum produto ainda. Leia ou digite o EAN.')).toBeTruthy();
  });

  it('o EAN do cadastro mostra a descrição; o sem cadastro entra assim mesmo; o mesmo EAN soma', async () => {
    await abrirDoShopee();
    await somarEan('7891000100103');
    await somarEan('7890000000000');
    const linhas = screen.getAllByTestId('produto-informado');
    expect(linhas[0].textContent).toContain('Fone Bluetooth');
    expect(linhas[1].textContent).toContain('Sem cadastro');
    expect(linhas[1].textContent).toContain('entra mesmo assim');
    await somarEan('7891000100103');
    expect(screen.getAllByTestId('produto-informado')).toHaveLength(2);
    expect((within(screen.getAllByTestId('produto-informado')[0]).getByRole('textbox') as HTMLInputElement).value).toBe('2');
    expect(screen.getByText('Total: 3 unidades')).toBeTruthy();
  });

  it('quantidade fora de 1 a 99 trava o registro; Remover tira a linha', async () => {
    await abrirDoShopee();
    await somarEan('7891000100103');
    const campo = within(screen.getByTestId('produto-informado')).getByRole('textbox');
    fireEvent.change(campo, { target: { value: '0' } });
    expect(screen.getByText('Quantidade inválida: use um número de 1 a 99.')).toBeTruthy();
    expect((produtos().getByRole('button', { name: 'Registrar chegada e conferir' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(campo, { target: { value: '100' } });
    expect((produtos().getByRole('button', { name: 'Registrar chegada e conferir' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(campo, { target: { value: '99' } });
    expect((produtos().getByRole('button', { name: 'Registrar chegada e conferir' }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(produtos().getByRole('button', { name: /^Remover/ }));
    expect(screen.queryByTestId('produto-informado')).toBeNull();
  });

  it('envia o canal, os produtos, as quantidades e o pedido opcional', async () => {
    await abrirDoShopee();
    await somarEan('7891000100103');
    await somarEan('7890000000000');
    fireEvent.click(produtos().getAllByRole('button', { name: /^Aumentar a quantidade/ })[1]);
    fireEvent.change(produtos().getByLabelText('Número do pedido (opcional, extra)'), { target: { value: 'SP-9' } });
    await act(async () => fireEvent.click(produtos().getByRole('button', { name: 'Registrar chegada e conferir' })));
    const dados = mocks.registrar.mock.calls[1][1] as FormData;
    expect(dados.get('intencao')).toBe('criar_nao_identificada');
    expect(dados.get('canal')).toBe('SHOPEE');
    expect(dados.getAll('produtoEan')).toEqual(['7891000100103', '7890000000000']);
    expect(dados.getAll('produtoQuantidade')).toEqual(['1', '2']);
    expect(dados.get('pedido')).toBe('SP-9');
    expect(dados.get('semProdutos')).toBeNull();
  });

  it('"Não sei" também informa os produtos (sem canal); no Mercado Livre não pede o pedido', async () => {
    await abrirDoShopee('Não sei');
    await somarEan('7891000100103');
    await act(async () => fireEvent.click(produtos().getByRole('button', { name: 'Registrar chegada e conferir' })));
    const dados = mocks.registrar.mock.calls[1][1] as FormData;
    expect(dados.get('canal')).toBeNull();
    expect(dados.getAll('produtoEan')).toEqual(['7891000100103']);
    cleanup();
    mocks.registrar.mockClear();
    await abrirDoShopee('Mercado Livre');
    expect(screen.queryByLabelText('Número do pedido (opcional, extra)')).toBeNull();
  });

  it('o toque duplo logo depois de abrir não registra; o Voltar volta à escolha do marketplace', async () => {
    mocks.respostas = [{ tipo: 'nao_encontrada', rastreio: 'BRSHOPEE1' }];
    render(<FormularioRecebimento />);
    await lerPeloCampo('BRSHOPEE1');
    passarTrava();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Devolução de cliente' })));
    passarTrava();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Shopee' })));
    await act(async () => fireEvent.click(produtos().getByRole('button', { name: SEM_PRODUTOS })));
    expect(mocks.registrar).toHaveBeenCalledTimes(1);
    passarTrava();
    await act(async () => fireEvent.click(produtos().getByRole('button', { name: 'Voltar' })));
    expect(screen.getByTestId('escolha-marketplace')).toBeTruthy();
  });

  it('com os produtos informados, o cartão verde tem "Conferir agora" e as fotos', async () => {
    mocks.respostas = [
      { tipo: 'nao_encontrada', rastreio: 'XYZ' },
      { tipo: 'sucesso', titulo: 'Chegada registrada', mensagem: 'DEV-000009 …', codigos: ['DEV-000009'], naoIdentificada: { id: 'n', codigo: 'DEV-000009', comUnidades: true } },
    ];
    render(<FormularioRecebimento />);
    await lerPeloCampo('XYZ');
    await abrirProdutos('Shopee');
    await somarEan('7891000100103');
    await act(async () => fireEvent.click(produtos().getByRole('button', { name: 'Registrar chegada e conferir' })));
    passarTrava();
    expect(screen.getByRole('button', { name: /^Conferir agora/ })).toBeTruthy();
    expect(screen.getByText('Fotos do pacote')).toBeTruthy();
  });
});

describe('(E34) empresa no Recebimento', () => {
  const EMPRESAS = [
    { id: '11111111-1111-4111-8111-111111111111', nome: 'Empresa A' },
    { id: '22222222-2222-4222-8222-222222222222', nome: 'Empresa B' },
  ];

  it('a leitura manda a empresa da tela', async () => {
    render(<FormularioRecebimento empresaId={EMPRESAS[0].id} empresas={EMPRESAS} />);
    await lerPeloCampo('BR1');
    expect(campos(mocks.registrar.mock.calls[0][1] as FormData)).toMatchObject({ rastreio: 'BR1', empresaId: EMPRESAS[0].id });
  });

  it('"De qual empresa?" vem antes do marketplace, com a ativa marcada', async () => {
    mocks.respostas = [{ tipo: 'nao_encontrada', rastreio: '48609944489' }];
    render(<FormularioRecebimento empresaId={EMPRESAS[0].id} empresas={EMPRESAS} />);
    await lerPeloCampo('48609944489');
    const pergunta = screen.getByRole('group', { name: 'De qual empresa?' });
    expect((within(pergunta).getByRole('radio', { name: 'Empresa A' }) as HTMLInputElement).checked).toBe(true);
  });

  it('(extra, 11/12) a retirada não usa a ativa nem o "De qual empresa?": nasce na empresa do código da sacola', async () => {
    mocks.respostas = [{ tipo: 'nao_encontrada', rastreio: '48609944489' }];
    const comSacola = [
      { ...EMPRESAS[0], codigoSacola: 'JK' },
      { ...EMPRESAS[1], codigoSacola: 'IDMS' },
    ];
    render(<FormularioRecebimento empresaId={EMPRESAS[0].id} empresas={comSacola} />);
    await lerPeloCampo('48609944489');
    passarTrava();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'É retirada do Full' })));
    expect(screen.queryByRole('group', { name: 'De qual empresa?' })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Abrir retirada/ })).toBeNull(); // nada escolhido ainda
    passarTrava();
    fireEvent.click(screen.getByRole('button', { name: 'Não tenho etiqueta amarela' }));
    passarTrava();
    fireEvent.click(screen.getByRole('button', { name: 'IDMS' }));
    expect(screen.getByTestId('empresa-da-retirada-escolhida').textContent).toContain('Empresa B');
    passarTrava();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Abrir retirada na Empresa B' })));
    expect(campos(mocks.criarRetirada.mock.calls[0][1] as FormData)).toEqual({ codigoEtiqueta: '48609944489', empresaId: EMPRESAS[1].id });
  });

  it('com uma empresa só, não pergunta (vale ela)', async () => {
    mocks.respostas = [{ tipo: 'nao_encontrada', rastreio: '48609944489' }];
    render(<FormularioRecebimento empresaId={EMPRESAS[0].id} empresas={[EMPRESAS[0]]} />);
    await lerPeloCampo('48609944489');
    expect(screen.queryByRole('group', { name: 'De qual empresa?' })).toBeNull();
  });

  it('pacote de outra empresa: "Trocar para X", sem registrar nada', async () => {
    mocks.respostas = [
      { tipo: 'outra_empresa', titulo: 'Este pacote é da empresa Empresa B', mensagem: 'DEV-000003 é da empresa Empresa B.', codigo: 'DEV-000003', empresa: EMPRESAS[1] },
    ];
    render(<FormularioRecebimento empresaId={EMPRESAS[0].id} empresas={EMPRESAS} />);
    await lerPeloCampo('BR3');
    expect(screen.getByTestId('cartao-resultado').textContent).toContain('Este pacote é da empresa Empresa B');
    expect(screen.getByRole('button', { name: 'Trocar para Empresa B' })).toBeTruthy();
  });

  it('pacote antigo sem empresa: "De qual empresa?" e a chegada com a resposta', async () => {
    mocks.respostas = [{ tipo: 'escolher_empresa', rastreio: 'BRVELHO', codigos: ['DEV-000004'] }];
    render(<FormularioRecebimento empresaId={EMPRESAS[0].id} empresas={EMPRESAS} />);
    await lerPeloCampo('BRVELHO');
    fireEvent.click(screen.getByRole('radio', { name: 'Empresa B' }));
    passarTrava();
    const cartao = screen.getByTestId('cartao-resultado');
    await act(async () => fireEvent.click(within(cartao).getByRole('button', { name: 'Registrar chegada' })));
    expect(campos(mocks.registrar.mock.calls[1][1] as FormData)).toMatchObject({ intencao: 'receber', rastreio: 'BRVELHO', empresaBalde: EMPRESAS[1].id });
  });
});

describe('(extra, E40, Suporte nº 132) "Pacote sem nenhum número"', () => {
  const EMPRESAS = [
    { id: '11111111-1111-4111-8111-111111111111', nome: 'Empresa A' },
    { id: '22222222-2222-4222-8222-222222222222', nome: 'Empresa B' },
  ];
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  const secao = () => within(screen.getByTestId('pacote-sem-numero'));
  const produtos = () => within(screen.getByTestId('produtos-do-pacote'));

  /** Abre o Recebimento e toca em "Pacote sem nenhum número" (o botão vale 0,7 s depois de aparecer). */
  async function abrirSemNumero() {
    if (!screen.queryByRole('button', { name: 'Pacote sem nenhum número' })) fireEvent.click(screen.getByRole('button', { name: 'Chegou um pacote' }));
    passarTrava();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Pacote sem nenhum número' })));
  }

  async function escolherDoSemNumero(nome: string) {
    passarTrava();
    await act(async () => fireEvent.click(secao().getByRole('button', { name: nome })));
    passarTrava();
  }

  it('o botão fica junto do campo, com a dica; o toque pula a leitura do código: abre a escolha do marketplace e tira o campo', async () => {
    render(<FormularioRecebimento />);
    fireEvent.click(screen.getByRole('button', { name: 'Chegou um pacote' }));
    const botao = screen.getByRole('button', { name: 'Pacote sem nenhum número' });
    expect(botao.getAttribute('aria-describedby')).toBeTruthy();
    expect(document.getElementById(botao.getAttribute('aria-describedby') ?? '')?.textContent).toBe('sem rastreio, pedido ou etiqueta (extra)');
    await abrirSemNumero();
    expect(screen.getByRole('heading', { name: 'Pacote sem nenhum número' })).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Pacote sem nenhum número' }));
    expect(secao().getByRole('heading', { name: 'De qual marketplace?' })).toBeTruthy();
    expect(screen.queryByLabelText('Código de Rastreamento')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Registrar chegada' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Ler com a câmera' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Pacote sem nenhum número' })).toBeNull();
    expect(mocks.registrar).not.toHaveBeenCalled();
  });

  it('o toque logo depois de o botão aparecer não vale (toque duplo no "Chegou um pacote")', async () => {
    render(<FormularioRecebimento />);
    fireEvent.click(screen.getByRole('button', { name: 'Chegou um pacote' }));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Pacote sem nenhum número' })));
    expect(screen.queryByTestId('pacote-sem-numero')).toBeNull();
  });

  it('no celular, com a câmera aberta, o toque fecha a câmera (o pacote não tem código para ler)', async () => {
    mocks.pontoFino = false;
    mocks.situacao = 'lendo';
    render(<FormularioRecebimento />);
    fireEvent.click(screen.getByRole('button', { name: 'Chegou um pacote' }));
    mocks.fechar.mockClear();
    await abrirSemNumero();
    expect(mocks.fechar).toHaveBeenCalled();
  });

  it('envia criar_sem_numero com um idEnvio (UUID), a empresa escolhida, o canal e os produtos; sem rastreio', async () => {
    render(<FormularioRecebimento empresaId={EMPRESAS[0].id} empresas={EMPRESAS} />);
    await abrirSemNumero();
    fireEvent.click(secao().getByRole('radio', { name: 'Empresa B' }));
    await escolherDoSemNumero('Shopee');
    await somarEan('7891000100103');
    await act(async () => fireEvent.click(produtos().getByRole('button', { name: 'Registrar chegada e conferir' })));
    const dados = mocks.registrar.mock.calls[0][1] as FormData;
    expect(dados.get('intencao')).toBe('criar_sem_numero');
    expect(String(dados.get('idEnvio'))).toMatch(UUID);
    expect(dados.get('rastreio')).toBeNull();
    expect(dados.get('canal')).toBe('SHOPEE');
    expect(dados.get('empresaId')).toBe(EMPRESAS[1].id);
    expect(dados.getAll('produtoEan')).toEqual(['7891000100103']);
  });

  it('"Registrar sem informar produtos" também vale (o Gestor liga depois)', async () => {
    render(<FormularioRecebimento />);
    await abrirSemNumero();
    await escolherDoSemNumero('Não sei');
    await act(async () => fireEvent.click(produtos().getByRole('button', { name: SEM_PRODUTOS })));
    const dados = mocks.registrar.mock.calls[0][1] as FormData;
    expect(dados.get('intencao')).toBe('criar_sem_numero');
    expect(dados.get('semProdutos')).toBe('1');
    expect(dados.get('canal')).toBeNull();
  });

  it('o erro aparece no próprio pacote sem número, com os produtos; o novo envio leva o mesmo idEnvio (o servidor não cria dois)', async () => {
    mocks.respostas = [{ tipo: 'erro', mensagem: 'Não deu para registrar. Toque em "Pacote sem nenhum número" de novo.' }];
    render(<FormularioRecebimento />);
    await abrirSemNumero();
    await escolherDoSemNumero('Shopee');
    await somarEan('7891000100103');
    await act(async () => fireEvent.click(produtos().getByRole('button', { name: 'Registrar chegada e conferir' })));
    expect(secao().getByRole('alert').textContent).toContain('Não deu para registrar');
    expect(screen.getAllByTestId('produto-informado')).toHaveLength(1);
    passarTrava();
    await act(async () => fireEvent.click(produtos().getByRole('button', { name: 'Registrar chegada e conferir' })));
    const [primeiro, segundo] = mocks.registrar.mock.calls.map((c) => (c[1] as FormData).get('idEnvio'));
    expect(primeiro).toBeTruthy();
    expect(segundo).toBe(primeiro);
  });

  it('registrado: o cartão verde com "Conferir agora", as fotos e "Próximo pacote"; o campo e o botão voltam', async () => {
    mocks.respostas = [
      {
        tipo: 'sucesso',
        titulo: 'Chegada registrada',
        mensagem: 'DEV-000009 (pacote sem nenhum número) foi para "Pedidos Chegados - Aguardando Conferência" com 1 unidade',
        nota: 'Escreva DEV-000009 no pacote: é o único número dele (extra).',
        codigos: ['DEV-000009'],
        naoIdentificada: { id: 'n9', codigo: 'DEV-000009', comUnidades: true },
      },
    ];
    render(<FormularioRecebimento />);
    await abrirSemNumero();
    await escolherDoSemNumero('Shopee');
    await somarEan('7891000100103');
    await act(async () => fireEvent.click(produtos().getByRole('button', { name: 'Registrar chegada e conferir' })));
    passarTrava();
    expect(screen.queryByTestId('pacote-sem-numero')).toBeNull();
    expect(screen.getByTestId('cartao-resultado').textContent).toContain('Escreva DEV-000009 no pacote');
    expect(screen.getByRole('button', { name: /^Conferir agora/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Próximo pacote' })).toBeTruthy();
    expect(screen.getByText('Fotos do pacote')).toBeTruthy();
    expect(screen.getByLabelText('Código de Rastreamento')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Pacote sem nenhum número' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('Chegada registrada');
  });

  it('cada pacote sem número tem o seu idEnvio: o próximo não repete o anterior', async () => {
    const verde = (n: string) => ({ tipo: 'sucesso', titulo: 'Pacote sem número registrado', mensagem: n, codigos: [n], naoIdentificada: { id: n, codigo: n } });
    mocks.respostas = [verde('DEV-000010'), verde('DEV-000011')];
    render(<FormularioRecebimento />);
    for (let i = 0; i < 2; i++) {
      await abrirSemNumero();
      await escolherDoSemNumero('Não sei');
      await act(async () => fireEvent.click(produtos().getByRole('button', { name: SEM_PRODUTOS })));
    }
    const [primeiro, segundo] = mocks.registrar.mock.calls.map((c) => (c[1] as FormData).get('idEnvio'));
    expect(segundo).not.toBe(primeiro);
  });

  it('o Voltar da escolha do marketplace sai do pacote sem número e volta ao campo', async () => {
    render(<FormularioRecebimento />);
    await abrirSemNumero();
    passarTrava();
    await act(async () => fireEvent.click(secao().getByRole('button', { name: 'Voltar' })));
    expect(screen.queryByTestId('pacote-sem-numero')).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText('Código de Rastreamento'));
    expect(mocks.registrar).not.toHaveBeenCalled();
  });

  it('enquanto uma leitura é enviada, o botão espera (a resposta dela fecharia o pacote sem número)', async () => {
    let responder: (estado: EstadoRecebimento) => void = () => undefined;
    mocks.registrar.mockImplementationOnce(() => new Promise<EstadoRecebimento>((r) => (responder = r)));
    render(<FormularioRecebimento />);
    await lerPeloCampo('BR1');
    expect((screen.getByRole('button', { name: 'Pacote sem nenhum número' }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => responder(VERDE));
    expect((screen.getByRole('button', { name: 'Pacote sem nenhum número' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('com a pergunta "De onde veio este pacote?" na tela (o pacote tem número), o botão não aparece', async () => {
    mocks.respostas = [{ tipo: 'nao_encontrada', rastreio: 'BR404' }];
    render(<FormularioRecebimento />);
    await lerPeloCampo('BR404');
    expect(screen.queryByRole('button', { name: 'Pacote sem nenhum número' })).toBeNull();
  });
});
