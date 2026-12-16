// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversaJson, MensagemJson } from '@/modules/chat/tela';

const mocks = vi.hoisted(() => ({ enviar: vi.fn(), visto: vi.fn(), resolver: vi.fn(), registrar: vi.fn() }));
vi.mock('@/modules/chat/acoes', () => ({
  enviarMensagemAcao: mocks.enviar,
  marcarVistoAcao: mocks.visto,
  resolverConversaAcao: mocks.resolver,
}));
vi.mock('@/modules/midia/acoes', () => ({ registrarEnvioAcao: mocks.registrar }));

import { ConversaDevolucao } from './ConversaDevolucao';

function msg(p: Partial<MensagemJson> = {}): MensagemJson {
  return {
    id: 'm1',
    autorPerfil: 'OPERADOR',
    autorNome: 'Ana',
    minha: true,
    doMeuLado: true,
    texto: 'oi',
    criadaEm: new Date().toISOString(),
    foto: null,
    fotoRemovida: false,
    vistaPeloOutroLado: false,
    ...p,
  };
}

function conversa(p: Partial<ConversaJson> = {}): ConversaJson {
  return {
    devolucaoId: 'd1',
    codigo: 'DEV-000012',
    mensagens: [],
    situacao: null,
    vistoPeloOutroLadoAte: null,
    ultimaMensagemEm: null,
    resolvidaEm: null,
    temMaisAntigas: false,
    meuLado: 'OPERADOR',
    podeEscrever: true,
    empresaNome: 'Empresa A',
    geradaEm: new Date().toISOString(),
    ...p,
  };
}

let respostas: ConversaJson[];
const fetchFalso = vi.fn(async () => {
  const corpo = respostas.length > 1 ? respostas.shift()! : respostas[0];
  return new Response(JSON.stringify(corpo), { status: 200, headers: { 'content-type': 'application/json' } });
});

