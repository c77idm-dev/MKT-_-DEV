import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const estado = vi.hoisted(() => ({ segredo: 'segredo-de-teste-NAO-USAR-em-producao-0123456789', entradaUrl: '', ip: '9.9.9.9' }));
const entrarPeloBitbrain = vi.hoisted(() => vi.fn());
vi.mock('@/db', () => ({ obterDb: () => ({}) }));
// O servidor.ts começa com `import 'server-only'`, que quebra fora do Next (o mesmo mock de login/acoes.test.ts).
vi.mock('@/modules/auth/servidor', () => ({ COOKIE_SESSAO: 'sessao' }));
vi.mock('@/modules/auth/entrada-bitbrain', () => ({ entrarPeloBitbrain }));
vi.mock('@/modules/auth/config-bitbrain', async (original) => ({
  ...(await original<typeof import('@/modules/auth/config-bitbrain')>()),
  configEntradaBitbrain: () => ({ segredo: estado.segredo, entradaUrl: estado.entradaUrl, consultaUrl: '', consultaToken: '', chaveSoBitbrain: false }),
}));
vi.mock('@/lib/env', () => ({ lerEnv: () => ({ NODE_ENV: 'test', PERMITIR_FALSOS: '0' }) }));

import { GET } from './route';

const PASSE_SECRETO = 'cabecalho-secreto.conteudo-secreto.assinatura-secreta';
const USUARIO = { id: 'u1', nome: 'Gestor', email: 'g@x.com', perfil: 'GESTOR' as const };

function pedido(consulta: string, extras: Record<string, string> = {}) {
  return new NextRequest(`http://app.exemplo.com.br/entrar${consulta}`, {
    headers: { host: 'app.exemplo.com.br', 'x-forwarded-host': 'app.exemplo.com.br', 'x-forwarded-proto': 'https', 'x-forwarded-for': estado.ip, ...extras },
  });
}

let aviso: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  estado.segredo = 'segredo-de-teste-NAO-USAR-em-producao-0123456789';
  estado.entradaUrl = '';
  estado.ip = '9.9.9.9';
  entrarPeloBitbrain.mockReset();
  aviso = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => aviso.mockRestore());

function conferir(r: Response, local: string, status = 303) {
  expect(r.status).toBe(status);
  expect(r.headers.get('location')).toBe(`https://app.exemplo.com.br${local}`);
  expect(r.headers.get('cache-control')).toBe('no-store');
  expect(r.headers.get('referrer-policy')).toBe('no-referrer');
  expect(r.headers.get('location')).not.toContain('passe=');
}

