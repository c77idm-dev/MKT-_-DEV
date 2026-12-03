import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { conversas, devolucoes, evidencias, eventosHistorico, mensagensDevolucao } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarDevolucaoTeste, criarEmpresaTeste, criarUsuarioDaEmpresa, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { ErroChat, LIMITE_MENSAGENS_POR_CONSULTA, MENSAGEM_NAO_CONSEGUI_ENVIAR } from './dominio';
import { definirEsperaDoChatParaTestes, enviarMensagem, listarMensagens, marcarVisto, resolverConversa } from './mensagens';

const { db, sql } = criarDbTeste();

let A: string;
let B: string;
let gestor: UsuarioSessao;
let fiscal: UsuarioSessao;
let opA: UsuarioSessao;
let opA2: UsuarioSessao;
let opB: UsuarioSessao;
let devA: { id: string; codigo: string };
let devB: { id: string; codigo: string };

const T0 = new Date('2026-12-03T12:00:00.000Z');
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
  devA = await criarDevolucaoTeste(db, gestor, {}, A);
  devB = await criarDevolucaoTeste(db, gestor, {}, B);
});
afterEach(() => definirEsperaDoChatParaTestes());
afterAll(async () => {
  await sql.end();
});

async function fotoDoChat(devolucaoId: string, autor: UsuarioSessao, tipo: 'CHAT' | 'EXTRA' = 'CHAT'): Promise<string> {
  const [e] = await db
    .insert(evidencias)
    .values({
      devolucaoId,
      tipo,
      tipoConteudo: 'image/jpeg',
      tamanhoOriginal: 1000,
      sha256Original: 'a'.repeat(64),
      idCliente: randomUUID(),
      enviadoPor: autor.id,
      origemChat: tipo === 'CHAT',
    })
    .returning({ id: evidencias.id });
  return e.id;
}

async function conversa(devolucaoId: string) {
  const [c] = await db.select().from(conversas).where(eq(conversas.devolucaoId, devolucaoId));
  return c;
}

async function eventos(devolucaoId: string, acao: string) {
  return db
    .select()
    .from(eventosHistorico)
    .where(and(eq(eventosHistorico.entidadeId, devolucaoId), eq(eventosHistorico.acao, acao)));
}

async function erroDe(p: Promise<unknown>): Promise<ErroChat> {
  const e = await p.then(
    () => null,
    (erro: unknown) => erro,
  );
  expect(e).toBeInstanceOf(ErroChat);
  return e as ErroChat;
}

