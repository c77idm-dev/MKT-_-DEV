import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { conversasRetirada, evidencias, eventosHistorico, mensagensRetirada, retiradasFull } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarDevolucaoTeste, criarEmpresaTeste, criarUsuarioDaEmpresa, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { criarRetiradaTeste, criarRetiradaV2 } from '../../../tests/helpers/fabricas-retiradas';
import { ErroChat, LIMITE_MENSAGENS_POR_MINUTO, MENSAGEM_NAO_CONSEGUI_ENVIAR } from './dominio';
import { definirEsperaDoChatParaTestes, enviarMensagem } from './mensagens';
import {
  enviarMensagemRetirada,
  listarMensagensRetirada,
  marcarVistoRetirada,
  resolverConversaRetirada,
  retiradaDoChatPorCodigo,
} from './retirada';

/** (extra, E35, Frente C) O chat da retirada do Full: as regras R7 da E34 nas tabelas da retirada (plano §7, R6, §12.4). */

const { db, sql } = criarDbTeste();

let A: string;
let B: string;
let gestor: UsuarioSessao;
let fiscal: UsuarioSessao;
let opA: UsuarioSessao;
let opA2: UsuarioSessao;
let opB: UsuarioSessao;
let retA: { id: string; codigo: string };
let retB: { id: string; codigo: string };

const T0 = new Date('2026-12-04T12:00:00.000Z');
const seg = (s: number) => new Date(T0.getTime() + s * 1000);

beforeEach(async () => {
  await limparTabelas(sql);
  A = await criarEmpresaTeste(db, { nome: 'Empresa A' });
  B = await criarEmpresaTeste(db, { nome: 'Empresa B' });
  gestor = await criarUsuarioTeste(db, 'GESTOR');
  fiscal = await criarUsuarioTeste(db, 'FISCAL');
  opA = await criarUsuarioDaEmpresa(db, 'OPERADOR', A);
  opA2 = await criarUsuarioDaEmpresa(db, 'OPERADOR', A);
  opB = await criarUsuarioDaEmpresa(db, 'OPERADOR', B);
  retA = await criarRetiradaV2(db, gestor, { empresaId: A, situacao: 'AGUARDANDO_ANALISE' });
  retB = await criarRetiradaV2(db, gestor, { empresaId: B });
});
afterEach(() => definirEsperaDoChatParaTestes());
afterAll(async () => {
  await sql.end();
});

async function fotoDoChat(retiradaId: string, autor: UsuarioSessao): Promise<string> {
  const [e] = await db
    .insert(evidencias)
    .values({
      retiradaId,
      tipo: 'CHAT',
      tipoConteudo: 'image/jpeg',
      tamanhoOriginal: 1000,
      sha256Original: 'a'.repeat(64),
      idCliente: randomUUID(),
      enviadoPor: autor.id,
      origemChat: true,
    })
    .returning({ id: evidencias.id });
  return e.id;
}

async function conversa(retiradaId: string) {
  const [c] = await db.select().from(conversasRetirada).where(eq(conversasRetirada.retiradaId, retiradaId));
  return c;
}

async function eventos(retiradaId: string, acao: string) {
  return db
    .select()
    .from(eventosHistorico)
    .where(and(eq(eventosHistorico.entidadeId, retiradaId), eq(eventosHistorico.acao, acao)));
}

async function erroDe(p: Promise<unknown>): Promise<ErroChat> {
  const e = await p.then(
    () => null,
    (erro: unknown) => erro,
  );
  expect(e).toBeInstanceOf(ErroChat);
  return e as ErroChat;
}

