import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { devolucoes, evidencias } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { LIMITE_CHAT_FOTOS_POR_DEVOLUCAO } from '@/modules/midia/dominio';
import { autorizarEnvio, ErroEnvio, registrarRecebida, type MetadadosEnvio } from '@/modules/midia/recepcao';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarDevolucaoTeste, criarEmpresaTeste, criarUsuarioDaEmpresa, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { COTA_BYTES_CHAT_POR_DIA } from './dominio';
import { limparFotosOrfasDoChat } from './fotos';
import { enviarMensagem } from './mensagens';

const { db, sql } = criarDbTeste();

let A: string;
let B: string;
let gestor: UsuarioSessao;
let fiscal: UsuarioSessao;
let opA: UsuarioSessao;
let opB: UsuarioSessao;
let devA: { id: string; codigo: string };

function meta(devolucaoId: string, extra: Partial<MetadadosEnvio> = {}): MetadadosEnvio {
  return { idCliente: randomUUID(), devolucaoId, itemId: null, tipo: 'CHAT', tipoConteudo: 'image/jpeg', nome: 'foto.jpg', ...extra };
}

async function recusa(p: Promise<unknown>): Promise<ErroEnvio> {
  const e = await p.then(
    () => null,
    (erro: unknown) => erro,
  );
  expect(e).toBeInstanceOf(ErroEnvio);
  return e as ErroEnvio;
}

async function fotoRegistrada(devolucaoId: string, autor: UsuarioSessao, tamanho = 1000, agora?: Date) {
  return registrarRecebida(db, { meta: meta(devolucaoId), caminhoTemporario: `/tmp/nao-existe-${randomUUID()}`, tamanho, sha256: 'b'.repeat(64), usuario: autor, agora });
}

beforeEach(async () => {
  await limparTabelas(sql);
  A = await criarEmpresaTeste(db, { nome: 'Empresa A' });
  B = await criarEmpresaTeste(db, { nome: 'Empresa B' });
  gestor = await criarUsuarioTeste(db, 'GESTOR');
  fiscal = await criarUsuarioTeste(db, 'FISCAL');
  opA = await criarUsuarioDaEmpresa(db, 'OPERADOR', A);
  opB = await criarUsuarioDaEmpresa(db, 'OPERADOR', B);
  devA = await criarDevolucaoTeste(db, gestor, {}, A);
});
afterAll(async () => {
  await sql.end();
});

