import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchBitbrainFalso } from '@/conectores/marketplace/bitbrain/falso';
import { eventosHistorico, passesBitbrainUsados, sessoes, usuarios } from '@/db/schema';
import { TOKEN_BITBRAIN_FALSO, URL_BITBRAIN_FALSO } from '@/lib/env';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { conferirContasNoBitbrain } from './conferencia-bitbrain';
import { criarSessao } from './sessoes';
import { criarUsuario } from './usuarios';

const { db, sql } = criarDbTeste();
const AGORA = new Date('2026-12-09T12:00:00Z');
const HORA = 60 * 60 * 1000;
const DIA = 24 * HORA;
const base = { url: URL_BITBRAIN_FALSO, token: TOKEN_BITBRAIN_FALSO, agora: AGORA };

async function novoUsuario(nome: string, bitbrainId: string) {
  const u = await criarUsuario(db, { nome, email: `${nome.toLowerCase()}@exemplo.com.br`, senha: 'senha-segura-123', perfil: 'GESTOR' });
  await db.update(usuarios).set({ bitbrainId }).where(eq(usuarios.id, u.id));
  return u;
}
const sessoesDe = async (usuarioId: string) =>
  (await db.select({ origem: sessoes.origem }).from(sessoes).where(eq(sessoes.usuarioId, usuarioId))).map((s) => s.origem).sort();
const eventosSaiu = () => db.select().from(eventosHistorico).where(eq(eventosHistorico.acao, 'usuario_saiu_bitbrain'));

let a: { id: string };
let b: { id: string };
let c: { id: string };
let d: { id: string };
beforeEach(async () => {
  await limparTabelas(sql);
  a = await novoUsuario('Ana', '6');
  b = await novoUsuario('Beto', '999');
  c = await novoUsuario('Caio', '500');
  d = await novoUsuario('Duda', '7');
  await criarSessao(db, a.id, AGORA, 'bitbrain');
  await criarSessao(db, a.id, AGORA, 'senha');
  await criarSessao(db, b.id, AGORA, 'bitbrain');
  await criarSessao(db, b.id, AGORA, 'bitbrain');
  await criarSessao(db, b.id, AGORA, 'senha');
  await criarSessao(db, c.id, AGORA, 'bitbrain');
  await criarSessao(db, d.id, new Date(AGORA.getTime() - 2 * DIA), 'bitbrain'); // venceu há mais de um dia
});
afterAll(async () => {
  await sql.end();
});

describe('conferirContasNoBitbrain (extra)', () => {
  it('encerra só as sessões bitbrain de quem foi desligado; ativo, sem resposta e vencida ficam como estão', async () => {
    const fetchFn = vi.fn(fetchBitbrainFalso);
    const r = await conferirContasNoBitbrain(db, { ...base, fetchFn });
    expect(r).toEqual({ conferidos: 2, encerrados: 1, semResposta: 1 });
    expect(await sessoesDe(a.id)).toEqual(['bitbrain', 'senha']);
    expect(await sessoesDe(b.id)).toEqual(['senha']);
    expect(await sessoesDe(c.id)).toEqual(['bitbrain']);
    expect(await sessoesDe(d.id)).toEqual(['bitbrain']);
    const ids = fetchFn.mock.calls.map(([url]) => new URL(String(url)).searchParams.get('id')).sort();
    expect(ids).toEqual(['500', '6', '999']); // uma consulta por usuário; Duda (sessão vencida) não foi consultada
    const ev = await eventosSaiu();
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ entidade: 'usuario', entidadeId: b.id, usuarioId: null, dados: { motivo: 'inativo_no_bitbrain' } });
  });

  it('rede fora para todos: nada é apagado e a conferência não lança', async () => {
    const fetchFn = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    const r = await conferirContasNoBitbrain(db, { ...base, fetchFn: fetchFn as unknown as typeof fetch });
    expect(r).toEqual({ conferidos: 0, encerrados: 0, semResposta: 3 });
    expect(await sessoesDe(b.id)).toEqual(['bitbrain', 'bitbrain', 'senha']);
    expect(await eventosSaiu()).toHaveLength(0);
  });

  it('o log de uma consulta sem resposta diz o motivo, sem token, sem id do usuário e sem e-mail', async () => {
    const aviso = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      await conferirContasNoBitbrain(db, { ...base, fetchFn: fetchBitbrainFalso }); // Caio (500): ErroBitbrain fora_do_ar
      await conferirContasNoBitbrain(db, { ...base, fetchFn: (async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch });
      const linhas = aviso.mock.calls.map(([l]) => String(l));
      expect(linhas.some((l) => JSON.parse(l).motivo === 'fora_do_ar')).toBe(true);
      expect(linhas.some((l) => JSON.parse(l).motivo === 'TypeError')).toBe(true);
      for (const l of linhas) {
        expect(l).not.toContain(TOKEN_BITBRAIN_FALSO);
        expect(l).not.toContain('@');
        expect(l).not.toMatch(/"(id|bitbrainId|usuarioId)"/);
        for (const id of ['6', '999', '500']) expect(l).not.toContain(`"${id}"`);
      }
    } finally {
      aviso.mockRestore();
    }
  });

  it('limpa os passes usados vencidos há mais de 1 dia e guarda os recentes', async () => {
    await db.insert(passesBitbrainUsados).values([
      { jti: 'velho', expiraEm: new Date(AGORA.getTime() - 2 * DIA) },
      { jti: 'recente', expiraEm: new Date(AGORA.getTime() - HORA) },
    ]);
    await conferirContasNoBitbrain(db, { ...base, fetchFn: fetchBitbrainFalso });
    expect((await db.select().from(passesBitbrainUsados)).map((p) => p.jti)).toEqual(['recente']);
  });
});
