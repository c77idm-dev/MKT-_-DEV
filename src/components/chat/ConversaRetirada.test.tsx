// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConversaJson, MensagemJson } from '@/modules/chat/tela';

/** (extra, E35, Frente C) A conversa da retirada do Full: o mesmo componente interno, com as ações e os textos da retirada. */

const mocks = vi.hoisted(() => ({
  enviar: vi.fn(),
  visto: vi.fn(),
  resolver: vi.fn(),
  enviarDev: vi.fn(),
  vistoDev: vi.fn(),
  resolverDev: vi.fn(),
  transporte: vi.fn(),
}));
vi.mock('@/modules/chat/acoes', () => ({
  enviarMensagemAcao: mocks.enviarDev,
  marcarVistoAcao: mocks.vistoDev,
  resolverConversaAcao: mocks.resolverDev,
  enviarMensagemRetiradaAcao: mocks.enviar,
  marcarVistoRetiradaAcao: mocks.visto,
  resolverConversaRetiradaAcao: mocks.resolver,
}));
vi.mock('@/modules/midia/acoes', () => ({ registrarEnvioAcao: vi.fn() }));
vi.mock('@/components/midia/transporteTus', () => ({ criarTransporteTus: () => mocks.transporte }));
vi.mock('@/components/midia/comprimirFoto', () => ({ comprimirFoto: async (f: File) => f }));

import { ConversaRetirada } from './ConversaRetirada';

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
    retiradaId: 'r1',
    codigo: 'RF-000007',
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
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:previa', revokeObjectURL: () => undefined }));
  fetchFalso.mockClear();
  for (const m of Object.values(mocks)) m.mockReset();
  mocks.visto.mockResolvedValue({ ok: true });
  window.sessionStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ConversaRetirada', () => {
  it('fala da retirada: aba "Sobre a retirada", região com o código RF e o polling pelo código RF', async () => {
    render(<ConversaRetirada retiradaId="r1" codigo="RF-000007" podeResolver={false} />);
    expect(screen.getByRole('tab', { name: 'Sobre a retirada' }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByRole('region', { name: 'Conversa sobre a retirada RF-000007' })).toBeTruthy();
    expect(screen.getByTestId('conversa-retirada')).toBeTruthy();
    expect(screen.queryByTestId('conversa-devolucao')).toBeNull();
    await screen.findByText(/Nenhuma mensagem ainda/);
    expect(fetchFalso).toHaveBeenCalledWith('/api/conversas/RF-000007/mensagens', expect.anything());
    expect(screen.getByText('O Gestor da Empresa A recebe a sua pergunta com a retirada já ligada.')).toBeTruthy();
  });

  it('envia pelas ações da retirada (nunca pelas da devolução) e mantém o texto se o envio falhar', async () => {
    mocks.enviar.mockResolvedValue({ ok: false, mensagem: 'Não consegui enviar agora. Tente de novo.' });
    render(<ConversaRetirada retiradaId="r1" codigo="RF-000007" podeResolver={false} />);
    const campo = await screen.findByLabelText('Mensagem');
    fireEvent.change(campo, { target: { value: 'Veio uma peça a mais' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enviar' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Não consegui enviar agora. Tente de novo.');
    expect(mocks.enviar).toHaveBeenCalledWith('r1', 'Veio uma peça a mais', null);
    expect(mocks.enviarDev).not.toHaveBeenCalled();
    expect((campo as HTMLTextAreaElement).value).toBe('Veio uma peça a mais');
  });

  it('marca "visto" e resolve pelas ações da retirada', async () => {
    const criada = '2026-12-04T12:40:00.000Z';
    respostas = [
      conversa({ meuLado: 'GESTOR', mensagens: [msg({ minha: false, doMeuLado: false, criadaEm: criada })], situacao: 'AGUARDANDO_GESTOR', ultimaMensagemEm: criada }),
      conversa({ meuLado: 'GESTOR', mensagens: [msg({ minha: false, doMeuLado: false, criadaEm: criada })], situacao: 'RESOLVIDA', resolvidaEm: '2026-12-04T12:45:00.000Z' }),
    ];
    mocks.resolver.mockResolvedValue({ ok: true, situacao: 'RESOLVIDA' });
    render(<ConversaRetirada retiradaId="r1" codigo="RF-000007" podeResolver />);
    await waitFor(() => expect(mocks.visto).toHaveBeenCalledWith('r1'));
    fireEvent.click(await screen.findByRole('button', { name: 'Marcar como resolvida' }));
    await screen.findByTestId('conversa-resolvida');
    expect(mocks.resolver).toHaveBeenCalledWith('r1', criada);
    expect(mocks.vistoDev).not.toHaveBeenCalled();
    expect(mocks.resolverDev).not.toHaveBeenCalled();
  });

  it('a foto anexada sobe como CHAT da retirada (o transporte recebe `retirada: true` e o id da retirada)', async () => {
    mocks.transporte.mockResolvedValue({ ok: true, evidenciaId: 'e1' });
    render(<ConversaRetirada retiradaId="r1" codigo="RF-000007" podeResolver={false} />);
    await screen.findByLabelText('Mensagem');
    const arquivo = new File([new Uint8Array([1, 2, 3])], 'foto.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByTestId('anexar-foto'), { target: { files: [arquivo] } });
    await screen.findByText('Foto pronta para enviar.');
    expect(mocks.transporte).toHaveBeenCalledWith(expect.objectContaining({ devolucaoId: 'r1', retirada: true, tipo: 'CHAT', itemId: null }), expect.anything());
  });

  it('o Fiscal só lê: sem campo de mensagem', async () => {
    respostas = [conversa({ meuLado: null, podeEscrever: false, mensagens: [msg({ minha: false, doMeuLado: false })] })];
    render(<ConversaRetirada retiradaId="r1" codigo="RF-000007" podeResolver={false} />);
    await screen.findByText(/Só leitura/);
    expect(screen.queryByLabelText('Mensagem')).toBeNull();
  });
});
