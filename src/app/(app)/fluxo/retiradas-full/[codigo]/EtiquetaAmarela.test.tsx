// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TRAVA_TOQUE_DUPLO_MS } from '@/components/venda/useTravaToqueDuplo';
import type { FichaVenda } from '@/modules/mercado-livre/ficha-venda';
import type { ResultadoEtiquetaAmarela } from './acoes';
import { EtiquetaAmarela, type AcoesEtiquetaAmarela } from './EtiquetaAmarela';

const PEDIDO = '2000018992531744';

function ficha(devolucaoId: string, codigo: string): FichaVenda {
  return {
    devolucaoId,
    codigo,
    status: 'NO_CD_MARKETPLACE',
    conta: null,
    motivo: null,
    situacaoReclamacao: null,
    temReclamacao: true,
    vendas: [],
    produtos: [{ sku: `SKU-${codigo}`, descricao: `Produto ${codigo}`, fotoUrl: null, quantidade: 1 }],
  };
}

function acoesDe(procurar: ResultadoEtiquetaAmarela, darChegada?: ResultadoEtiquetaAmarela, criar?: ResultadoEtiquetaAmarela): AcoesEtiquetaAmarela {
  return {
    procurar: vi.fn(async () => procurar),
    darChegada: vi.fn(async () => darChegada ?? procurar),
    criarEDarChegada: vi.fn(async () => criar ?? procurar),
  };
}

/** (extra) A região role="status" que anuncia a ficha (ou a lista), sempre no DOM. */
function anuncio(): HTMLElement {
  const regiao = document.getElementById('anuncio-etiqueta-amarela');
  if (!regiao || regiao.getAttribute('role') !== 'status') throw new Error('sem a região do anúncio');
  return regiao;
}