describe('situação da conversa da retirada nas quatro transições', () => {
  it('Operador pergunta, Gestor responde, Gestor resolve, Operador reabre, Gestor resolve, Gestor reabre (eventos na retirada)', async () => {
    expect(await enviarMensagemRetirada(db, { retiradaId: retA.id, texto: 'Veio uma peça a mais', evidenciaId: null }, opA, seg(0))).toMatchObject({
      situacao: 'AGUARDANDO_GESTOR',
    });
    expect(await conversa(retA.id)).toMatchObject({ empresaId: A, situacao: 'AGUARDANDO_GESTOR', ultimaDoPerfil: 'OPERADOR' });

    expect((await enviarMensagemRetirada(db, { retiradaId: retA.id, texto: 'Separe a peça', evidenciaId: null }, gestor, seg(10))).situacao).toBe(
      'RESPONDIDA',
    );

    await resolverConversaRetirada(db, { retiradaId: retA.id, ultimaMensagemEm: seg(10) }, gestor, seg(20));
    expect(await conversa(retA.id)).toMatchObject({ situacao: 'RESOLVIDA', resolvidaPor: gestor.id, resolvidaEm: seg(20) });
    const resolvida = await eventos(retA.id, 'conversa_resolvida');
    expect(resolvida).toHaveLength(1);
    expect(resolvida[0]).toMatchObject({ entidade: 'retirada_full', usuarioId: gestor.id });

    expect((await enviarMensagemRetirada(db, { retiradaId: retA.id, texto: 'Mais uma', evidenciaId: null }, opA, seg(30))).situacao).toBe(
      'AGUARDANDO_GESTOR',
    );
    expect(await conversa(retA.id)).toMatchObject({ resolvidaEm: null, resolvidaPor: null });
    const reaberta = await eventos(retA.id, 'conversa_reaberta');
    expect(reaberta).toHaveLength(1);
    expect(reaberta[0]).toMatchObject({ entidade: 'retirada_full', usuarioId: opA.id });

    await resolverConversaRetirada(db, { retiradaId: retA.id, ultimaMensagemEm: seg(30) }, gestor, seg(40));
    expect((await enviarMensagemRetirada(db, { retiradaId: retA.id, texto: 'Lembrete', evidenciaId: null }, gestor, seg(50))).situacao).toBe('RESPONDIDA');
    expect(await eventos(retA.id, 'conversa_reaberta')).toHaveLength(2);

    const mensagens = await db.select().from(mensagensRetirada).where(eq(mensagensRetirada.retiradaId, retA.id));
    expect(mensagens).toHaveLength(4);
    expect(new Set(mensagens.map((m) => m.empresaId))).toEqual(new Set([A]));
  });

  it('resolver de novo não faz nada; com mensagem nova não vista é recusado; só o Gestor resolve; sem conversa, nada a resolver', async () => {
    expect((await erroDe(resolverConversaRetirada(db, { retiradaId: retA.id, ultimaMensagemEm: null }, gestor))).message).toBe(
      'Ainda não há conversa nesta retirada.',
    );
    await enviarMensagemRetirada(db, { retiradaId: retA.id, texto: 'oi', evidenciaId: null }, opA, seg(0));
    await enviarMensagemRetirada(db, { retiradaId: retA.id, texto: 'outra', evidenciaId: null }, opA, seg(5));
    expect((await erroDe(resolverConversaRetirada(db, { retiradaId: retA.id, ultimaMensagemEm: seg(0) }, gestor, seg(6)))).message).toMatch(/mensagem nova/);
    expect((await erroDe(resolverConversaRetirada(db, { retiradaId: retA.id, ultimaMensagemEm: null }, opA))).status).toBe(403);
    await resolverConversaRetirada(db, { retiradaId: retA.id, ultimaMensagemEm: seg(5) }, gestor, seg(7));
    await resolverConversaRetirada(db, { retiradaId: retA.id, ultimaMensagemEm: seg(5) }, gestor, seg(8));
    expect(await eventos(retA.id, 'conversa_resolvida')).toHaveLength(1);
  });

  it('a conversa não toca nas tabelas do chat da devolução', async () => {
    await enviarMensagemRetirada(db, { retiradaId: retA.id, texto: 'oi', evidenciaId: null }, opA, seg(0));
    const [{ total }] = await sql<{ total: string }[]>`select (select count(*) from conversas) + (select count(*) from mensagens_devolucao) as total`;
    expect(Number(total)).toBe(0);
  });
});

