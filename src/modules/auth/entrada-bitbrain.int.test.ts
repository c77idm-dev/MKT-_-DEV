import { createHmac } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { eventosHistorico, passesBitbrainUsados, sessoes, usuarios } from '@/db/schema';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { entrarPeloBitbrain } from './entrada-bitbrain';
import { criarSessao, validarSessao } from './sessoes';
import { criarUsuario, type UsuarioSessao } from './usuarios';

const { db, sql } = criarDbTeste();
const SEGREDO = 'segredo-de-teste-NAO-USAR-em-producao-0123456789';
const AGORA = new Date('2026-12-09T12:00:00Z');
const IAT = Math.floor(AGORA.getTime() / 1000);

let contador = 0;
function passe(mudancas: Record<string, unknown> = {}): string {
  contador += 1;
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v), 'utf8').toString('base64url');
  const corpo = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({
    iss: 'bitbrain', aud: 'devolucoes', sub: '6', email: 'gestor@exemplo.com.br', nome: 'Gestor', iat: IAT, exp: IAT + 60, jti: `jti-${contador}`, ...mudancas,
  })}`;
  return `${corpo}.${createHmac('sha256', Buffer.from(SEGREDO, 'utf8')).update(corpo).digest('base64url')}`;
}
const entrar = (p: string, tokenSessaoAtual: string | null = null) => entrarPeloBitbrain(db, { passe: p, segredo: SEGREDO, tokenSessaoAtual, agora: AGORA });

let gestor: UsuarioSessao;
beforeEach(async () => {
  await limparTabelas(sql);
  gestor = await criarUsuario(db, { nome: 'Gestor', email: 'gestor@exemplo.com.br', senha: 'senha-segura-123', perfil: 'GESTOR' });
});
afterAll(async () => {
  await sql.end();
});

const eventos = () => db.select().from(eventosHistorico).where(eq(eventosHistorico.acao, 'usuario_entrou_bitbrain'));

describe('entrarPeloBitbrain (extra)', () => {
  it('primeira entrada pelo e-mail: liga o id do Bitbrain, abre a sessão e grava o evento', async () => {
    const r = await entrar(passe());
    expect(r.ok && r.usuario.id).toBe(gestor.id);
    const [u] = await db.select().from(usuarios).where(eq(usuarios.id, gestor.id));
    expect(u.bitbrainId).toBe('6');
    expect(u.ultimaEntradaBitbrainEm?.getTime()).toBe(AGORA.getTime());
    const [s] = await db.select().from(sessoes);
    expect(s.origem).toBe('bitbrain');
    expect(s.usuarioId).toBe(gestor.id);
    if (r.ok) expect((await validarSessao(db, r.token, AGORA))?.id).toBe(gestor.id);
    const ev = await eventos();
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ entidade: 'usuario', entidadeId: gestor.id, usuarioId: gestor.id, dados: { primeiraVez: true } });
  });

  it('segunda entrada pelo id, com o e-mail trocado no Bitbrain: mesmo usuário, primeiraVez falso', async () => {
    await entrar(passe());
    const r = await entrar(passe({ email: 'novo@exemplo.com.br' }));
    expect(r.ok && r.usuario.id).toBe(gestor.id);
    const ev = await eventos();
    expect(ev.map((e) => (e.dados as { primeiraVez: boolean }).primeiraVez)).toEqual([true, false]);
  });

  it('e-mail com maiúsculas e espaços entra', async () => {
    const r = await entrar(passe({ email: '  GESTOR@Exemplo.com.br ' }));
    expect(r.ok && r.usuario.id).toBe(gestor.id);
  });

  it('e-mail desconhecido: sem_acesso, sem sessão e sem evento, com o jti gravado', async () => {
    const r = await entrar(passe({ email: 'ninguem@exemplo.com.br', jti: 'jti-desconhecido' }));
    expect(r).toEqual({ ok: false, motivo: 'sem_acesso' });
    expect(await db.select().from(sessoes)).toHaveLength(0);
    expect(await eventos()).toHaveLength(0);
    expect((await db.select().from(passesBitbrainUsados)).map((l) => l.jti)).toEqual(['jti-desconhecido']);
  });

  it('usuário inativo, pelo e-mail e pelo id: sem_acesso', async () => {
    await db.update(usuarios).set({ ativo: false }).where(eq(usuarios.id, gestor.id));
    expect(await entrar(passe())).toEqual({ ok: false, motivo: 'sem_acesso' });
    await db.update(usuarios).set({ bitbrainId: '6' }).where(eq(usuarios.id, gestor.id));
    expect(await entrar(passe({ email: 'outro@exemplo.com.br' }))).toEqual({ ok: false, motivo: 'sem_acesso' });
    expect(await db.select().from(sessoes)).toHaveLength(0);
  });

  it('e-mail de usuário já ligado a outro sub: conflito, e o bitbrain_id não muda', async () => {
    await db.update(usuarios).set({ bitbrainId: '99' }).where(eq(usuarios.id, gestor.id));
    expect(await entrar(passe({ sub: '6' }))).toEqual({ ok: false, motivo: 'conflito' });
    const [u] = await db.select().from(usuarios).where(eq(usuarios.id, gestor.id));
    expect(u.bitbrainId).toBe('99');
    expect(await db.select().from(sessoes)).toHaveLength(0);
  });

  it('passe repetido: a segunda chamada devolve repetido e não cria sessão', async () => {
    const p = passe();
    expect((await entrar(p)).ok).toBe(true);
    expect(await entrar(p)).toEqual({ ok: false, motivo: 'repetido' });
    expect(await db.select().from(sessoes)).toHaveLength(1);
  });

  it('duas chamadas ao mesmo tempo com o mesmo passe: uma entra, uma é repetido, uma sessão', async () => {
    const p = passe();
    const rs = await Promise.all([entrar(p), entrar(p)]);
    expect(rs.filter((r) => r.ok)).toHaveLength(1);
    expect(rs.filter((r) => !r.ok && r.motivo === 'repetido')).toHaveLength(1);
    expect(await db.select().from(sessoes)).toHaveLength(1);
    expect(await eventos()).toHaveLength(1);
  });

  it('dois passes de subs diferentes com o mesmo e-mail ao mesmo tempo: uma entra, a outra é conflito, e o id do primeiro fica', async () => {
    const rs = await Promise.all([entrar(passe({ sub: '6' })), entrar(passe({ sub: '7' }))]);
    expect(rs.filter((r) => r.ok)).toHaveLength(1);
    expect(rs.filter((r) => !r.ok && r.motivo === 'conflito')).toHaveLength(1);
    const [u] = await db.select().from(usuarios).where(eq(usuarios.id, gestor.id));
    const vencedor = rs[0].ok ? '6' : '7';
    expect(u.bitbrainId).toBe(vencedor);
    expect(await db.select().from(sessoes)).toHaveLength(1);
    expect(await eventos()).toHaveLength(1);
  });

  it('dois passes diferentes do mesmo sub ao mesmo tempo: duas entradas, um só evento com primeiraVez verdadeiro', async () => {
    const rs = await Promise.all([entrar(passe()), entrar(passe())]);
    expect(rs.every((r) => r.ok)).toBe(true);
    const ev = await eventos();
    expect(ev.map((e) => (e.dados as { primeiraVez: boolean }).primeiraVez).sort()).toEqual([false, true]);
  });

  it('passe vencido: recusa sem tocar no banco', async () => {
    const r = await entrarPeloBitbrain(db, { passe: passe(), segredo: SEGREDO, tokenSessaoAtual: null, agora: new Date((IAT + 120) * 1000) });
    expect(r).toEqual({ ok: false, motivo: 'passe', detalhe: 'vencido' });
    expect(await db.select().from(passesBitbrainUsados)).toHaveLength(0);
  });

  it('segredo curto: recusa sem tocar no banco', async () => {
    const r = await entrarPeloBitbrain(db, { passe: passe(), segredo: '', tokenSessaoAtual: null, agora: AGORA });
    expect(r).toEqual({ ok: false, motivo: 'passe', detalhe: 'assinatura' });
    expect(await db.select().from(passesBitbrainUsados)).toHaveLength(0);
  });

  it('sessão de outra pessoa aberta no navegador: some, e a nova é de quem está no passe', async () => {
    const outra = await criarUsuario(db, { nome: 'Outra', email: 'outra@exemplo.com.br', senha: 'senha-segura-123', perfil: 'OPERADOR' });
    const antiga = await criarSessao(db, outra.id, AGORA);
    const r = await entrar(passe(), antiga.token);
    expect(r.ok).toBe(true);
    expect(await validarSessao(db, antiga.token, AGORA)).toBeNull();
    const restantes = await db.select().from(sessoes);
    expect(restantes).toHaveLength(1);
    expect(restantes[0].usuarioId).toBe(gestor.id);
  });
});