describe('situação da conversa nas quatro transições', () => {
  it('Operador pergunta, Gestor responde, Gestor resolve, Operador reabre, Gestor resolve, Gestor reabre', async () => {
    expect(await enviarMensagem(db, { devolucaoId: devA.id, texto: 'A etiqueta veio rasgada', evidenciaId: null }, opA, seg(0))).toMatchObject({
      situacao: 'AGUARDANDO_GESTOR',
    });
    expect(await conversa(devA.id)).toMatchObject({ empresaId: A, situacao: 'AGUARDANDO_GESTOR', ultimaDoPerfil: 'OPERADOR' });

    expect((await enviarMensagem(db, { devolucaoId: devA.id, texto: 'Tire 2 fotos', evidenciaId: null }, gestor, seg(10))).situacao).toBe('RESPONDIDA');

    await resolverConversa(db, { devolucaoId: devA.id, ultimaMensagemEm: seg(10) }, gestor, seg(20));
    expect(await conversa(devA.id)).toMatchObject({ situacao: 'RESOLVIDA', resolvidaPor: gestor.id, resolvidaEm: seg(20) });
    expect(await eventos(devA.id, 'conversa_resolvida')).toHaveLength(1);

    expect((await enviarMensagem(db, { devolucaoId: devA.id, texto: 'Mais uma dúvida', evidenciaId: null }, opA, seg(30))).situacao).toBe(
      'AGUARDANDO_GESTOR',
    );
    expect(await conversa(devA.id)).toMatchObject({ resolvidaEm: null, resolvidaPor: null });
    expect(await eventos(devA.id, 'conversa_reaberta')).toHaveLength(1);

    await resolverConversa(db, { devolucaoId: devA.id, ultimaMensagemEm: seg(30) }, gestor, seg(40));
    expect((await enviarMensagem(db, { devolucaoId: devA.id, texto: 'Lembrete', evidenciaId: null }, gestor, seg(50))).situacao).toBe('RESPONDIDA');
    expect(await eventos(devA.id, 'conversa_reaberta')).toHaveLength(2);

    const mensagens = await db.select().from(mensagensDevolucao).where(eq(mensagensDevolucao.devolucaoId, devA.id));
    expect(mensagens).toHaveLength(4);
    expect(new Set(mensagens.map((m) => m.empresaId))).toEqual(new Set([A]));
  });

  it('resolver de novo não faz nada; resolver com mensagem nova não vista é recusado', async () => {
    await enviarMensagem(db, { devolucaoId: devA.id, texto: 'oi', evidenciaId: null }, opA, seg(0));
    await enviarMensagem(db, { devolucaoId: devA.id, texto: 'outra', evidenciaId: null }, opA, seg(5));
    const e = await erroDe(resolverConversa(db, { devolucaoId: devA.id, ultimaMensagemEm: seg(0) }, gestor, seg(6)));
    expect(e.message).toMatch(/mensagem nova/);
    expect((await conversa(devA.id)).situacao).toBe('AGUARDANDO_GESTOR');
    await resolverConversa(db, { devolucaoId: devA.id, ultimaMensagemEm: seg(5) }, gestor, seg(7));
    await resolverConversa(db, { devolucaoId: devA.id, ultimaMensagemEm: seg(5) }, gestor, seg(8));
    expect(await eventos(devA.id, 'conversa_resolvida')).toHaveLength(1);
  });

  it('só o Gestor resolve; sem conversa não há o que resolver', async () => {
    expect((await erroDe(resolverConversa(db, { devolucaoId: devA.id, ultimaMensagemEm: null }, gestor))).message).toMatch(/Ainda não há conversa/);
    await enviarMensagem(db, { devolucaoId: devA.id, texto: 'oi', evidenciaId: null }, opA, seg(0));
    expect((await erroDe(resolverConversa(db, { devolucaoId: devA.id, ultimaMensagemEm: null }, opA))).status).toBe(403);
  });
});

describe('empresas e acesso', () => {
  it('Operador de fora da empresa recebe "não encontrada", igual a id inexistente e a devolução apagada', async () => {
    await enviarMensagem(db, { devolucaoId: devA.id, texto: 'oi', evidenciaId: null }, opA, seg(0));
    const fora = await erroDe(enviarMensagem(db, { devolucaoId: devA.id, texto: 'oi', evidenciaId: null }, opB, seg(1)));
    const inexistente = await erroDe(enviarMensagem(db, { devolucaoId: randomUUID(), texto: 'oi', evidenciaId: null }, opA, seg(1)));
    await db.update(devolucoes).set({ apagadaEm: seg(2), apagadaPor: gestor.id }).where(eq(devolucoes.id, devB.id));
    const apagada = await erroDe(enviarMensagem(db, { devolucaoId: devB.id, texto: 'oi', evidenciaId: null }, gestor, seg(3)));
    for (const e of [fora, inexistente, apagada]) {
      expect(e.message).toBe('Devolução não encontrada.');
      expect(e.status).toBe(404);
    }
    expect((await erroDe(listarMensagens(db, opB, devA.id))).message).toBe('Devolução não encontrada.');
    expect((await erroDe(listarMensagens(db, opA, 'nao-e-uuid'))).status).toBe(404);
    expect((await erroDe(marcarVisto(db, opB, devA.id))).status).toBe(404);
  });

  it('a empresa A nunca vê a conversa da B (a empresa da mensagem é a da devolução)', async () => {
    await enviarMensagem(db, { devolucaoId: devA.id, texto: 'de A', evidenciaId: null }, opA, seg(0));
    await enviarMensagem(db, { devolucaoId: devB.id, texto: 'de B', evidenciaId: null }, opB, seg(0));
    expect((await listarMensagens(db, opA, devA.id)).mensagens.map((m) => m.texto)).toEqual(['de A']);
    expect((await listarMensagens(db, opB, devB.id)).mensagens.map((m) => m.texto)).toEqual(['de B']);
    expect((await conversa(devB.id)).empresaId).toBe(B);
  });

  it('o Fiscal lê, mas não escreve nem marca visto', async () => {
    await enviarMensagem(db, { devolucaoId: devA.id, texto: 'oi', evidenciaId: null }, opA, seg(0));
    expect((await listarMensagens(db, fiscal, devA.id)).mensagens).toHaveLength(1);
    expect((await erroDe(enviarMensagem(db, { devolucaoId: devA.id, texto: 'x', evidenciaId: null }, fiscal))).status).toBe(403);
    expect((await erroDe(marcarVisto(db, fiscal, devA.id))).status).toBe(403);
  });

  it('a conversa vale em qualquer status, inclusive concluída', async () => {
    await db.update(devolucoes).set({ status: 'CONCLUIDA' }).where(eq(devolucoes.id, devA.id));
    expect((await enviarMensagem(db, { devolucaoId: devA.id, texto: 'oi', evidenciaId: null }, opA, seg(0))).situacao).toBe('AGUARDANDO_GESTOR');
  });
});