async function procurarPedido(numero = PEDIDO) {
  fireEvent.click(screen.getByRole('button', { name: 'Etiqueta amarela (devolução do ML)' }));
  fireEvent.change(screen.getByLabelText('Número do pedido (impresso na etiqueta)'), { target: { value: numero } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Procurar' })));
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['performance'] });
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

describe('EtiquetaAmarela (Retirada do Full, extra, E27)', () => {
  it('o botão abre o campo do número do pedido, com o foco nele', () => {
    render(<EtiquetaAmarela retiradaId="r1" acoes={acoesDe({ tipo: 'erro', mensagem: 'x' })} />);
    expect(anuncio().textContent).toBe('');
    const botao = screen.getByRole('button', { name: 'Etiqueta amarela (devolução do ML)' });
    expect(botao.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByLabelText('Número do pedido (impresso na etiqueta)')).toBeNull();
    fireEvent.click(botao);
    expect(botao.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(screen.getByLabelText('Número do pedido (impresso na etiqueta)'));
  });

  it('achada: a ficha com "Dar chegada nesta devolução"; o toque logo que ela aparece não vale; depois, registra a tocada', async () => {
    const acoes = acoesDe(
      { tipo: 'escolher', codigoLido: PEDIDO, lidaEm: 1, fichas: [ficha('a', 'DEV-000071')] },
      { tipo: 'chegada', codigos: ['DEV-000071'], mensagem: 'DEV-000071 · voltou do armazém do ML (extra) · 24/11/2026 10:30' },
    );
    const aoDarChegada = vi.fn();
    render(<EtiquetaAmarela retiradaId="r1" acoes={acoes} aoDarChegada={aoDarChegada} />);
    await procurarPedido();
    expect(acoes.procurar).toHaveBeenCalledWith('r1', PEDIDO);
    expect(screen.getByText('DEV-000071', { selector: 'p' })).toBeTruthy();
    // (extra) A ficha não recebe o foco (o Enter não cai no botão): a região role="status", sempre no DOM, a anuncia.
    expect(anuncio().textContent).toBe('Achada: DEV-000071. Confira a venda e toque em “Dar chegada nesta devolução”. A chegada ainda não foi registrada.');
    expect(document.activeElement).toBe(screen.getByLabelText('Número do pedido (impresso na etiqueta)'));
    const dar = screen.getByRole('button', { name: 'Dar chegada nesta devolução DEV-000071' });
    await act(async () => fireEvent.click(dar));
    expect(acoes.darChegada).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(TRAVA_TOQUE_DUPLO_MS));
    await act(async () => fireEvent.click(dar));
    expect(acoes.darChegada).toHaveBeenCalledWith('r1', 'a', PEDIDO);
    expect(aoDarChegada).toHaveBeenCalledWith(1);
    const aviso = screen.getByText('Chegada registrada').closest('[role="status"]') as HTMLElement;
    expect(aviso.textContent).toContain('Chegada registrada');
    expect(aviso.textContent).toContain('DEV-000071 · voltou do armazém do ML (extra)');
    expect(aviso.textContent).toContain('não entra nos itens desta retirada');
    expect(document.activeElement).toBe(aviso);
    expect((screen.getByLabelText('Número do pedido (impresso na etiqueta)') as HTMLInputElement).value).toBe('');
  });

  it('várias devoluções do pedido: a lista, cada uma com o seu botão', async () => {
    render(
      <EtiquetaAmarela
        retiradaId="r1"
        acoes={acoesDe({ tipo: 'escolher', codigoLido: PEDIDO, lidaEm: 1, fichas: [ficha('a', 'DEV-000071'), ficha('b', 'DEV-000072')] })}
      />,
    );
    await procurarPedido();
    expect(anuncio().textContent).toBe(
      'Este pedido tem 2 devoluções esperando o pacote: DEV-000071 e DEV-000072. Toque em “Dar chegada nesta devolução” na que chegou.',
    );
    const itens = within(screen.getByRole('list', { name: 'Devoluções do pedido' })).getAllByRole('listitem');
    expect(itens.map((i) => within(i).getByRole('button').textContent)).toEqual(['Dar chegada nesta devolução DEV-000071', 'Dar chegada nesta devolução DEV-000072']);
  });

  it('não achou, ou bloqueada: a mensagem em alerta, com o foco nela', async () => {
    render(<EtiquetaAmarela retiradaId="r1" acoes={acoesDe({ tipo: 'erro', mensagem: `Nenhuma devolução do ML com o pedido ${PEDIDO}.` })} />);
    await procurarPedido();
    expect(screen.getByRole('alert').textContent).toBe(`Nenhuma devolução do ML com o pedido ${PEDIDO}.`);
    expect(document.activeElement).toBe(screen.getByRole('alert'));
    cleanup();
    render(
      <EtiquetaAmarela
        retiradaId="r1"
        acoes={acoesDe({ tipo: 'aviso', titulo: 'Fale com o Gestor', mensagem: 'DEV-000071 está cancelada. Separe o pacote e avise o Gestor.', codigos: ['DEV-000071'] })}
      />,
    );
    await procurarPedido();
    expect(screen.getByRole('alert').textContent).toContain('Fale com o Gestor');
    expect(screen.getByRole('link', { name: 'DEV-000071' }).getAttribute('href')).toBe('/fluxo/devolucoes/DEV-000071');
  });

  it('campo vazio: pede o número sem chamar o servidor', async () => {
    const acoes = acoesDe({ tipo: 'erro', mensagem: 'x' });
    render(<EtiquetaAmarela retiradaId="r1" acoes={acoes} />);
    await procurarPedido('  ');
    expect(screen.getByRole('alert').textContent).toBe('Digite o número do pedido.');
    expect(acoes.procurar).not.toHaveBeenCalled();
  });
});

describe('EtiquetaAmarela: o pedido que não está no sistema, lido no ML (extra, 08/12)', () => {
  const PEDIDO_ML = '2000018490532372';
  const NO_ML: ResultadoEtiquetaAmarela = {
    tipo: 'pedido_no_ml',
    codigoLido: PEDIDO_ML.slice(1),
    lidaEm: 1,
    pedido: PEDIDO_ML,
    vendidaEm: '16/09/2026 10:20',
    itens: [
      { titulo: 'Brinquedo dinossauro', sku: '104824', quantidade: 1 },
      { titulo: 'Brinde', sku: null, quantidade: 2 },
    ],
  };

  it('o cartão do pedido no ML: a data, cada linha e o aviso; o foco fica no campo e a região role="status" anuncia', async () => {
    render(<EtiquetaAmarela retiradaId="r1" acoes={acoesDe(NO_ML)} />);
    await procurarPedido(PEDIDO_ML.slice(1));
    const cartao = screen.getByText(`Pedido ${PEDIDO_ML} no Mercado Livre`).closest('div') as HTMLElement;
    expect(cartao.textContent).toContain('16/09/2026 10:20');
    const linhas = within(screen.getByRole('list', { name: 'Itens do pedido' })).getAllByRole('listitem');
    expect(linhas.map((l) => l.textContent)).toEqual(['Brinquedo dinossauroSKU 104824Quantidade: 1', 'BrindeSem SKU: não entra na devolução (extra)Quantidade: 2']);
    expect(cartao.textContent).toContain('Esta devolução ainda não está no sistema.');
    expect(anuncio().textContent).toBe(
      `Pedido ${PEDIDO_ML} achado no Mercado Livre. Esta devolução ainda não está no sistema. Confira os itens e toque em “Criar a devolução e dar chegada”.`,
    );
    expect(document.activeElement).toBe(screen.getByLabelText('Número do pedido (impresso na etiqueta)'));
  });

  it('"Criar a devolução e dar chegada": o toque logo que o cartão aparece não vale; depois, só a retirada e o número vão ao servidor', async () => {
    const acoes = acoesDe(NO_ML, undefined, { tipo: 'chegada', codigos: ['DEV-000900'], mensagem: 'DEV-000900 · 08/12/2026 11:00', criada: true });
    const aoDarChegada = vi.fn();
    render(<EtiquetaAmarela retiradaId="r1" acoes={acoes} aoDarChegada={aoDarChegada} />);
    await procurarPedido(PEDIDO_ML.slice(1));
    const criar = screen.getByRole('button', { name: 'Criar a devolução e dar chegada' });
    await act(async () => fireEvent.click(criar));
    expect(acoes.criarEDarChegada).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(TRAVA_TOQUE_DUPLO_MS));
    await act(async () => fireEvent.click(criar));
    expect(acoes.criarEDarChegada).toHaveBeenCalledWith('r1', PEDIDO_ML.slice(1));
    expect(aoDarChegada).toHaveBeenCalledWith(1);
    const aviso = screen.getByText('Devolução criada e chegada registrada').closest('[role="status"]') as HTMLElement;
    expect(aviso.textContent).toContain('DEV-000900 · 08/12/2026 11:00');
    expect(aviso.textContent).toContain('não entra nos itens desta retirada');
    expect(document.activeElement).toBe(aviso);
    expect(screen.getByRole('link', { name: 'DEV-000900' }).getAttribute('href')).toBe('/fluxo/devolucoes/DEV-000900');
    expect((screen.getByLabelText('Número do pedido (impresso na etiqueta)') as HTMLInputElement).value).toBe('');
  });

  it('pedido de outra conta, o ML fora do ar ou a recusa ao criar: a mensagem em alerta, com o foco nela', async () => {
    const fora = `O pedido ${PEDIDO_ML} não é da conta Megadino 2 no Mercado Livre. Confira o número na etiqueta amarela e a empresa da retirada.`;
    render(<EtiquetaAmarela retiradaId="r1" acoes={acoesDe({ tipo: 'erro', mensagem: fora })} />);
    await procurarPedido(PEDIDO_ML);
    expect(screen.getByRole('alert').textContent).toBe(fora);
    expect(document.activeElement).toBe(screen.getByRole('alert'));
    cleanup();

    const semResposta = 'O Mercado Livre não respondeu agora. Tente de novo em 1 minuto.';
    render(<EtiquetaAmarela retiradaId="r1" acoes={acoesDe(NO_ML, undefined, { tipo: 'erro', mensagem: semResposta })} />);
    await procurarPedido(PEDIDO_ML);
    act(() => vi.advanceTimersByTime(TRAVA_TOQUE_DUPLO_MS));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Criar a devolução e dar chegada' })));
    expect(screen.getByRole('alert').textContent).toBe(semResposta);
    expect(document.activeElement).toBe(screen.getByRole('alert'));
    expect(screen.queryByRole('button', { name: 'Criar a devolução e dar chegada' })).toBeNull();
  });
});

