import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { evidencias, retiradasFull } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { LIMITE_CHAT_FOTOS_POR_DEVOLUCAO } from '@/modules/midia/dominio';
import { autorizarEnvio, ErroEnvio, registrarRecebida, type MetadadosEnvio } from '@/modules/midia/recepcao';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarEmpresaTeste, criarUsuarioDaEmpresa, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { criarRetiradaTeste, criarRetiradaV2 } from '../../../tests/helpers/fabricas-retiradas';
import { limparFotosOrfasDoChat } from './fotos';
import { enviarMensagemRetirada } from './retirada';

/** (extra, E35, Frente C) A foto do chat da retirada do Full (plano §7 "Foto"): `autorizarEnvioChat` com `retiradaId`. */

const { db, sql } = criarDbTeste();

let A: string;
let B: string;
let gestor: UsuarioSessao;
let fiscal: UsuarioSessao;
let opA: UsuarioSessao;
let opB: UsuarioSessao;
let retA: { id: string; codigo: string };

function meta(retiradaId: string, extra: Partial<MetadadosEnvio> = {}): MetadadosEnvio {
  return { idCliente: randomUUID(), devolucaoId: null, retiradaId, itemId: null, tipo: 'CHAT', tipoConteudo: 'image/jpeg', nome: 'foto.jpg', ...extra };
}

async function recusa(p: Promise<unknown>): Promise<ErroEnvio> {
  const e = await p.then(
    () => null,
    (erro: unknown) => erro,
  );
  expect(e).toBeInstanceOf(ErroEnvio);
  return e as ErroEnvio;
}

async function fotoRegistrada(retiradaId: string, autor: UsuarioSessao, agora?: Date) {
  return registrarRecebida(db, {
    meta: meta(retiradaId),
    caminhoTemporario: `/tmp/nao-existe-${randomUUID()}`,
    tamanho: 1000,
    sha256: 'b'.repeat(64),
    usuario: autor,
    agora,
  });
}

beforeEach(async () => {
  await limparTabelas(sql);
  A = await criarEmpresaTeste(db, { nome: 'Empresa A' });
  B = await criarEmpresaTeste(db, { nome: 'Empresa B' });
  gestor = await criarUsuarioTeste(db, 'GESTOR');
  fiscal = await criarUsuarioTeste(db, 'FISCAL');
  opA = await criarUsuarioDaEmpresa(db, 'OPERADOR', A);
  opB = await criarUsuarioDaEmpresa(db, 'OPERADOR', B);
  retA = await criarRetiradaV2(db, gestor, { empresaId: A, situacao: 'AGUARDANDO_ANALISE' });
});
afterAll(async () => {
  await sql.end();
});

describe('foto do chat da retirada', () => {
  it('Operador e Gestor mandam; a foto nasce CHAT da retirada, origem_chat, sem item, e não sobe a versão dos dados', async () => {
    const antes = (await db.select({ v: retiradasFull.dadosVersao }).from(retiradasFull).where(eq(retiradasFull.id, retA.id)))[0].v;
    const f1 = await fotoRegistrada(retA.id, opA);
    const f2 = await fotoRegistrada(retA.id, gestor);
    const linhas = await db.select().from(evidencias).where(eq(evidencias.retiradaId, retA.id));
    const doChat = linhas.filter((l) => l.tipo === 'CHAT');
    expect(doChat.map((l) => l.id).sort()).toEqual([f1.evidenciaId, f2.evidenciaId].sort());
    for (const l of doChat) expect(l).toMatchObject({ origemChat: true, itemRetiradaId: null, devolucaoId: null });
    const depois = (await db.select({ v: retiradasFull.dadosVersao }).from(retiradasFull).where(eq(retiradasFull.id, retA.id)))[0].v;
    expect(depois).toBe(antes);
  });

  it('vale também na retirada do fluxo antigo (v1)', async () => {
    const v1 = await criarRetiradaTeste(db, gestor, { itens: [{ descricao: 'Caneca', quantidade: 1 }], empresaId: A });
    await autorizarEnvio(db, meta(v1.id), 1000, opA);
  });

  it('Fiscal 403; outra empresa, inexistente e apagada: o MESMO 404', async () => {
    expect((await recusa(autorizarEnvio(db, meta(retA.id), 1000, fiscal))).status).toBe(403);
    const fora = await recusa(autorizarEnvio(db, meta(retA.id), 1000, opB));
    const inexistente = await recusa(autorizarEnvio(db, meta(randomUUID()), 1000, opA));
    const retB = await criarRetiradaV2(db, gestor, { empresaId: B });
    await db.update(retiradasFull).set({ apagadaEm: new Date(), apagadaPor: gestor.id }).where(eq(retiradasFull.id, retB.id));
    const apagada = await recusa(autorizarEnvio(db, meta(retB.id), 1000, gestor));
    for (const e of [fora, inexistente, apagada]) expect(e).toMatchObject({ status: 404, message: 'Retirada não encontrada.' });
  });

  it('nunca de um item; nunca com os dois donos; só JPEG, PNG e WebP com tamanho conhecido', async () => {
    const [itemId] = (await criarRetiradaV2(db, gestor, { empresaId: A })).itens;
    expect((await recusa(autorizarEnvio(db, meta(retA.id, { itemId }), 1000, opA))).status).toBe(400);
    expect((await recusa(autorizarEnvio(db, meta(retA.id, { devolucaoId: randomUUID() }), 1000, opA))).status).toBe(400);
    expect((await recusa(autorizarEnvio(db, meta(retA.id, { tipoConteudo: 'image/svg+xml' }), 1000, opA))).status).toBe(415);
    expect((await recusa(autorizarEnvio(db, meta(retA.id), undefined, opA))).status).toBe(400);
  });

  it(`até ${LIMITE_CHAT_FOTOS_POR_DEVOLUCAO} fotos de chat por retirada: a seguinte é recusada`, async () => {
    await sql`
      insert into evidencias (retirada_id, tipo, tipo_conteudo, tamanho_original, sha256_original, id_cliente, enviado_por, origem_chat)
      select ${retA.id}, 'CHAT', 'image/jpeg', 10, ${'a'.repeat(64)}, gen_random_uuid(), ${opA.id}, true
        from generate_series(1, ${LIMITE_CHAT_FOTOS_POR_DEVOLUCAO})`;
    const e = await recusa(autorizarEnvio(db, meta(retA.id), 1000, opA));
    expect(e.status).toBe(409);
    expect(e.message).toBe(`A conversa desta retirada já tem ${LIMITE_CHAT_FOTOS_POR_DEVOLUCAO} fotos, o máximo. Descreva por texto.`);
  });

  it('a limpeza das fotos órfãs cobre as retiradas: apaga a órfã velha, mantém a usada em mensagem e a recente', async () => {
    const velha = new Date(Date.now() - 48 * 60 * 60 * 1000);
    const usada = await fotoRegistrada(retA.id, opA, velha);
    const orfa = await fotoRegistrada(retA.id, opA, velha);
    const recente = await fotoRegistrada(retA.id, opA);
    await enviarMensagemRetirada(db, { retiradaId: retA.id, texto: null, evidenciaId: usada.evidenciaId }, opA);
    expect(await limparFotosOrfasDoChat(db, new Date())).toBe(1);
    const restantes = (await db.select({ id: evidencias.id }).from(evidencias).where(eq(evidencias.tipo, 'CHAT'))).map((l) => l.id).sort();
    expect(restantes).toEqual([usada.evidenciaId, recente.evidenciaId].sort());
    expect(restantes).not.toContain(orfa.evidenciaId);
  });
});