describe('empresas e acesso', () => {
  it('Operador de fora da empresa recebe "não encontrada", igual a id inexistente e a retirada apagada', async () => {
    await enviarMensagemRetirada(db, { retiradaId: retA.id, texto: 'oi', evidenciaId: null }, opA, seg(0));
    const fora = await erroDe(enviarMensagemRetirada(db, { retiradaId: retA.id, texto: 'oi', evidenciaId: null }, opB, seg(1)));
    const inexistente = await erroDe(enviarMensagemRetirada(db, { retiradaId: randomUUID(), texto: 'oi', evidenciaId: null }, opA, seg(1)));
    await db.update(retiradasFull).set({ apagadaEm: seg(2), apagadaPor: gestor.id }).where(eq(retiradasFull.id, retB.id));
    const apagada = await erroDe(enviarMensagemRetirada(db, { retiradaId: retB.id, texto: 'oi', evidenciaId: null }, gestor, seg(3)));
    for (const e of [fora, inexistente, apagada]) {
      expect(e.message).toBe('Retirada não encontrada.');
      expect(e.status).toBe(404);
    }
    for (const chamar of [
      () => listarMensagensRetirada(db, opB, retA.id),
      () => listarMensagensRetirada(db, opA, 'nao-e-uuid'),
      () => listarMensagensRetirada(db, gestor, retB.id),
      () => marcarVistoRetirada(db, opB, retA.id),
      () => resolverConversaRetirada(db, { retiradaId: retB.id, ultimaMensagemEm: null }, gestor),
      () => retiradaDoChatPorCodigo(db, opB, retA.codigo),
      () => retiradaDoChatPorCodigo(db, opA, 'RF-999999'),
    ]) {
      const e = await erroDe(chamar());
      expect(e.message).toBe('Retirada não encontrada.');
      expect(e.status).toBe(404);
    }
    expect(await retiradaDoChatPorCodigo(db, opA, retA.codigo)).toEqual({ retiradaId: retA.id, empresaId: A });
  });

  it('o Fiscal lê sem escrever; Operador e Gestor leem a mesma conversa (o "visto" por lado)', async () => {
    await enviarMensagemRetirada(db, { retiradaId: retA.id, texto: 'pergunta', evidenciaId: null }, opA, seg(0));
    expect((await erroDe(enviarMensagemRetirada(db, { retiradaId: retA.id, texto: 'x', evidenciaId: null }, fiscal, seg(1)))).status).toBe(403);
    expect((await erroDe(marcarVistoRetirada(db, fiscal, retA.id))).status).toBe(403);
    const doFiscal = await listarMensagensRetirada(db, fiscal, retA.id);
    expect(doFiscal.mensagens).toHaveLength(1);
    expect(doFiscal.mensagens[0]).toMatchObject({ texto: 'pergunta', doMeuLado: false, vistaPeloOutroLado: false });

    // Outro Operador da mesma empresa vê a pergunta como "do seu lado".
    const doColega = await listarMensagensRetirada(db, opA2, retA.id);
    expect(doColega.mensagens[0]).toMatchObject({ minha: false, doMeuLado: true });

    await marcarVistoRetirada(db, gestor, retA.id);
    const doOperador = await listarMensagensRetirada(db, opA, retA.id);
    expect(doOperador.mensagens[0]).toMatchObject({ minha: true, vistaPeloOutroLado: true });
    expect((await conversa(retA.id)).gestorVistoPor).toBe(gestor.id);
  });

  it('mudar a empresa da retirada leva a conversa e as mensagens junto (on update cascade)', async () => {
    await enviarMensagemRetirada(db, { retiradaId: retA.id, texto: 'oi', evidenciaId: null }, opA, seg(0));
    await db.update(retiradasFull).set({ empresaId: B }).where(eq(retiradasFull.id, retA.id));
    expect((await conversa(retA.id)).empresaId).toBe(B);
    const mensagens = await db.select().from(mensagensRetirada).where(eq(mensagensRetirada.retiradaId, retA.id));
    expect(mensagens.map((m) => m.empresaId)).toEqual([B]);
    // E o Operador da A deixa de ver.
    expect((await erroDe(listarMensagensRetirada(db, opA, retA.id))).status).toBe(404);
    expect((await listarMensagensRetirada(db, opB, retA.id)).mensagens).toHaveLength(1);
  });

  it('vale nos dois fluxos e em qualquer situação da retirada (v1 Aberta e Conferida)', async () => {
    const v1 = await criarRetiradaTeste(db, gestor, { itens: [{ descricao: 'Caneca', quantidade: 1 }], empresaId: A });
    const conferida = await criarRetiradaV2(db, gestor, { empresaId: A, situacao: 'CONFERIDA' });
    for (const r of [v1, conferida]) {
      expect((await enviarMensagemRetirada(db, { retiradaId: r.id, texto: 'oi', evidenciaId: null }, opA, seg(0))).situacao).toBe('AGUARDANDO_GESTOR');
    }
  });
});