describe('EtiquetaAmarela: pedido de outra empresa (extra, 11/12)', () => {
  const MENSAGEM = `O pedido ${PEDIDO} é da empresa GENERAL, não da IDMSHOP. Peça ao Gestor para mudar a empresa desta retirada (Corrigir › Mudar de empresa).`;

  it('o Operador vê de quem é o pedido, sem atalho', async () => {
    render(<EtiquetaAmarela retiradaId="r1" acoes={acoesDe({ tipo: 'outra_empresa_ml', mensagem: MENSAGEM, dona: 'GENERAL', podeMudar: false })} />);
    await procurarPedido();
    const aviso = screen.getByTestId('pedido-de-outra-empresa');
    expect(aviso.textContent).toContain('Este pedido é da empresa GENERAL');
    expect(aviso.textContent).toContain(MENSAGEM);
    expect(within(aviso).queryByRole('button')).toBeNull();
    expect(document.activeElement).toBe(aviso);
  });

  it('o Gestor ganha o atalho: abre o Corrigir e leva o foco ao "Nova empresa"', async () => {
    const corrigir = document.createElement('details');
    corrigir.id = 'corrigir';
    const campo = document.createElement('select');
    campo.id = 'mudar-empresa-destino';
    corrigir.appendChild(campo);
    document.body.appendChild(corrigir);
    Element.prototype.scrollIntoView = vi.fn();
    try {
      render(<EtiquetaAmarela retiradaId="r1" acoes={acoesDe({ tipo: 'outra_empresa_ml', mensagem: MENSAGEM, dona: 'GENERAL', podeMudar: true })} />);
      await procurarPedido();
      fireEvent.click(within(screen.getByTestId('pedido-de-outra-empresa')).getByRole('button', { name: 'Mudar a empresa desta retirada (Corrigir)' }));
      expect(corrigir.open).toBe(true);
      expect(document.activeElement).toBe(campo);
    } finally {
      corrigir.remove();
    }
  });
});