describe('autorizarEnvioChat (pelo despachante do upload)', () => {
  it('Operador da empresa e Gestor podem; o Fiscal não', async () => {
    await autorizarEnvio(db, meta(devA.id), 1000, opA);
    await autorizarEnvio(db, meta(devA.id), 1000, gestor);
    expect((await recusa(autorizarEnvio(db, meta(devA.id), 1000, fiscal))).status).toBe(403);
  });

  it('404 idêntico: fora da empresa, inexistente e apagada', async () => {
    const fora = await recusa(autorizarEnvio(db, meta(devA.id), 1000, opB));
    const inexistente = await recusa(autorizarEnvio(db, meta(randomUUID()), 1000, opA));
    const devApagada = await criarDevolucaoTeste(db, gestor, {}, A);
    await db.update(devolucoes).set({ apagadaEm: new Date(), apagadaPor: gestor.id }).where(eq(devolucoes.id, devApagada.id));
    const apagada = await recusa(autorizarEnvio(db, meta(devApagada.id), 1000, opA));
    for (const e of [fora, inexistente, apagada]) {
      expect(e.status).toBe(404);
      expect(e.message).toBe('Devolução não encontrada.');
    }
  });

  it('só JPEG, PNG e WebP (SVG não), com tamanho conhecido e até 15 MB; nunca de unidade ou retirada', async () => {
    for (const tipoConteudo of ['image/png', 'image/webp']) await autorizarEnvio(db, meta(devA.id, { tipoConteudo }), 1000, opA);
    for (const tipoConteudo of ['image/svg+xml', 'text/html', 'video/mp4', 'image/gif']) {
      expect((await recusa(autorizarEnvio(db, meta(devA.id, { tipoConteudo }), 1000, opA))).status).toBe(415);
    }
    expect((await recusa(autorizarEnvio(db, meta(devA.id), undefined, opA))).status).toBe(400);
    expect((await recusa(autorizarEnvio(db, meta(devA.id), 0, opA))).status).toBe(413);
    expect((await recusa(autorizarEnvio(db, meta(devA.id), 15 * 1024 * 1024 + 1, opA))).status).toBe(413);
    expect((await recusa(autorizarEnvio(db, meta(devA.id, { itemId: randomUUID() }), 1000, opA))).status).toBe(400);
    // (E35) A foto do chat também pode ser da retirada do Full: com os dois donos é 400; retirada inexistente, o 404 de sempre.
    expect((await recusa(autorizarEnvio(db, meta(devA.id, { retiradaId: randomUUID() }), 1000, opA))).status).toBe(400);
    expect((await recusa(autorizarEnvio(db, meta(devA.id, { devolucaoId: null, retiradaId: randomUUID() }), 1000, opA))).status).toBe(404);
  });

  it('a foto do chat não substitui a anterior e não sobe a versão dos dados do pacote', async () => {
    const antes = (await db.select({ v: devolucoes.dadosVersao }).from(devolucoes).where(eq(devolucoes.id, devA.id)))[0].v;
    const f1 = await fotoRegistrada(devA.id, opA);
    const f2 = await fotoRegistrada(devA.id, opA);
    expect(f1.evidenciaId).not.toBe(f2.evidenciaId);
    const fotos = await db.select().from(evidencias).where(eq(evidencias.devolucaoId, devA.id));
    expect(fotos).toHaveLength(2);
    expect(fotos.every((f) => f.tipo === 'CHAT' && f.origemChat)).toBe(true);
    expect((await db.select({ v: devolucoes.dadosVersao }).from(devolucoes).where(eq(devolucoes.id, devA.id)))[0].v).toBe(antes);
  });

  it(`no máximo ${LIMITE_CHAT_FOTOS_POR_DEVOLUCAO} fotos de chat por devolução`, async () => {
    await db.insert(evidencias).values(
      Array.from({ length: LIMITE_CHAT_FOTOS_POR_DEVOLUCAO }, () => ({
        devolucaoId: devA.id,
        tipo: 'CHAT' as const,
        tipoConteudo: 'image/jpeg',
        tamanhoOriginal: 10,
        sha256Original: 'c'.repeat(64),
        idCliente: randomUUID(),
        enviadoPor: gestor.id,
        origemChat: true,
      })),
    );
    const e = await recusa(fotoRegistrada(devA.id, opA));
    expect(e.status).toBe(409);
    expect(e.message).toMatch(/30 fotos/);
  });

  it('cota de bytes por pessoa em 24 horas', async () => {
    await db.insert(evidencias).values({
      devolucaoId: devA.id,
      tipo: 'CHAT',
      tipoConteudo: 'image/jpeg',
      tamanhoOriginal: COTA_BYTES_CHAT_POR_DIA - 500,
      sha256Original: 'c'.repeat(64),
      idCliente: randomUUID(),
      enviadoPor: opA.id,
      origemChat: true,
    });
    await autorizarEnvio(db, meta(devA.id), 500, opA);
    expect((await recusa(autorizarEnvio(db, meta(devA.id), 501, opA))).status).toBe(429);
    // A cota é da pessoa: o Gestor ainda envia.
    await autorizarEnvio(db, meta(devA.id), 501, gestor);
  });
});

describe('limpeza das fotos órfãs do chat', () => {
  it('apaga a foto CHAT sem mensagem depois de 24 horas; a da mensagem e a recente ficam', async () => {
    const agora = new Date();
    const velha = new Date(agora.getTime() - 25 * 60 * 60 * 1000);
    const orfaVelha = await fotoRegistrada(devA.id, opA, 1000, velha);
    const usadaVelha = await fotoRegistrada(devA.id, opA, 1000, velha);
    const orfaNova = await fotoRegistrada(devA.id, opA, 1000, agora);
    await enviarMensagem(db, { devolucaoId: devA.id, texto: null, evidenciaId: usadaVelha.evidenciaId }, opA);
    expect(await limparFotosOrfasDoChat(db, agora)).toBe(1);
    const restantes = (await db.select({ id: evidencias.id }).from(evidencias)).map((e) => e.id).sort();
    expect(restantes).toEqual([usadaVelha.evidenciaId, orfaNova.evidenciaId].sort());
    expect(restantes).not.toContain(orfaVelha.evidenciaId);
  });
});
