import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchBitbrainFalso } from '@/conectores/marketplace/bitbrain/falso';
import { zerarSuporteFalso } from '@/conectores/marketplace/bitbrain/falso-suporte';
import { usuarios } from '@/db/schema';
import { TOKEN_BITBRAIN_FALSO, URL_BITBRAIN_FALSO } from '@/lib/env';
import { criarSessao } from '@/modules/auth/sessoes';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { zerarLimiteDeConsultas } from '@/modules/chat/limite-consulta';
import { zerarCacheSuporte } from '@/modules/suporte/servidor';
import { criarDbTeste, limparTabelas } from '../../../../tests/helpers/db';
import { criarDevolucaoTeste, criarEmpresaTeste, criarUsuarioDaEmpresa, criarUsuarioTeste } from '../../../../tests/helpers/fabricas';

/** (extra, E39) As rotas /api/suporte/*: a ponte com o Bitbrain falso, com sessão, empresa e as regras do lado das Devoluções. */

const estado = vi.hoisted(() => ({ token: null as string | null, db: null as unknown, ligado: true, enviados: [] as { url: string; campos: Record<string, string> }[] }));
vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: (nome: string) => (nome === 'sessao' && estado.token ? { name: nome, value: estado.token } : undefined) }),
}));
vi.mock('@/db', () => ({ obterDb: () => estado.db }));
vi.mock('@/modules/suporte/config', () => ({
  configSuporte: () =>
    estado.ligado
      ? {
          ligado: true,
          url: URL_BITBRAIN_FALSO,
          token: TOKEN_BITBRAIN_FALSO,
          fetchFn: (async (u, init) => {
            const campos: Record<string, string> = {};
            const corpo = init?.body;
            if (corpo instanceof FormData) for (const [k, v] of corpo.entries()) if (typeof v === 'string') campos[k] = v;
            estado.enviados.push({ url: String(u), campos });
            return fetchBitbrainFalso(u, init);
          }) as typeof fetch,
        }
      : { ligado: false },
}));

const pedidos = await import('./pedidos/route');
const mensagens = await import('./pedidos/[id]/mensagens/route');
const anexos = await import('./anexos/[id]/route');

const { db, sql } = criarDbTeste();
estado.db = db;
let A: string;
let B: string;
let gestor: UsuarioSessao;
let opA: UsuarioSessao;

const MB = 1024 * 1024;
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
function foto(bytes: number): File {
  const c = new Uint8Array(bytes);
  c.set(JPEG);
  return new File([c], 'foto.jpg', { type: 'image/jpeg' });
}
function form(campos: Record<string, string>, fotos: File[] = []): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(campos)) f.set(k, v);
  for (const x of fotos) f.append('fotos', x);
  return f;
}
const req = (caminho: string, init: RequestInit = {}) => new Request(`http://localhost${caminho}`, init);
const params = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve(p) });

async function entrarComo(u: UsuarioSessao, bitbrainId: string | null) {
  await db.update(usuarios).set({ bitbrainId }).where(eq(usuarios.id, u.id));
  estado.token = (await criarSessao(db, u.id)).token;
}
async function abrir(campos: Record<string, string>, fotos: File[] = []) {
  return pedidos.POST(req('/api/suporte/pedidos', { method: 'POST', body: form(campos, fotos) }));
}

beforeEach(async () => {
  await limparTabelas(sql);
  zerarSuporteFalso();
  zerarCacheSuporte();
  zerarLimiteDeConsultas();
  estado.ligado = true;
  estado.enviados = [];
  A = await criarEmpresaTeste(db, { nome: 'Empresa A', contaBitbrain: null });
  B = await criarEmpresaTeste(db, { nome: 'Empresa B' });
  gestor = await criarUsuarioTeste(db, 'GESTOR');
  opA = await criarUsuarioDaEmpresa(db, 'OPERADOR', A);
  await entrarComo(opA, '6');
});
afterAll(async () => {
  await sql.end();
});

