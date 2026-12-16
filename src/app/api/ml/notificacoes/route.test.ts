import { beforeEach, describe, expect, it, vi } from 'vitest';

const estado = vi.hoisted(() => ({ segredo: '' as string }));
const receber = vi.hoisted(() => vi.fn(async () => {}));

vi.mock('@/db', () => ({ obterDb: () => ({}) }));
vi.mock('@/modules/fila/fila', () => ({ obterFila: () => ({}) }));
vi.mock('@/modules/mercado-livre/config', () => ({ configML: () => ({ clientId: '', notificacoesSegredo: estado.segredo }) }));
vi.mock('@/modules/mercado-livre/notificacoes', () => ({ receberNotificacaoML: receber }));

import { POST } from './route';

const SEGREDO = 'a'.repeat(16);

function aviso(k?: string): Request {
  const url = k === undefined ? 'http://x/api/ml/notificacoes' : `http://x/api/ml/notificacoes?k=${k}`;
  return new Request(url, { method: 'POST', body: JSON.stringify({ topic: 'claims', resource: '/post-purchase/v1/claims/1', application_id: 'app' }) });
}

beforeEach(() => {
  estado.segredo = '';
  receber.mockClear();
});

describe('POST /api/ml/notificacoes: segredo do webhook (M1)', () => {
  it('com segredo configurado e sem ?k=, responde 404 e não processa', async () => {
    estado.segredo = SEGREDO;
    expect((await POST(aviso())).status).toBe(404);
    expect(receber).not.toHaveBeenCalled();
  });

  it('com segredo configurado e ?k= errado, responde 404 e não processa', async () => {
    estado.segredo = SEGREDO;
    expect((await POST(aviso('b'.repeat(16)))).status).toBe(404);
    expect(receber).not.toHaveBeenCalled();
  });

  it('com segredo configurado e ?k= certo, responde 200 e processa', async () => {
    estado.segredo = SEGREDO;
    expect((await POST(aviso(SEGREDO))).status).toBe(200);
    expect(receber).toHaveBeenCalledTimes(1);
  });

  it('sem segredo configurado, aceita como antes (200), ignorando ?k=', async () => {
    estado.segredo = '';
    expect((await POST(aviso())).status).toBe(200);
    expect(receber).toHaveBeenCalledTimes(1);
  });
});