describe('texto', () => {
  it('vazio, só espaços ou acima de 2000 caracteres é recusado no servidor', async () => {
    for (const texto of ['', '    ', '\n‮\n']) {
      expect((await erroDe(enviarMensagem(db, { devolucaoId: devA.id, texto, evidenciaId: null }, opA))).message).toMatch(/Escreva/);
    }
    expect((await erroDe(enviarMensagem(db, { devolucaoId: devA.id, texto: 'x'.repeat(2001), evidenciaId: null }, opA))).message).toMatch(/2000/);
    expect(await db.select().from(mensagensDevolucao)).toHaveLength(0);
  });

  it('texto com <script> é guardado e devolvido como texto (a tela escapa)', async () => {
    await enviarMensagem(db, { devolucaoId: devA.id, texto: '  <script>alert(1)</script>‮ ', evidenciaId: null }, opA, seg(0));
    const [m] = (await listarMensagens(db, gestor, devA.id)).mensagens;
    expect(m.texto).toBe('<script>alert(1)</script>');
  });
});

describe('foto', () => {
  it('aceita a foto CHAT do próprio autor e da mesma devolução, uma vez só', async () => {
    const foto = await fotoDoChat(devA.id, opA);
    await enviarMensagem(db, { devolucaoId: devA.id, texto: null, evidenciaId: foto }, opA, seg(0));
    const [m] = (await listarMensagens(db, gestor, devA.id)).mensagens;
    expect(m).toMatchObject({ texto: null, foto: { evidenciaId: foto, situacao: 'RECEBIDA', url: null } });
    const repetida = await erroDe(enviarMensagem(db, { devolucaoId: devA.id, texto: 'de novo', evidenciaId: foto }, opA, seg(1)));
    expect(repetida.message).toMatch(/foto não pode/);
  });

  it('recusa foto de outro autor, de outra devolução, de outro tipo e que falhou', async () => {
    const doGestor = await fotoDoChat(devA.id, gestor);
    const deOutra = await fotoDoChat(devB.id, opA);
    const extra = await fotoDoChat(devA.id, opA, 'EXTRA');
    const falhou = await fotoDoChat(devA.id, opA);
    await db.update(evidencias).set({ situacaoProcessamento: 'FALHOU' }).where(eq(evidencias.id, falhou));
    for (const evidenciaId of [doGestor, deOutra, extra, falhou, randomUUID()]) {
      const e = await erroDe(enviarMensagem(db, { devolucaoId: devA.id, texto: 'olha', evidenciaId }, opA, seg(0)));
      expect(e.status).toBe(409);
    }
    expect(await db.select().from(mensagensDevolucao)).toHaveLength(0);
  });

  it('a foto do chat não substitui a anterior: várias fotos CHAT na mesma devolução', async () => {
    const f1 = await fotoDoChat(devA.id, opA);
    const f2 = await fotoDoChat(devA.id, opA);
    await enviarMensagem(db, { devolucaoId: devA.id, texto: null, evidenciaId: f1 }, opA, seg(0));
    await enviarMensagem(db, { devolucaoId: devA.id, texto: null, evidenciaId: f2 }, opA, seg(1));
    expect((await listarMensagens(db, opA, devA.id)).mensagens.map((m) => m.foto?.evidenciaId)).toEqual([f1, f2]);
  });

  it('foto que saiu pelo prazo de guarda: a mensagem continua, sem a foto', async () => {
    const foto = await fotoDoChat(devA.id, opA);
    await enviarMensagem(db, { devolucaoId: devA.id, texto: null, evidenciaId: foto }, opA, seg(0));
    await db.delete(evidencias).where(eq(evidencias.id, foto));
    const [m] = (await listarMensagens(db, opA, devA.id)).mensagens;
    expect(m).toMatchObject({ foto: null, fotoRemovida: true });
  });
});