describe('/api/suporte (extra, E39)', () => {
  it('abre com o bitbrain_id da sessão, mesmo com outro usuario_id no formulário', async () => {
    const r = await abrir({ tipo: 'melhoria', texto: 'Botão', de: '/suporte', usuario_id: '1' });
    expect(r.status).toBe(201);
    expect(estado.enviados.at(-1)?.campos.usuario_id).toBe('6');
    const lista = await (await pedidos.GET(req('/api/suporte/pedidos?usuario_id=1'))).json();
    expect(lista.pedidos).toHaveLength(1);
    expect(lista.naoLidas).toBe(0);
    expect(estado.enviados.at(-1)?.url).toContain('usuario_id=6');
  });

  it('a referência de outra empresa some; a tela vem do caminho de origem', async () => {
    const deB = await criarDevolucaoTeste(db, gestor, {}, B);
    await abrir({ tipo: 'problema', texto: 'x', referencia: deB.codigo, de: '/fluxo/retiradas-full/RF-000013' });
    expect(estado.enviados.at(-1)?.campos).toMatchObject({ tela: 'fluxo/retiradas-full' });
    expect(estado.enviados.at(-1)?.campos.referencia).toBeUndefined();
    const deA = await criarDevolucaoTeste(db, gestor, {}, A);
    await abrir({ tipo: 'problema', texto: 'y', referencia: deA.codigo, de: '/fluxo' });
    expect(estado.enviados.at(-1)?.campos.referencia).toBe(deA.codigo);
  });

  it('sem bitbrain_id: 403 com o aviso, sem chamar o Bitbrain', async () => {
    await entrarComo(opA, null);
    const r = await pedidos.GET(req('/api/suporte/pedidos'));
    expect(r.status).toBe(403);
    expect(await r.json()).toEqual({ erro: 'Entre pelo Bitbrain para falar com o suporte.' });
    expect(estado.enviados).toHaveLength(0);
  });

  it('sem sessão 401; outro site 403; chave desligada 404', async () => {
    estado.token = null;
    expect((await pedidos.GET(req('/api/suporte/pedidos'))).status).toBe(401);
    await entrarComo(opA, '6');
    expect((await pedidos.GET(req('/api/suporte/pedidos', { headers: { 'sec-fetch-site': 'cross-site' } }))).status).toBe(403);
    estado.ligado = false;
    const r = await pedidos.GET(req('/api/suporte/pedidos'));
    expect(r.status).toBe(404);
    expect(await r.json()).toEqual({ erro: 'Suporte desligado.' });
  });

  it('fotos que passam de 6 MB juntas: 413 sem chamar o Bitbrain', async () => {
    const r = await abrir({ tipo: 'duvida', texto: 'x', de: '/suporte' }, [foto(1.6 * MB), foto(1.6 * MB), foto(1.6 * MB), foto(1.6 * MB)]);
    expect(r.status).toBe(413);
    expect(await r.json()).toEqual({ erro: 'As fotos passam de 6 MB juntas. Mande menos fotos.' });
    expect(estado.enviados).toHaveLength(0);
  });

  it('tipo ou texto inválido: 400 sem chamar o Bitbrain', async () => {
    expect((await abrir({ tipo: 'outro', texto: 'x', de: '/' })).status).toBe(400);
    expect((await abrir({ tipo: 'duvida', texto: '   ', de: '/' })).status).toBe(400);
    expect((await abrir({ tipo: 'duvida', texto: 'x'.repeat(4001), de: '/' })).status).toBe(400);
    expect(estado.enviados).toHaveLength(0);
  });

  it('conversa e resposta; pedido de outra pessoa dá 404', async () => {
    const { pedidoId } = await (await abrir({ tipo: 'duvida', texto: 'oi', de: '/suporte' })).json();
    const r = await mensagens.POST(req(`/api/suporte/pedidos/${pedidoId}/mensagens`, { method: 'POST', body: form({ texto: 'mais' }) }), params({ id: String(pedidoId) }));
    expect(r.status).toBe(201);
    const c = await (await mensagens.GET(req(`/api/suporte/pedidos/${pedidoId}/mensagens`), params({ id: String(pedidoId) }))).json();
    expect(c.mensagens.map((m: { texto: string }) => m.texto)).toEqual(['oi', 'mais']);
    await entrarComo(await criarUsuarioDaEmpresa(db, 'OPERADOR', A), '7');
    const outra = await mensagens.GET(req(`/api/suporte/pedidos/${pedidoId}/mensagens`), params({ id: String(pedidoId) }));
    expect(outra.status).toBe(404);
    expect(await outra.json()).toEqual({ erro: 'Pedido não encontrado.' });
  });

  it('id fora de só dígitos dá 404', async () => {
    expect((await mensagens.GET(req('/api/suporte/pedidos/abc/mensagens'), params({ id: 'abc' }))).status).toBe(404);
    expect((await anexos.GET(req('/api/suporte/anexos/1e3'), params({ id: '1e3' }))).status).toBe(404);
    // O id do anexo no Bitbrain é texto hex de 32: número dá 404 sem chamar o Bitbrain.
    expect((await anexos.GET(req('/api/suporte/anexos/123'), params({ id: '123' }))).status).toBe(404);
  });

  it('o anexo vem com no-store e nosniff; foto inline', async () => {
    await abrir({ tipo: 'duvida', texto: 'x', de: '/suporte' }, [foto(2000)]);
    const [p] = (await (await pedidos.GET(req('/api/suporte/pedidos'))).json()).pedidos;
    const c = await (await mensagens.GET(req(`/api/suporte/pedidos/${p.id}/mensagens`), params({ id: String(p.id) }))).json();
    const anexo = c.mensagens[0].anexos[0];
    const r = await anexos.GET(req(`/api/suporte/anexos/${anexo.id}`), params({ id: String(anexo.id) }));
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('image/jpeg');
    expect(r.headers.get('content-disposition')).toMatch(/^inline/);
    expect(r.headers.get('cache-control')).toBe('private, no-store');
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
  });
});