beforeEach(() => {
  respostas = [conversa()];
  vi.stubGlobal('fetch', fetchFalso);
  fetchFalso.mockClear();
  mocks.enviar.mockReset();
  mocks.visto.mockReset().mockResolvedValue({ ok: true });
  mocks.resolver.mockReset();
  window.sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ConversaDevolucao', () => {
  it('a aba "Suporte do sistema" aparece desabilitada, com "em breve"', async () => {
    render(<ConversaDevolucao devolucaoId="d1" codigo="DEV-000012" podeResolver={false} />);
    const suporte = screen.getByRole('tab', { name: /Suporte do sistema/ });
    expect((suporte as HTMLButtonElement).disabled).toBe(true);
    expect(suporte.textContent).toContain('em breve');
    expect(screen.getByRole('tab', { name: 'Sobre a devolução' }).getAttribute('aria-selected')).toBe('true');
    await screen.findByText(/Nenhuma mensagem ainda/);
    expect(fetchFalso).toHaveBeenCalledWith('/api/conversas/DEV-000012/mensagens', expect.anything());
  });

  it('(extra, E39) com `suporte`, a aba abre o painel do suporte e "Sobre a devolução" volta à conversa', async () => {
    render(<ConversaDevolucao devolucaoId="d1" codigo="DEV-000012" podeResolver={false} suporte />);
    await screen.findByText(/Nenhuma mensagem ainda/);
    const aba = screen.getByRole('tab', { name: 'Suporte do sistema' });
    expect((aba as HTMLButtonElement).disabled).toBe(false);
    expect(aba.textContent).not.toContain('em breve');
    fireEvent.click(aba);
    expect(aba.getAttribute('aria-selected')).toBe('true');
    const novo = await screen.findByRole('link', { name: 'Novo pedido sobre DEV-000012' });
    expect(novo.getAttribute('href')).toContain('referencia=DEV-000012');
    expect(screen.queryByText(/Nenhuma mensagem ainda/)).toBeNull();
    const sobre = screen.getByRole('tab', { name: 'Sobre a devolução' });
    fireEvent.click(sobre);
    expect(sobre.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText(/Nenhuma mensagem ainda/)).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Novo pedido sobre DEV-000012' })).toBeNull();
  });

  it('texto com <script> aparece como texto; só http(s) vira link', async () => {
    respostas = [conversa({ mensagens: [msg({ texto: '<script>alert(1)</script> veja https://ex.com e javascript:alert(2)' })] })];
    const { container } = render(<ConversaDevolucao devolucaoId="d1" codigo="DEV-000012" podeResolver={false} />);
    await screen.findByText(/<script>alert\(1\)<\/script>/);
    expect(container.querySelector('script')).toBeNull();
    const links = within(screen.getByLabelText('Mensagens')).getAllByRole('link');
    expect(links.map((l) => l.getAttribute('href'))).toEqual(['https://ex.com']);
  });

  it('envio recusado (prazo de 5 s estourado): mostra o erro e MANTÉM o texto digitado', async () => {
    mocks.enviar.mockResolvedValue({ ok: false, mensagem: 'Não consegui enviar agora. Tente de novo.' });
    render(<ConversaDevolucao devolucaoId="d1" codigo="DEV-000012" podeResolver={false} />);
    const campo = await screen.findByLabelText('Mensagem');
    fireEvent.change(campo, { target: { value: 'A etiqueta veio rasgada' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Não consegui enviar agora. Tente de novo.');
    expect((campo as HTMLTextAreaElement).value).toBe('A etiqueta veio rasgada');
    expect(mocks.enviar).toHaveBeenCalledWith('d1', 'A etiqueta veio rasgada', null);
  });

  it('envio aceito limpa o campo e recarrega a conversa', async () => {
    mocks.enviar.mockResolvedValue({ ok: true, situacao: 'AGUARDANDO_GESTOR' });
    respostas = [conversa(), conversa({ mensagens: [msg({ texto: 'pergunta' })], situacao: 'AGUARDANDO_GESTOR' })];
    render(<ConversaDevolucao devolucaoId="d1" codigo="DEV-000012" podeResolver={false} />);
    const campo = await screen.findByLabelText('Mensagem');
    fireEvent.change(campo, { target: { value: 'pergunta' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    await screen.findByText('pergunta', { selector: 'span' });
    expect((campo as HTMLTextAreaElement).value).toBe('');
    expect(screen.getByText(/enviada$/)).toBeTruthy();
  });

  it('(E34) o texto digitado DURANTE o envio não é apagado quando o envio termina', async () => {
    let concluir: (v: { ok: true; situacao: 'AGUARDANDO_GESTOR' }) => void = () => {};
    mocks.enviar.mockReturnValue(new Promise((resolve) => (concluir = resolve)));
    respostas = [conversa(), conversa({ mensagens: [msg({ texto: 'primeira' })], situacao: 'AGUARDANDO_GESTOR' })];
    render(<ConversaDevolucao devolucaoId="d1" codigo="DEV-000012" podeResolver={false} />);
    const campo = await screen.findByLabelText('Mensagem');
    fireEvent.change(campo, { target: { value: 'primeira' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    fireEvent.change(campo, { target: { value: 'segunda' } });
    concluir({ ok: true, situacao: 'AGUARDANDO_GESTOR' });
    await screen.findByText('primeira', { selector: 'span' });
    expect(mocks.enviar).toHaveBeenCalledWith('d1', 'primeira', null);
    expect((campo as HTMLTextAreaElement).value).toBe('segunda');
  });

  it('mensagem vazia não vai ao servidor', async () => {
    render(<ConversaDevolucao devolucaoId="d1" codigo="DEV-000012" podeResolver={false} />);
    await screen.findByLabelText('Mensagem');
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Escreva a mensagem ou anexe uma foto.');
    expect(mocks.enviar).not.toHaveBeenCalled();
  });

  it('(extra, E39) resposta do Gestor chega com a aba do suporte aberta: só marca visto ao voltar para a conversa', async () => {
    const criada = new Date().toISOString();
    const comResposta = conversa({
      mensagens: [msg({ criadaEm: criada }), msg({ id: 'm2', autorPerfil: 'GESTOR', autorNome: 'Gil', minha: false, doMeuLado: false, texto: 'resposta', criadaEm: criada })],
      situacao: 'RESPONDIDA',
    });
    let atual = conversa();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.startsWith('/api/suporte/')
          ? new Response(JSON.stringify({ pedidos: [], naoLidas: 0 }), { status: 200, headers: { 'content-type': 'application/json' } })
          : new Response(JSON.stringify(atual), { status: 200, headers: { 'content-type': 'application/json' } }),
      ),
    );
    render(<ConversaDevolucao devolucaoId="d1" codigo="DEV-000012" podeResolver={false} suporte />);
    await screen.findByText(/Nenhuma mensagem ainda/);
    fireEvent.click(screen.getByRole('tab', { name: 'Suporte do sistema' }));
    await screen.findByRole('link', { name: 'Novo pedido sobre DEV-000012' });
    atual = comResposta;
    document.dispatchEvent(new Event('visibilitychange'));
    await new Promise((ok) => setTimeout(ok, 50));
    expect(mocks.visto).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('tab', { name: 'Sobre a devolução' }));
    expect(await screen.findByText('resposta')).toBeTruthy();
    await waitFor(() => expect(mocks.visto).toHaveBeenCalledWith('d1'));
  });

  it('"visto pelo Gestor", rodapé do Operador e marcar visto quando chega resposta do Gestor', async () => {
    const criada = new Date().toISOString();
    respostas = [
      conversa({
        mensagens: [msg({ criadaEm: criada }), msg({ id: 'm2', autorPerfil: 'GESTOR', autorNome: 'Gil', minha: false, doMeuLado: false, texto: 'resposta', criadaEm: criada })],
        vistoPeloOutroLadoAte: criada,
        situacao: 'RESPONDIDA',
      }),
    ];
    render(<ConversaDevolucao devolucaoId="d1" codigo="DEV-000012" podeResolver={false} />);
    expect(await screen.findByText(/visto pelo Gestor/)).toBeTruthy();
    expect(screen.getByText(/^Gestor · Gil · /)).toBeTruthy();
    expect(screen.getByText('O Gestor da Empresa A recebe a sua pergunta com a devolução já ligada.')).toBeTruthy();
    await waitFor(() => expect(mocks.visto).toHaveBeenCalledWith('d1'));
  });

  it('o Gestor marca como resolvida com a última mensagem que viu; resolvida mostra o selo', async () => {
    const criada = '2026-12-03T12:40:00.000Z';
    respostas = [
      conversa({ meuLado: 'GESTOR', mensagens: [msg({ minha: false, doMeuLado: false, criadaEm: criada })], situacao: 'AGUARDANDO_GESTOR', ultimaMensagemEm: criada }),
      conversa({ meuLado: 'GESTOR', mensagens: [msg({ minha: false, doMeuLado: false, criadaEm: criada })], situacao: 'RESOLVIDA', resolvidaEm: '2026-12-03T12:45:00.000Z' }),
    ];
    mocks.resolver.mockResolvedValue({ ok: true, situacao: 'RESOLVIDA' });
    render(<ConversaDevolucao devolucaoId="d1" codigo="DEV-000012" podeResolver />);
    fireEvent.click(await screen.findByRole('button', { name: 'Marcar como resolvida' }));
    expect((await screen.findByTestId('conversa-resolvida')).textContent).toBe('Conversa resolvida pelo Gestor · 09:45');
    expect(mocks.resolver).toHaveBeenCalledWith('d1', criada);
    expect(screen.queryByRole('button', { name: 'Marcar como resolvida' })).toBeNull();
  });

  it('o Fiscal só lê: sem campo de mensagem', async () => {
    respostas = [conversa({ meuLado: null, podeEscrever: false, mensagens: [msg({ minha: false, doMeuLado: false })] })];
    render(<ConversaDevolucao devolucaoId="d1" codigo="DEV-000012" podeResolver={false} />);
    await screen.findByText(/Só leitura/);
    expect(screen.queryByLabelText('Mensagem')).toBeNull();
    expect(mocks.visto).not.toHaveBeenCalled();
  });
});
