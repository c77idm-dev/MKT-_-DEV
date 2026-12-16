// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StatusDevolucao } from '@/modules/devolucoes/dominio';
import type { EstadoAcaoGestor } from './acoes';
import { FormularioEncerrar, FormularioIdentificar, TRAVA_CONFIRMACAO_MS } from './AcoesGestor';

// O código vem da rota (useParams); cada teste pode trocar o que a URL traz.
const rota = vi.hoisted(() => ({ codigo: 'DEV-000437' }));
vi.mock('next/navigation', () => ({ useParams: () => ({ codigo: rota.codigo }) }));

beforeAll(() => {
  Element.prototype.scrollIntoView = () => undefined;
});

// Só o performance.now é falso: a trava do toque duplo conta o tempo por ele, e os timers do React seguem reais.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['performance'] });
});

afterEach(() => {
  vi.useRealTimers();
  rota.codigo = 'DEV-000437';
});

const PERGUNTA = 'Tem certeza? A DEV-000437 sai da espera de chegada e isso não se desfaz pela tela.';

function montar(acao = vi.fn(async (): Promise<EstadoAcaoGestor> => ({ erros: [] })), status: StatusDevolucao = 'PENDENTE_CHEGADA') {
  const tela = render(<FormularioEncerrar acao={acao} status={status} />);
  return { acao, ...tela };
}

function escreverMotivo(texto = 'Cliente desistiu da devolução') {
  fireEvent.change(screen.getByLabelText('Motivo'), { target: { value: texto } });
}

/** O tempo de ler a pergunta: depois dele, o "Sim" envia. */
function lerPergunta() {
  vi.advanceTimersByTime(TRAVA_CONFIRMACAO_MS);
}