describe('limite de 20 mensagens por minuto', () => {
  it('a 21.ª mensagem no minuto é recusada (429); um minuto depois volta a valer', async () => {
    for (let i = 0; i < 20; i += 1) {
      await enviarMensagem(db, { devolucaoId: i % 2 ? devA.id : devA.id, texto: `m${i}`, evidenciaId: null }, opA, seg(i));
    }
    const e = await erroDe(enviarMensagem(db, { devolucaoId: devA.id, texto: 'a 21ª', evidenciaId: null }, opA, seg(30)));
    expect(e.status).toBe(429);
    expect(e.message).toMatch(/Muitas mensagens/);
    // O limite é por pessoa: outro Operador da mesma empresa envia.
    await enviarMensagem(db, { devolucaoId: devA.id, texto: 'eu posso', evidenciaId: null }, opA2, seg(30));
    // Depois de um minuto da primeira, cabe mais uma.
    await enviarMensagem(db, { devolucaoId: devA.id, texto: 'agora sim', evidenciaId: null }, opA, seg(61));
  });

  it('20 envios ao mesmo tempo da mesma pessoa mais 1: só um é recusado (a contagem é sob trava)', async () => {
    const r = await Promise.allSettled(
      Array.from({ length: 21 }, (_, i) => enviarMensagem(db, { devolucaoId: devA.id, texto: `p${i}`, evidenciaId: null }, opA, seg(1))),
    );
    expect(r.filter((x) => x.status === 'rejected')).toHaveLength(1);
    expect(await db.select().from(mensagensDevolucao)).toHaveLength(20);
  });
});

describe('a devolução presa pelo job do ML (FOR UPDATE)', () => {
  it('o envio estoura o prazo e diz "Não consegui enviar agora"; nada é gravado; depois funciona', async () => {
    definirEsperaDoChatParaTestes(300);
    let soltar!: () => void;
    const segurar = new Promise<void>((resolve) => (soltar = resolve));
    let travou!: () => void;
    const jaTravou = new Promise<void>((resolve) => (travou = resolve));
    const externa = sql.begin(async (tx) => {
      await tx`select id from devolucoes where id = ${devA.id} for update`;
      travou();
      await segurar;
    });
    await jaTravou;
    try {
      const inicio = Date.now();
      const e = await erroDe(enviarMensagem(db, { devolucaoId: devA.id, texto: 'texto digitado', evidenciaId: null }, opA, seg(0)));
      expect(e.message).toBe(MENSAGEM_NAO_CONSEGUI_ENVIAR);
      expect(e.status).toBe(503);
      expect(Date.now() - inicio).toBeLessThan(3000);
      // A leitura (sem trava) continua funcionando enquanto a linha está presa.
      expect((await listarMensagens(db, gestor, devA.id)).mensagens).toHaveLength(0);
    } finally {
      soltar();
      await externa;
    }
    expect(await db.select().from(conversas)).toHaveLength(0);
    expect(await db.select().from(mensagensDevolucao)).toHaveLength(0);
    await enviarMensagem(db, { devolucaoId: devA.id, texto: 'texto digitado', evidenciaId: null }, opA, seg(1));
  });

  it('o prazo padrão é de 5 s', async () => {
    const { ESPERA_ENVIO_MS } = await import('./dominio');
    expect(ESPERA_ENVIO_MS).toBe(5000);
  });
});