describe('GET /entrar (extra)', () => {
  it('entrada desligada (sem segredo): /entrar/falhou, sem consultar nada', async () => {
    estado.segredo = '';
    conferir(await GET(pedido(`?passe=${PASSE_SECRETO}`)), '/entrar/falhou');
    expect(entrarPeloBitbrain).not.toHaveBeenCalled();
  });

  it('entrada desligada: pedido anônimo não gera linha de log, e o limitador já conta o IP', async () => {
    estado.segredo = '';
    estado.ip = '4.4.4.4';
    for (let i = 0; i < 30; i++) conferir(await GET(pedido(`?passe=${PASSE_SECRETO}`)), '/entrar/falhou');
    expect(aviso).not.toHaveBeenCalled();
    // O 31º pedido do mesmo IP bate no limite (o limitador vem antes da checagem de "desligada").
    estado.segredo = 'segredo-de-teste-NAO-USAR-em-producao-0123456789';
    conferir(await GET(pedido(`?passe=${PASSE_SECRETO}`)), '/entrar/falhou');
    expect(entrarPeloBitbrain).not.toHaveBeenCalled();
    expect(aviso).toHaveBeenCalledWith('[entrada-bitbrain]', 'limite', '');
  });

  it('sem passe na query: /entrar/falhou', async () => {
    conferir(await GET(pedido('')), '/entrar/falhou');
    expect(entrarPeloBitbrain).not.toHaveBeenCalled();
  });

  it('ok com destino interno: grava o cookie da sessão e vai para o destino', async () => {
    entrarPeloBitbrain.mockResolvedValue({ ok: true, usuario: USUARIO, token: 'tok-1', expiraEm: new Date('2026-12-10T00:00:00Z') });
    const r = await GET(pedido(`?passe=${PASSE_SECRETO}&destino=/fluxo/analise`));
    conferir(r, '/fluxo/analise');
    const cookie = r.cookies.get('sessao');
    expect(cookie?.value).toBe('tok-1');
    expect(r.headers.get('set-cookie')).toMatch(/HttpOnly/i);
    expect(r.headers.get('set-cookie')).toMatch(/SameSite=lax/i);
    expect(entrarPeloBitbrain).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ passe: PASSE_SECRETO, tokenSessaoAtual: null }));
  });

  it('passa o token da sessão atual para ser encerrado', async () => {
    entrarPeloBitbrain.mockResolvedValue({ ok: true, usuario: USUARIO, token: 'tok-2', expiraEm: new Date() });
    await GET(pedido(`?passe=${PASSE_SECRETO}`, { cookie: 'sessao=antigo' }));
    expect(entrarPeloBitbrain).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ tokenSessaoAtual: 'antigo' }));
  });

  it.each([['//evil.com'], ['https://evil.com'], ['/\\evil.com'], ['/日本']])('ok com destino %j: página inicial do perfil', async (destino) => {
    entrarPeloBitbrain.mockResolvedValue({ ok: true, usuario: USUARIO, token: 'tok-3', expiraEm: new Date() });
    conferir(await GET(pedido(`?passe=${PASSE_SECRETO}&destino=${encodeURIComponent(destino)}`)), '/fluxo');
  });

  it('o Operador cai na Bancada', async () => {
    entrarPeloBitbrain.mockResolvedValue({ ok: true, usuario: { ...USUARIO, perfil: 'OPERADOR' }, token: 'tok-4', expiraEm: new Date() });
    conferir(await GET(pedido(`?passe=${PASSE_SECRETO}`)), '/bancada');
  });

  it.each([
    [{ ok: false, motivo: 'sem_acesso' }, '/entrar/sem-acesso'],
    [{ ok: false, motivo: 'conflito' }, '/entrar/sem-acesso'],
    [{ ok: false, motivo: 'repetido' }, '/entrar/falhou'],
    [{ ok: false, motivo: 'passe', detalhe: 'assinatura' }, '/entrar/falhou'],
  ])('recusa %j: %s, sem cookie e sem o passe no log', async (resultado, local) => {
    entrarPeloBitbrain.mockResolvedValue(resultado);
    const r = await GET(pedido(`?passe=${PASSE_SECRETO}`));
    conferir(r, local);
    expect(r.headers.get('set-cookie')).toBeNull();
    expect(aviso).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(aviso.mock.calls)).not.toContain('secret');
  });

  it('erro inesperado: /entrar/falhou, e o log não traz o passe', async () => {
    entrarPeloBitbrain.mockRejectedValue(new Error('banco fora'));
    conferir(await GET(pedido(`?passe=${PASSE_SECRETO}`)), '/entrar/falhou');
    expect(JSON.stringify(aviso.mock.calls)).not.toContain('secret');
  });

  it('mais de 30 pedidos por minuto do mesmo IP: /entrar/falhou sem consultar; outro IP segue', async () => {
    entrarPeloBitbrain.mockResolvedValue({ ok: false, motivo: 'repetido' });
    estado.ip = '5.5.5.5';
    for (let i = 0; i < 30; i++) await GET(pedido(`?passe=${PASSE_SECRETO}`));
    entrarPeloBitbrain.mockClear();
    conferir(await GET(pedido(`?passe=${PASSE_SECRETO}`)), '/entrar/falhou');
    expect(entrarPeloBitbrain).not.toHaveBeenCalled();
    estado.ip = '6.6.6.6';
    await GET(pedido(`?passe=${PASSE_SECRETO}`));
    expect(entrarPeloBitbrain).toHaveBeenCalledTimes(1);
  });

  it('o Location nunca usa o host do pedido quando ele não é um endereço público válido: caminho relativo', async () => {
    entrarPeloBitbrain.mockResolvedValue({ ok: false, motivo: 'repetido' });
    const r = await GET(pedido(`?passe=${PASSE_SECRETO}`, { host: 'evil.com/x', 'x-forwarded-host': 'evil.com/x' }));
    expect(r.status).toBe(303);
    expect(r.headers.get('location')).toBe('/entrar/falhou');
  });
});