describe('FormularioEncerrar (spec §5.2: Pendente de chegada → Cancelada ou Extraviada, só o Gestor)', () => {
  it('tem o título; o bloco recolhido agora é o "Corrigir (Gestor) (extra)" (PainelCorrigir)', () => {
    const { container } = montar();
    expect(container.querySelector('details')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Cancelar ou marcar como extraviada' })).toBeTruthy();
  });

  it('avisa que não é a chegada e que quem registra é o Operador, sem levar o Gestor à Bancada (E36)', () => {
    montar();
    const aviso = screen.getByText(/Quem registra a chegada é o Operador, ao receber o pacote na Bancada\./);
    expect(aviso.textContent).toContain('Isto não registra a chegada.');
    expect(aviso.textContent).toContain('(extra)');
    expect(screen.queryByRole('link', { name: /Receber pacote|Bancada/ })).toBeNull();
  });

  it('(extra, E29) depois da chegada, a pergunta diz de onde a devolução sai, e o aviso da chegada some', () => {
    const perguntas: [StatusDevolucao, string][] = [
      ['AGUARDANDO_CONFERENCIA', 'Tem certeza? A DEV-000437 sai da espera da conferência e isso não se desfaz pela tela.'],
      ['EM_CONFERENCIA', 'Tem certeza? A DEV-000437 sai da conferência (a trava de quem confere é solta) e isso não se desfaz pela tela.'],
    ];
    for (const [status, texto] of perguntas) {
      const { unmount } = montar(undefined, status);
      expect(screen.queryByText(/Quem registra a chegada é o Operador/)).toBeNull();
      fireEvent.click(screen.getByRole('radio', { name: 'Cancelada' }));
      escreverMotivo();
      fireEvent.click(screen.getByRole('button', { name: 'Cancelar devolução' }));
      expect(screen.getByText(texto)).toBeTruthy();
      unmount();
    }
  });

  it('nenhuma opção vem marcada e o botão é neutro até a escolha', () => {
    montar();
    expect((screen.getByRole('radio', { name: 'Cancelada' }) as HTMLInputElement).checked).toBe(false);
    expect((screen.getByRole('radio', { name: 'Extraviada' }) as HTMLInputElement).checked).toBe(false);
    expect(screen.getByRole('button', { name: 'Escolha uma opção' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Registrar' })).toBeNull();
  });

  it('o texto do botão segue a escolha', () => {
    montar();
    fireEvent.click(screen.getByRole('radio', { name: 'Cancelada' }));
    expect(screen.getByRole('button', { name: 'Cancelar devolução' })).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'Extraviada' }));
    expect(screen.getByRole('button', { name: 'Marcar como extraviada' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Cancelar devolução' })).toBeNull();
  });

  it('sem escolha, mostra o erro em português, leva o foco à 1ª opção e não chama a ação', async () => {
    const { acao } = montar();
    escreverMotivo();
    fireEvent.click(screen.getByRole('button', { name: 'Escolha uma opção' }));
    expect(screen.getByRole('alert').textContent).toBe('Escolha se a devolução foi cancelada ou extraviada.');
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Cancelada' }));
    expect(screen.queryByText(PERGUNTA)).toBeNull();
    await new Promise((ok) => setTimeout(ok, 0));
    expect(acao).not.toHaveBeenCalled();
    // Escolher tira o erro.
    fireEvent.click(screen.getByRole('radio', { name: 'Cancelada' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('o 1º toque só mostra a confirmação (com o foco nela) e não chama a ação', async () => {
    const { acao } = montar();
    fireEvent.click(screen.getByRole('radio', { name: 'Cancelada' }));
    escreverMotivo();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar devolução' }));
    const pergunta = screen.getByText(PERGUNTA);
    expect(document.activeElement).toBe(pergunta);
    expect(screen.getByRole('button', { name: 'Sim, cancelar devolução' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Voltar' })).toBeTruthy();
    await new Promise((ok) => setTimeout(ok, 0));
    expect(acao).not.toHaveBeenCalled();
  });

  it('um toque duplo não cancela: o "Sim" tocado logo depois de a pergunta abrir não envia (E24)', async () => {
    const { acao } = montar();
    fireEvent.click(screen.getByRole('radio', { name: 'Cancelada' }));
    escreverMotivo();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar devolução' }));
    // O 2º toque de um toque duplo cai no "Sim", que ocupa parte do lugar do botão.
    fireEvent.click(screen.getByRole('button', { name: 'Sim, cancelar devolução' }));
    vi.advanceTimersByTime(300);
    fireEvent.click(screen.getByRole('button', { name: 'Sim, cancelar devolução' }));
    await new Promise((ok) => setTimeout(ok, 0));
    expect(acao).not.toHaveBeenCalled();
    // A pergunta continua na tela, esperando o "Sim" de quem leu.
    expect(screen.getByText(PERGUNTA)).toBeTruthy();

    vi.advanceTimersByTime(TRAVA_CONFIRMACAO_MS - 300);
    fireEvent.click(screen.getByRole('button', { name: 'Sim, cancelar devolução' }));
    await vi.waitFor(() => expect(acao).toHaveBeenCalledTimes(1));
  });

  it('a trava recomeça a cada vez que a pergunta abre', async () => {
    const { acao } = montar();
    fireEvent.click(screen.getByRole('radio', { name: 'Cancelada' }));
    escreverMotivo();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar devolução' }));
    lerPergunta();
    fireEvent.click(screen.getByRole('button', { name: 'Voltar' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar devolução' }));
    fireEvent.click(screen.getByRole('button', { name: 'Sim, cancelar devolução' }));
    await new Promise((ok) => setTimeout(ok, 0));
    expect(acao).not.toHaveBeenCalled();
  });

  it('Enter numa opção não envia: o navegador acionaria o "Sim", que é o botão padrão (E24)', () => {
    montar();
    const cancelada = screen.getByRole('radio', { name: 'Cancelada' });
    fireEvent.click(cancelada);
    escreverMotivo();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar devolução' }));
    lerPergunta();
    // O fireEvent devolve false quando o evento foi cancelado (preventDefault).
    expect(fireEvent.keyDown(cancelada, { key: 'Enter' })).toBe(false);
    expect(fireEvent.keyDown(screen.getByRole('radio', { name: 'Extraviada' }), { key: 'Enter' })).toBe(false);
    // O motivo continua aceitando quebra de linha, e as outras teclas passam.
    expect(fireEvent.keyDown(screen.getByLabelText('Motivo'), { key: 'Enter' })).toBe(true);
    expect(fireEvent.keyDown(cancelada, { key: ' ' })).toBe(true);
  });

  it('a pergunta mostra o código como o título da página, mesmo com a URL em minúsculas', () => {
    rota.codigo = ' dev-000437 ';
    montar();
    fireEvent.click(screen.getByRole('radio', { name: 'Cancelada' }));
    escreverMotivo();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar devolução' }));
    expect(screen.getByText(PERGUNTA)).toBeTruthy();
  });

  it('"Voltar" fecha a confirmação, devolve o foco ao botão e não chama a ação', async () => {
    const { acao } = montar();
    fireEvent.click(screen.getByRole('radio', { name: 'Extraviada' }));
    escreverMotivo();
    fireEvent.click(screen.getByRole('button', { name: 'Marcar como extraviada' }));
    expect(screen.getByRole('button', { name: 'Sim, marcar como extraviada' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Voltar' }));
    expect(screen.queryByText(PERGUNTA)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sim, marcar como extraviada' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Marcar como extraviada' }));
    await new Promise((ok) => setTimeout(ok, 0));
    expect(acao).not.toHaveBeenCalled();
  });

  it('trocar a escolha durante a confirmação volta ao 1º passo', () => {
    montar();
    fireEvent.click(screen.getByRole('radio', { name: 'Cancelada' }));
    escreverMotivo();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar devolução' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Extraviada' }));
    expect(screen.queryByText(PERGUNTA)).toBeNull();
    expect(screen.getByRole('button', { name: 'Marcar como extraviada' })).toBeTruthy();
  });

  it('o 2º toque, depois de ler a pergunta, chama a ação com o novo status e o motivo (Cancelada)', async () => {
    const { acao } = montar();
    fireEvent.click(screen.getByRole('radio', { name: 'Cancelada' }));
    escreverMotivo('Cliente desistiu da devolução');
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar devolução' }));
    lerPergunta();
    fireEvent.click(screen.getByRole('button', { name: 'Sim, cancelar devolução' }));
    await vi.waitFor(() => expect(acao).toHaveBeenCalledTimes(1));
    const dados = (acao.mock.calls[0] as unknown as [EstadoAcaoGestor, FormData])[1];
    expect(dados.get('para')).toBe('CANCELADA');
    expect(dados.get('motivo')).toBe('Cliente desistiu da devolução');
  });

  it('o 2º toque, depois de ler a pergunta, chama a ação com o novo status e o motivo (Extraviada)', async () => {
    const { acao } = montar();
    fireEvent.click(screen.getByRole('radio', { name: 'Extraviada' }));
    escreverMotivo('Correios confirmaram o extravio');
    fireEvent.click(screen.getByRole('button', { name: 'Marcar como extraviada' }));
    lerPergunta();
    fireEvent.click(screen.getByRole('button', { name: 'Sim, marcar como extraviada' }));
    await vi.waitFor(() => expect(acao).toHaveBeenCalledTimes(1));
    const dados = (acao.mock.calls[0] as unknown as [EstadoAcaoGestor, FormData])[1];
    expect(dados.get('para')).toBe('EXTRAVIADA');
    expect(dados.get('motivo')).toBe('Correios confirmaram o extravio');
  });

  it('durante o envio, as opções e o motivo ficam travados: a tela não mostra outra escolha', async () => {
    let terminar: (estado: EstadoAcaoGestor) => void = () => undefined;
    const acao = vi.fn(() => new Promise<EstadoAcaoGestor>((ok) => (terminar = ok)));
    montar(acao);
    fireEvent.click(screen.getByRole('radio', { name: 'Cancelada' }));
    escreverMotivo();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar devolução' }));
    lerPergunta();
    fireEvent.click(screen.getByRole('button', { name: 'Sim, cancelar devolução' }));
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Registrando…' })).toBeTruthy());
    expect(screen.getByRole('radio', { name: 'Cancelada' }).matches(':disabled')).toBe(true);
    expect(screen.getByRole('radio', { name: 'Extraviada' }).matches(':disabled')).toBe(true);
    expect(screen.getByLabelText('Motivo').matches(':disabled')).toBe(true);
    expect(screen.getByText(PERGUNTA)).toBeTruthy();

    // A ação devolveu um erro: tudo volta a ficar editável.
    await act(async () => terminar({ erros: ['Esta devolução não está mais pendente de chegada.'] }));
    expect(screen.getByRole('radio', { name: 'Extraviada' }).matches(':disabled')).toBe(false);
    expect(screen.getByLabelText('Motivo').matches(':disabled')).toBe(false);
  });
});

describe('FormularioIdentificar (E31): o marketplace que o Operador escolheu já vem marcado', () => {
  const acao = vi.fn(async (): Promise<EstadoAcaoGestor> => ({ erros: [] }));

  it('com canal, o campo começa nele; sem canal ("Não sei"), começa sem escolha', () => {
    const { unmount } = render(<FormularioIdentificar acao={acao} canal="SHOPEE" />);
    expect((screen.getByLabelText('Canal (obrigatório)') as HTMLSelectElement).value).toBe('SHOPEE');
    unmount();
    render(<FormularioIdentificar acao={acao} canal={null} />);
    expect((screen.getByLabelText('Canal (obrigatório)') as HTMLSelectElement).value).toBe('');
  });

  it('(E32) com unidades que o Operador já informou, só liga o pedido: avisa, traz o pedido anotado e esconde os itens', () => {
    render(<FormularioIdentificar acao={acao} canal="SHOPEE" unidades={3} pedido="SP-9" />);
    expect(screen.getByTestId('identificar-unidades-informadas').textContent).toContain('3 unidades');
    expect((screen.getByLabelText('Número do pedido (obrigatório)') as HTMLInputElement).value).toBe('SP-9');
    expect(screen.queryByText('Adicionar item')).toBeNull();
  });

  it('(E32) sem unidades, os campos de item continuam', () => {
    render(<FormularioIdentificar acao={acao} canal={null} />);
    expect(screen.queryByTestId('identificar-unidades-informadas')).toBeNull();
    expect(screen.getByText('Adicionar item')).toBeTruthy();
  });
});

describe('FormularioIdentificar (extra, E40, Suporte nº 132): a venda certa e a empresa certa', () => {
  const acao = vi.fn(async (): Promise<EstadoAcaoGestor> => ({ erros: [] }));

  it('com outra empresa para escolher, diz a empresa de hoje e leva ao "Mudar de empresa" em Corrigir (Gestor)', () => {
    render(<FormularioIdentificar acao={acao} canal={null} empresa={{ atual: 'Megadino', podeMudar: true }} />);
    const dica = screen.getByTestId('identificar-empresa');
    expect(dica.textContent).toContain('Empresa de hoje: Megadino');
    expect(screen.getByRole('link', { name: /Mudar de empresa/ }).getAttribute('href')).toBe('#corrigir');
  });

  it('sem outra empresa para escolher (ou sem a informação), não fala da empresa', () => {
    const { unmount } = render(<FormularioIdentificar acao={acao} canal={null} empresa={{ atual: 'Megadino', podeMudar: false }} />);
    expect(screen.queryByTestId('identificar-empresa')).toBeNull();
    unmount();
    render(<FormularioIdentificar acao={acao} canal={null} />);
    expect(screen.queryByTestId('identificar-empresa')).toBeNull();
  });
});