describe('visto e listagem', () => {
  it('o visto é por lado: o Gestor abre e o Operador vê "visto pelo Gestor"', async () => {
    await enviarMensagem(db, { devolucaoId: devA.id, texto: 'pergunta', evidenciaId: null }, opA, seg(0));
    let tela = await listarMensagens(db, opA, devA.id);
    expect(tela.mensagens[0]).toMatchObject({ minha: true, doMeuLado: true, vistaPeloOutroLado: false });
    expect(tela.vistoPeloOutroLadoAte).toBeNull();

    await marcarVisto(db, gestor, devA.id);
    tela = await listarMensagens(db, opA, devA.id);
    expect(tela.mensagens[0].vistaPeloOutroLado).toBe(true);
    expect(tela.vistoPeloOutroLadoAte).toEqual(seg(0));
    expect((await conversa(devA.id)).gestorVistoPor).toBe(gestor.id);

    // Outro Operador da empresa vê a mensagem do colega como do seu lado, mas não como sua.
    expect((await listarMensagens(db, opA2, devA.id)).mensagens[0]).toMatchObject({ minha: false, doMeuLado: true });
    // Para o Gestor, a resposta dele fica "não vista" até o Operador abrir.
    await enviarMensagem(db, { devolucaoId: devA.id, texto: 'resposta', evidenciaId: null }, gestor, seg(5));
    expect((await listarMensagens(db, gestor, devA.id)).mensagens[1]).toMatchObject({ doMeuLado: true, vistaPeloOutroLado: false });
    await marcarVisto(db, opA2, devA.id);
    expect((await listarMensagens(db, gestor, devA.id)).mensagens[1].vistaPeloOutroLado).toBe(true);
  });

  it('marcar visto sem conversa não faz nada; o visto nunca anda para trás', async () => {
    await marcarVisto(db, gestor, devA.id);
    expect(await db.select().from(conversas)).toHaveLength(0);
    await enviarMensagem(db, { devolucaoId: devA.id, texto: 'a', evidenciaId: null }, opA, seg(10));
    await marcarVisto(db, gestor, devA.id);
    await db.update(conversas).set({ gestorVistoAte: seg(100) });
    await marcarVisto(db, gestor, devA.id);
    expect((await conversa(devA.id)).gestorVistoAte).toEqual(seg(100));
  });

  it('com "depois" vêm só as novas; sem ele, as 100 mais recentes', async () => {
    const quantas = LIMITE_MENSAGENS_POR_CONSULTA + 5;
    await db.insert(conversas).values({ devolucaoId: devA.id, empresaId: A, situacao: 'AGUARDANDO_GESTOR', ultimaMensagemEm: seg(quantas), ultimaDoPerfil: 'OPERADOR' });
    await db.insert(mensagensDevolucao).values(
      Array.from({ length: quantas }, (_, i) => ({ devolucaoId: devA.id, empresaId: A, autorId: opA.id, autorPerfil: 'OPERADOR', texto: `m${i}`, criadaEm: seg(i) })),
    );
    const todas = await listarMensagens(db, opA, devA.id);
    expect(todas.mensagens).toHaveLength(LIMITE_MENSAGENS_POR_CONSULTA);
    expect(todas.temMaisAntigas).toBe(true);
    expect(todas.mensagens.at(-1)?.texto).toBe(`m${quantas - 1}`);
    expect(todas.mensagens[0].texto).toBe('m5');
    const novas = await listarMensagens(db, opA, devA.id, seg(quantas - 3));
    expect(novas.mensagens.map((m) => m.texto)).toEqual([`m${quantas - 2}`, `m${quantas - 1}`]);
    expect((await listarMensagens(db, opA, devA.id, seg(0))).mensagens).toHaveLength(LIMITE_MENSAGENS_POR_CONSULTA);
  });

  it('sem conversa: lista vazia e sem situação', async () => {
    expect(await listarMensagens(db, opA, devA.id)).toMatchObject({ mensagens: [], situacao: null });
  });
});