describe('texto, foto e limites', () => {
  it('<script> e marcas de direção viram texto puro; vazio e longo demais recusados', async () => {
    await enviarMensagemRetirada(db, { retiradaId: retA.id, texto: '<script>alert(1)</script>‮ oi ', evidenciaId: null }, opA, seg(0));
    const t = await listarMensagensRetirada(db, gestor, retA.id);
    expect(t.mensagens[0].texto).toBe('<script>alert(1)</script> oi');
    expect((await erroDe(enviarMensagemRetirada(db, { retiradaId: retA.id, texto: '  ​ ', evidenciaId: null }, opA, seg(1)))).status).toBe(400);
    expect((await erroDe(enviarMensagemRetirada(db, { retiradaId: retA.id, texto: 'x'.repeat(2001), evidenciaId: null }, opA, seg(1)))).status).toBe(400);
  });

  it('foto CHAT da própria pessoa vai; de outro autor, de outro tipo, de outra retirada ou já usada é recusada', async () => {
    const minha = await fotoDoChat(retA.id, opA);
    const r = await enviarMensagemRetirada(db, { retiradaId: retA.id, texto: null, evidenciaId: minha }, opA, seg(0));
    const [m] = await db.select().from(mensagensRetirada).where(eq(mensagensRetirada.id, r.mensagemId));
    expect(m).toMatchObject({ evidenciaId: minha, tinhaFoto: true, texto: null });

    const doColega = await fotoDoChat(retA.id, opA2);
    // A etiqueta da retirada (da fábrica), passada para o nome do Operador: é dele, mas não é foto de conversa.
    const [{ id: etiqueta }] = await db
      .update(evidencias)
      .set({ enviadoPor: opA.id })
      .where(and(eq(evidencias.retiradaId, retA.id), eq(evidencias.tipo, 'FOTO_1_ETIQUETA')))
      .returning({ id: evidencias.id });
    const deOutraRetirada = await fotoDoChat(retB.id, gestor);
    const dev = await criarDevolucaoTeste(db, gestor, {}, A);
    const [daDevolucao] = await db
      .insert(evidencias)
      .values({ devolucaoId: dev.id, tipo: 'CHAT', tipoConteudo: 'image/jpeg', tamanhoOriginal: 1, sha256Original: 'c'.repeat(64), idCliente: randomUUID(), enviadoPor: opA.id, origemChat: true })
      .returning({ id: evidencias.id });
    for (const [foto, quem] of [
      [doColega, opA],
      [etiqueta, opA],
      [minha, opA],
      [daDevolucao.id, opA],
      [deOutraRetirada, gestor],
      ['nao-e-uuid', opA],
    ] as const) {
      const e = await erroDe(enviarMensagemRetirada(db, { retiradaId: retA.id, texto: 'com foto', evidenciaId: foto }, quem, seg(1)));
      expect(e.status).toBe(409);
    }
  });

  it(`limite de ${LIMITE_MENSAGENS_POR_MINUTO} por minuto por pessoa SOMANDO devolução e retirada (nos dois sentidos)`, async () => {
    const dev = await criarDevolucaoTeste(db, gestor, {}, A);
    for (let i = 0; i < 10; i += 1) await enviarMensagem(db, { devolucaoId: dev.id, texto: `d${i}`, evidenciaId: null }, opA, seg(i));
    for (let i = 0; i < 10; i += 1) await enviarMensagemRetirada(db, { retiradaId: retA.id, texto: `r${i}`, evidenciaId: null }, opA, seg(10 + i));
    const naRetirada = await erroDe(enviarMensagemRetirada(db, { retiradaId: retA.id, texto: 'mais', evidenciaId: null }, opA, seg(30)));
    expect(naRetirada.status).toBe(429);
    const naDevolucao = await erroDe(enviarMensagem(db, { devolucaoId: dev.id, texto: 'mais', evidenciaId: null }, opA, seg(30)));
    expect(naDevolucao.status).toBe(429);
    // Outra pessoa não é afetada; passado o minuto, volta a poder.
    await enviarMensagemRetirada(db, { retiradaId: retA.id, texto: 'colega', evidenciaId: null }, opA2, seg(30));
    await enviarMensagemRetirada(db, { retiradaId: retA.id, texto: 'depois', evidenciaId: null }, opA, seg(61));
  });

  it('o envio não espera a retirada travada além do prazo: "Não consegui enviar agora" (e nada é gravado)', async () => {
    definirEsperaDoChatParaTestes(200);
    await enviarMensagemRetirada(db, { retiradaId: retA.id, texto: 'primeira', evidenciaId: null }, opA, seg(0));
    const outra = criarDbTeste();
    try {
      await outra.sql.begin(async (tx) => {
        await tx`select id from retiradas_full where id = ${retA.id} for update`;
        const e = await erroDe(enviarMensagemRetirada(db, { retiradaId: retA.id, texto: 'segunda', evidenciaId: null }, opA, seg(1)));
        expect(e.message).toBe(MENSAGEM_NAO_CONSEGUI_ENVIAR);
        expect(e.status).toBe(503);
      });
    } finally {
      await outra.sql.end();
    }
    expect(await db.select().from(mensagensRetirada).where(eq(mensagensRetirada.retiradaId, retA.id))).toHaveLength(1);
  });

  it('polling: sem `depois` as 100 mais recentes (temMaisAntigas); com `depois` só as novas', async () => {
    await sql`
      insert into conversas_retirada (retirada_id, empresa_id, situacao, ultima_mensagem_em, ultima_do_perfil)
      values (${retA.id}, ${A}, 'AGUARDANDO_GESTOR', ${seg(101).toISOString()}, 'OPERADOR')`;
    for (let i = 0; i < 102; i += 1) {
      await sql`
        insert into mensagens_retirada (retirada_id, empresa_id, autor_id, autor_perfil, texto, criada_em)
        values (${retA.id}, ${A}, ${opA.id}, 'OPERADOR', ${`m${i}`}, ${seg(i).toISOString()})`;
    }
    const tudo = await listarMensagensRetirada(db, gestor, retA.id);
    expect(tudo.temMaisAntigas).toBe(true);
    expect(tudo.mensagens).toHaveLength(100);
    expect(tudo.mensagens[0].texto).toBe('m2');
    expect(tudo.mensagens[99].texto).toBe('m101');
    const novas = await listarMensagensRetirada(db, gestor, retA.id, seg(99));
    expect(novas.mensagens.map((m) => m.texto)).toEqual(['m100', 'm101']);
    expect(novas.temMaisAntigas).toBe(false);
  });
});
