import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configuracoes, evidencias, itensRetiradaFull, retiradasFull } from '@/db/schema';
import { pedirCorrecaoRetirada } from '@/modules/analise/retiradas';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { definirFilaParaTestes, FilaMemoria } from '@/modules/fila/fila';
import { listarEventos, registrarEvento } from '@/modules/historico/eventos';
import { FOTOS_DO_PACOTE_V2 } from '@/modules/midia/dominio';
import { autorizarEnvio, registrarRecebida, type MetadadosEnvio } from '@/modules/midia/recepcao';
import { listarVoltaAoArmazem } from '@/modules/volta-armazem/consulta';
import { escopoPadraoTeste } from '../../../tests/apoio-e34e/escopo';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarEmpresaTeste, criarUsuarioDaEmpresa, criarUsuarioTeste, empresaPadraoTeste } from '../../../tests/helpers/fabricas';
import { criarRetiradaTeste, criarRetiradaV2, fotoRetiradaTeste } from '../../../tests/helpers/fabricas-retiradas';
import { listarProblemasDeRetiradas } from './consultas';
import { enviarRetiradaParaAnalise, ErroPendenciasRetirada } from './enviar-analise';
import { ErroRetirada } from './erros';
import {
  guardarRetirada,
  MENSAGEM_AGUARDE_GESTOR_RETIRADA,
  MENSAGEM_DECISAO_MUDOU_RETIRADA,
  MENSAGEM_EDITADA_RETIRADA,
  MENSAGEM_FALTA_FOTO_GUARDADO_RETIRADA,
} from './guardar';
import {
  biparProduto,
  concluirRetirada,
  criarRetirada,
  decidirDestinoItem,
  dividirItem,
  juntarItem,
  marcarSemDefeito,
  MENSAGEM_FLUXO_ANTIGO,
  MENSAGEM_FLUXO_NOVO,
  separarItem,
} from './retiradas';

/**
 * (extra, E35, Frente A) O processo do Operador na retirada do fluxo 2: enviar ao Gestor, "Guardei" com foto, as fotos por item
 * (autorizador e edição depois do envio), separar/juntar, "Sem defeito", a retirada só com etiquetas amarelas (D19) e a chave.
 */

// A chave FLUXO_DAS_RETIRADAS é lida uma vez do ambiente; aqui ela muda por teste (o resto do vocabulário fica igual).
const chave = vi.hoisted(() => ({ fluxo: 1 as 1 | 2 }));
vi.mock('@/modules/retiradas/dominio', async (original) => {
  const m = await original<typeof import('@/modules/retiradas/dominio')>();
  return {
    ...m,
    get FLUXO_DAS_RETIRADAS() {
      return chave.fluxo;
    },
  };
});

const { db, sql } = criarDbTeste();
let empresa: string;
let operador: UsuarioSessao;
let gestor: UsuarioSessao;
let pasta: string;

beforeEach(async () => {
  await limparTabelas(sql);
  definirFilaParaTestes(new FilaMemoria());
  chave.fluxo = 1;
  empresa = await empresaPadraoTeste(db);
  operador = await criarUsuarioDaEmpresa(db, 'OPERADOR', empresa);
  gestor = await criarUsuarioTeste(db, 'GESTOR');
  pasta = await mkdtemp(join(tmpdir(), 'rf2-'));
});
afterEach(async () => {
  await rm(pasta, { recursive: true, force: true });
});
afterAll(async () => {
  await sql.end();
});

const erroDe = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: Error) => e,
  );
const mensagem = async (p: Promise<unknown>) => (await erroDe(p))?.message ?? null;

async function retirada(id: string) {
  const [r] = await db.select().from(retiradasFull).where(eq(retiradasFull.id, id));
  return r;
}
async function itensDe(id: string) {
  return db.select().from(itensRetiradaFull).where(eq(itensRetiradaFull.retiradaId, id));
}
async function fotosDoItem(itemId: string) {
  return db.select({ id: evidencias.id, tipo: evidencias.tipo }).from(evidencias).where(eq(evidencias.itemRetiradaId, itemId));
}
async function acoes(id: string) {
  return (await listarEventos(db, 'retirada_full', id)).map((e) => e.acao);
}

function meta(retiradaId: string, extra: Partial<MetadadosEnvio> = {}): MetadadosEnvio {
  return {
    idCliente: randomUUID(),
    devolucaoId: null,
    retiradaId,
    itemId: null,
    tipo: 'FOTO_1_ETIQUETA',
    tipoConteudo: 'image/jpeg',
    nome: 'foto.jpg',
    ...extra,
  };
}
const recusa = (p: Promise<unknown>) =>
  p.then(
    () => ({ status: 0, message: '' }),
    (e: { status: number; message: string }) => e,
  );

async function enviarFoto(retiradaId: string, extra: Partial<MetadadosEnvio>, usuario = operador) {
  const caminho = join(pasta, randomUUID());
  await writeFile(caminho, 'x');
  return registrarRecebida(db, { meta: meta(retiradaId, extra), caminhoTemporario: caminho, tamanho: 1000, sha256: 'c'.repeat(64), usuario });
}

describe('enviarRetiradaParaAnalise', () => {
  it('feliz: ABERTA → AGUARDANDO_ANALISE, dados_versao 1, quem e quando enviou, o evento e o pedido de correção zerado', async () => {
    const r = await criarRetiradaV2(db, operador, {
      fotos: 'todas',
      video: true,
      itens: [
        { descricao: 'A', quantidade: 1, semDefeito: true },
        { descricao: 'B', quantidade: 2 },
      ],
    });
    await db.update(retiradasFull).set({ correcaoPedidaMotivo: 'Foto ruim', correcaoPedidaEm: new Date() }).where(eq(retiradasFull.id, r.id));
    const agora = new Date('2026-12-04T12:00:00Z');
    expect(await enviarRetiradaParaAnalise(db, r.id, operador, agora)).toEqual({ dadosVersao: 1 });
    expect(await retirada(r.id)).toMatchObject({
      situacao: 'AGUARDANDO_ANALISE',
      dadosVersao: 1,
      enviadaAnaliseEm: agora,
      enviadaAnalisePor: operador.id,
      correcaoPedidaMotivo: null,
      correcaoPedidaEm: null,
    });
    const [evento] = (await listarEventos(db, 'retirada_full', r.id)).filter((e) => e.acao === 'retirada_full_enviada_para_analise');
    expect(evento).toMatchObject({
      de: 'ABERTA',
      para: 'AGUARDANDO_ANALISE',
      dados: { itens: 2, unidades: 3, fotos: 1 + 11 + 12, videos: 2, semDefeito: [r.itens[0]], dadosVersao: 1 },
    });
  });

  it('reenvio zera o motivo da correção: o Gestor pede correção, o Operador refaz a foto recusada e envia de novo', async () => {
    const r = await criarRetiradaV2(db, operador, { situacao: 'AGUARDANDO_ANALISE', empresaId: empresa, video: true });
    await pedirCorrecaoRetirada(
      db,
      { retiradaId: r.id, motivo: 'A frente do item 1 está desfocada.', fotosRecusadas: [{ itemId: r.itens[0], tipo: 'PROD_FRENTE' }] },
      gestor,
    );
    expect(await retirada(r.id)).toMatchObject({ situacao: 'ABERTA', correcaoPedidaMotivo: 'A frente do item 1 está desfocada.' });
    expect((await retirada(r.id)).correcaoPedidaEm).not.toBeNull();
    await fotoRetiradaTeste(db, { retiradaId: r.id, itemId: r.itens[0], tipo: 'PROD_FRENTE', usuarioId: operador.id });
    await enviarRetiradaParaAnalise(db, r.id, operador);
    expect(await retirada(r.id)).toMatchObject({ situacao: 'AGUARDANDO_ANALISE', correcaoPedidaMotivo: null, correcaoPedidaEm: null });
  });

  it('sem a foto da etiqueta, item com 11 fotos e foto que falhou: recusa com a lista do que falta', async () => {
    const r = await criarRetiradaV2(db, operador, { fotos: 'todas', video: true });
    await db.delete(evidencias).where(and(eq(evidencias.retiradaId, r.id), eq(evidencias.tipo, 'FOTO_1_ETIQUETA')));
    await db.delete(evidencias).where(and(eq(evidencias.itemRetiradaId, r.itens[0]), eq(evidencias.tipo, 'CODIGO_BARRAS')));
    await db
      .update(evidencias)
      .set({ situacaoProcessamento: 'FALHOU' })
      .where(and(eq(evidencias.itemRetiradaId, r.itens[1]), eq(evidencias.tipo, 'PROD_DEFEITO')));
    const e = await erroDe(enviarRetiradaParaAnalise(db, r.id, operador));
    expect(e).toBeInstanceOf(ErroPendenciasRetirada);
    expect((e as ErroPendenciasRetirada).pendencias).toEqual([
      'Etiqueta da retirada',
      'Item 1 (Item 1 da retirada): falta 1 foto',
      'Item 2 (Item 2 da retirada): falta 1 foto (a do Defeito pode ser dispensada com "Sem defeito")',
    ]);
    expect((await retirada(r.id)).situacao).toBe('ABERTA');
  });

  it('foto ainda processando: "Aguarde"', async () => {
    const r = await criarRetiradaV2(db, operador, { fotos: 'todas', video: true });
    await db
      .update(evidencias)
      .set({ situacaoProcessamento: 'PROCESSANDO' })
      .where(and(eq(evidencias.itemRetiradaId, r.itens[0]), eq(evidencias.tipo, 'PROD_FRENTE')));
    expect(await mensagem(enviarRetiradaParaAnalise(db, r.id, operador))).toBe('Aguarde: 1 foto ainda está sendo processada. Tente de novo em instantes.');
  });

  it('"Sem defeito" dispensa o Defeito só daquele item', async () => {
    const r = await criarRetiradaV2(db, operador, { fotos: 'todas', video: true, itens: [{ descricao: 'A', quantidade: 1, semDefeito: true }] });
    expect((await fotosDoItem(r.itens[0])).filter((f) => f.tipo !== 'VIDEO_PROVA')).toHaveLength(11);
    await enviarRetiradaParaAnalise(db, r.id, operador);
    expect((await retirada(r.id)).situacao).toBe('AGUARDANDO_ANALISE');
  });

  it('sem item: pede o produto; só com chegadas da etiqueta amarela, manda concluir (D19)', async () => {
    const r = await criarRetiradaV2(db, operador, { itens: [] });
    await fotoRetiradaTeste(db, { retiradaId: r.id, tipo: 'FOTO_1_ETIQUETA' });
    expect(((await erroDe(enviarRetiradaParaAnalise(db, r.id, operador))) as ErroPendenciasRetirada).pendencias).toEqual(['Bipe pelo menos 1 produto']);
    await registrarEvento(db, { entidade: 'devolucao', entidadeId: randomUUID(), acao: 'recebida', usuarioId: operador.id, dados: { retiradaFull: r.codigo } });
    expect(await mensagem(enviarRetiradaParaAnalise(db, r.id, operador))).toBe('Esta retirada não tem produto bipado: conclua com "Concluir retirada".');
    // D19: conclui direto, sem Gestor.
    await concluirRetirada(db, r.id, operador);
    expect(await retirada(r.id)).toMatchObject({ situacao: 'CONFERIDA' });
    expect(await acoes(r.id)).toContain('retirada_full_concluida');
  });

  it('idempotente: repetir já enviada devolve a mesma versão, sem outro evento', async () => {
    const r = await criarRetiradaV2(db, operador, { fotos: 'todas', video: true });
    await enviarRetiradaParaAnalise(db, r.id, operador);
    expect(await enviarRetiradaParaAnalise(db, r.id, operador)).toEqual({ dadosVersao: 1 });
    expect((await acoes(r.id)).filter((a) => a === 'retirada_full_enviada_para_analise')).toHaveLength(1);
  });

  it('v1 recusada; outra empresa e inexistente = "Retirada não encontrada."; Fiscal recusado', async () => {
    const v1 = await criarRetiradaTeste(db, operador, { itens: [{ descricao: 'Item', quantidade: 1 }] });
    expect(await mensagem(enviarRetiradaParaAnalise(db, v1.id, operador))).toBe(MENSAGEM_FLUXO_ANTIGO);
    const outra = await criarUsuarioDaEmpresa(db, 'OPERADOR', await criarEmpresaTeste(db, { nome: 'Outra' }));
    const r = await criarRetiradaV2(db, operador, { fotos: 'todas' });
    expect(await mensagem(enviarRetiradaParaAnalise(db, r.id, outra))).toBe('Retirada não encontrada.');
    expect(await mensagem(enviarRetiradaParaAnalise(db, randomUUID(), outra))).toBe('Retirada não encontrada.');
    expect(await erroDe(enviarRetiradaParaAnalise(db, r.id, await criarUsuarioTeste(db, 'FISCAL')))).toBeInstanceOf(ErroRetirada);
    expect((await retirada(r.id)).situacao).toBe('ABERTA');
  });

  it('corrida enviar × bipar: um dos dois vence e o estado fica coerente', async () => {
    const r = await criarRetiradaV2(db, operador, { fotos: 'todas', video: true });
    const [envio, bipe] = await Promise.allSettled([
      enviarRetiradaParaAnalise(db, r.id, operador),
      biparProduto(db, r.id, '7890000000999', 'Produto novo', operador),
    ]);
    const depois = await retirada(r.id);
    const itens = await itensDe(r.id);
    if (depois.situacao === 'AGUARDANDO_ANALISE') {
      // O envio ganhou: o bipe veio depois e foi recusado (itens congelados).
      expect(envio.status).toBe('fulfilled');
      expect(bipe.status).toBe('rejected');
      expect(itens).toHaveLength(2);
    } else {
      // O bipe ganhou: o item novo não tem fotos e o envio foi recusado.
      expect(bipe.status).toBe('fulfilled');
      expect(envio.status).toBe('rejected');
      expect(itens).toHaveLength(3);
    }
  });

  it('(extra, 11/12) "Sempre" (o padrão): sem o Vídeo de Prova de um item, recusa e diz de qual item; com ele, envia', async () => {
    const r = await criarRetiradaV2(db, operador, { fotos: 'todas', video: true });
    await db.delete(evidencias).where(and(eq(evidencias.itemRetiradaId, r.itens[1]), eq(evidencias.tipo, 'VIDEO_PROVA')));
    const e = await erroDe(enviarRetiradaParaAnalise(db, r.id, operador));
    expect(e).toBeInstanceOf(ErroPendenciasRetirada);
    expect((e as ErroPendenciasRetirada).pendencias).toEqual(['Item 2 (Item 2 da retirada): falta o Vídeo de Prova']);
    expect((await retirada(r.id)).situacao).toBe('ABERTA');
    await fotoRetiradaTeste(db, { retiradaId: r.id, itemId: r.itens[1], tipo: 'VIDEO_PROVA' });
    await enviarRetiradaParaAnalise(db, r.id, operador);
    expect((await retirada(r.id)).situacao).toBe('AGUARDANDO_ANALISE');
  });

  it('(extra, 11/12) o vídeo que falhou não conta; o que ainda está convertendo conta (como na devolução)', async () => {
    const r = await criarRetiradaV2(db, operador, { fotos: 'todas', video: true });
    const video = (itemId: string) => and(eq(evidencias.itemRetiradaId, itemId), eq(evidencias.tipo, 'VIDEO_PROVA'));
    await db.update(evidencias).set({ situacaoProcessamento: 'FALHOU' }).where(video(r.itens[0]));
    await db.update(evidencias).set({ situacaoProcessamento: 'PROCESSANDO' }).where(video(r.itens[1]));
    expect(((await erroDe(enviarRetiradaParaAnalise(db, r.id, operador))) as ErroPendenciasRetirada).pendencias).toEqual([
      'Item 1 (Item 1 da retirada): falta o Vídeo de Prova',
    ]);
    await db.update(evidencias).set({ situacaoProcessamento: 'RECEBIDA' }).where(video(r.itens[0]));
    await enviarRetiradaParaAnalise(db, r.id, operador);
    expect((await retirada(r.id)).situacao).toBe('AGUARDANDO_ANALISE');
  });

  it('(extra, 11/12) "Só quando houver problema": envia sem vídeo (o Operador da retirada não marca problema nem ausente)', async () => {
    await db.insert(configuracoes).values({ id: 1, videoObrigatorio: 'SO_PROBLEMA' });
    const r = await criarRetiradaV2(db, operador, { fotos: 'todas' });
    await enviarRetiradaParaAnalise(db, r.id, operador);
    expect((await retirada(r.id)).situacao).toBe('AGUARDANDO_ANALISE');
  });

  it('depois do envio, os itens congelam (bipar, separar, "Sem defeito")', async () => {
    chave.fluxo = 2;
    const r = await criarRetiradaV2(db, operador, { situacao: 'AGUARDANDO_ANALISE' });
    const congelada = 'Esta retirada foi enviada para o Gestor: os itens e as quantidades não mudam mais.';
    expect(await mensagem(biparProduto(db, r.id, '7890000000011', null, operador))).toBe(congelada);
    expect(await mensagem(separarItem(db, r.id, r.itens[1], { quantidade: 1 }, operador))).toBe(congelada);
    expect(await mensagem(marcarSemDefeito(db, { retiradaId: r.id, itemId: r.itens[0], semDefeito: true }, operador))).toBe(congelada);
  });
});

describe('guardarRetirada', () => {
  async function paraGuardar(opcoes: Parameters<typeof criarRetiradaV2>[2] = {}) {
    return criarRetiradaV2(db, operador, { situacao: 'AGUARDANDO_GUARDAR', gestor, guardado: true, ...opcoes });
  }

  it('feliz: CONFERIDA, guardada por/em, o Bom entra na Volta ao armazém e o Problema vai para a lista', async () => {
    const r = await paraGuardar({
      itens: [
        { descricao: 'Bom', quantidade: 2 },
        { descricao: 'Avariado', quantidade: 1 },
      ],
      decisao: [{ destino: 'BOM' }, { destino: 'PROBLEMA', motivo: 'AVARIADO' }],
    });
    const agora = new Date();
    expect(await guardarRetirada(db, { retiradaId: r.id, dadosVersao: 1, decisaoVersao: 1 }, operador, agora)).toEqual({ situacao: 'CONFERIDA' });
    expect(await retirada(r.id)).toMatchObject({ situacao: 'CONFERIDA', concluidaEm: agora, guardadaEm: agora, guardadaPor: operador.id });
    const itens = await itensDe(r.id);
    expect(itens.find((i) => i.destino === 'BOM')?.entrouNaPlanilhaEm).toEqual(agora);
    expect(itens.find((i) => i.destino === 'PROBLEMA')?.entrouNaPlanilhaEm).toBeNull();
    const [evento] = (await listarEventos(db, 'retirada_full', r.id)).filter((e) => e.acao === 'retirada_full_guardada');
    expect(evento).toMatchObject({
      de: 'AGUARDANDO_GUARDAR',
      para: 'CONFERIDA',
      dados: { decisaoVersao: 1, itensBom: 1, itensProblema: 1, unidadesBom: 2, unidadesProblema: 1, evidenciaId: r.fotos.guardado },
    });
    expect((evento.dados as { sha256Final: string }).sha256Final).toMatch(/^[0-9a-f]{64}$/);

    const escopo = await escopoPadraoTeste(db, gestor);
    const dia = {
      de: new Date(agora.getTime() - 86_400_000).toISOString().slice(0, 10),
      ate: new Date(agora.getTime() + 86_400_000).toISOString().slice(0, 10),
    };
    const volta = await listarVoltaAoArmazem(db, escopo, dia);
    expect(volta.map((l) => [l.descricao, l.quantidade])).toEqual([['Bom', 2]]);
    const problema = await listarProblemasDeRetiradas(db, escopo, { pagina: 1 });
    expect(problema.itens.map((i) => i.descricao)).toEqual(['Avariado']);
  });

  it('sem a foto GUARDADO, ou com ela FALHOU: recusa', async () => {
    const r = await paraGuardar({ guardado: false });
    expect(await mensagem(guardarRetirada(db, { retiradaId: r.id, dadosVersao: 1, decisaoVersao: 1 }, operador))).toBe(MENSAGEM_FALTA_FOTO_GUARDADO_RETIRADA);
    await fotoRetiradaTeste(db, { retiradaId: r.id, tipo: 'GUARDADO', situacao: 'FALHOU' });
    expect(await mensagem(guardarRetirada(db, { retiradaId: r.id, dadosVersao: 1, decisaoVersao: 1 }, operador))).toBe(MENSAGEM_FALTA_FOTO_GUARDADO_RETIRADA);
    // Refeita (a vaga é uma só: a foto nova toma o lugar), a que ainda está processando vale (o comprovante não precisa estar pronto).
    await db
      .update(evidencias)
      .set({ situacaoProcessamento: 'PROCESSANDO' })
      .where(and(eq(evidencias.retiradaId, r.id), eq(evidencias.tipo, 'GUARDADO')));
    await guardarRetirada(db, { retiradaId: r.id, dadosVersao: 1, decisaoVersao: 1 }, operador);
    expect((await retirada(r.id)).situacao).toBe('CONFERIDA');
  });

  it('versões velhas e edição pendente: recusa com as mensagens da E34', async () => {
    const r = await paraGuardar();
    expect(await mensagem(guardarRetirada(db, { retiradaId: r.id, dadosVersao: 1, decisaoVersao: 0 }, operador))).toBe(MENSAGEM_DECISAO_MUDOU_RETIRADA);
    expect(await mensagem(guardarRetirada(db, { retiradaId: r.id, dadosVersao: 0, decisaoVersao: 1 }, operador))).toBe(MENSAGEM_EDITADA_RETIRADA);
    await db.update(retiradasFull).set({ editadaAposDecisaoEm: new Date() }).where(eq(retiradasFull.id, r.id));
    expect(await mensagem(guardarRetirada(db, { retiradaId: r.id, dadosVersao: 1, decisaoVersao: 1 }, operador))).toBe(MENSAGEM_AGUARDE_GESTOR_RETIRADA);
    expect((await retirada(r.id)).situacao).toBe('AGUARDANDO_GUARDAR');
  });

  it('idempotente: repetir com a mesma decisão devolve sucesso, sem outro evento', async () => {
    const r = await paraGuardar();
    await guardarRetirada(db, { retiradaId: r.id, dadosVersao: 1, decisaoVersao: 1 }, operador);
    expect(await guardarRetirada(db, { retiradaId: r.id, dadosVersao: 1, decisaoVersao: 1 }, operador)).toEqual({ situacao: 'CONFERIDA' });
    expect((await acoes(r.id)).filter((a) => a === 'retirada_full_guardada')).toHaveLength(1);
  });

  it('ainda sem decisão, v1, outra empresa e Fiscal: recusa', async () => {
    const analise = await criarRetiradaV2(db, operador, { situacao: 'AGUARDANDO_ANALISE' });
    expect(await mensagem(guardarRetirada(db, { retiradaId: analise.id, dadosVersao: 1, decisaoVersao: 0 }, operador))).toBe(
      'O Gestor ainda não decidiu esta retirada.',
    );
    const v1 = await criarRetiradaTeste(db, operador, { itens: [{ descricao: 'Item', quantidade: 1 }] });
    expect(await mensagem(guardarRetirada(db, { retiradaId: v1.id, dadosVersao: 0, decisaoVersao: 0 }, operador))).toBe(MENSAGEM_FLUXO_ANTIGO);
    const r = await paraGuardar();
    const outra = await criarUsuarioDaEmpresa(db, 'OPERADOR', await criarEmpresaTeste(db, { nome: 'Outra' }));
    expect(await mensagem(guardarRetirada(db, { retiradaId: r.id, dadosVersao: 1, decisaoVersao: 1 }, outra))).toBe('Retirada não encontrada.');
    expect(await erroDe(guardarRetirada(db, { retiradaId: r.id, dadosVersao: 1, decisaoVersao: 1 }, await criarUsuarioTeste(db, 'FISCAL')))).toBeInstanceOf(
      ErroRetirada,
    );
  });

  it('corrida guardar × o Gestor mudar a decisão: ou guarda a decisão vista, ou recusa por decisão mudada', async () => {
    const r = await paraGuardar();
    // O Gestor muda a decisão (Frente B) na mesma trava da retirada: aqui, a mudança simulada com a mesma ordem de travas.
    const mudarDecisao = db.transaction(async (tx) => {
      const [atual] = await tx.select({ situacao: retiradasFull.situacao }).from(retiradasFull).where(eq(retiradasFull.id, r.id)).for('update');
      if (atual.situacao !== 'AGUARDANDO_GUARDAR') throw new Error('já guardada');
      await tx.update(retiradasFull).set({ decisaoVersao: 2 }).where(eq(retiradasFull.id, r.id));
      await tx.update(itensRetiradaFull).set({ destino: 'PROBLEMA', motivo: 'AVARIADO' }).where(eq(itensRetiradaFull.retiradaId, r.id));
    });
    const [guardar, decidir] = await Promise.allSettled([guardarRetirada(db, { retiradaId: r.id, dadosVersao: 1, decisaoVersao: 1 }, operador), mudarDecisao]);
    const depois = await retirada(r.id);
    if (guardar.status === 'fulfilled') {
      expect(decidir.status).toBe('rejected');
      expect(depois).toMatchObject({ situacao: 'CONFERIDA', decisaoVersao: 1 });
    } else {
      expect((guardar.reason as Error).message).toBe(MENSAGEM_DECISAO_MUDOU_RETIRADA);
      expect(depois).toMatchObject({ situacao: 'AGUARDANDO_GUARDAR', decisaoVersao: 2 });
    }
  });
});

describe('fotos da retirada do fluxo 2 (autorizarEnvioRetiradaV2 e aoMudarRetirada)', () => {
  it('as 12 com item, a etiqueta sem item: valem na ABERTA', async () => {
    const r = await criarRetiradaV2(db, operador);
    for (const tipo of FOTOS_DO_PACOTE_V2) await autorizarEnvio(db, meta(r.id, { tipo, itemId: r.itens[0] }), 1000, operador);
    await autorizarEnvio(db, meta(r.id), 1000, operador);
  });

  it('recusa: sem item, item de outra retirada, arquivo que não é foto, sem tamanho, grande demais, Fiscal', async () => {
    const r = await criarRetiradaV2(db, operador);
    const outra = await criarRetiradaV2(db, operador);
    expect(await recusa(autorizarEnvio(db, meta(r.id, { tipo: 'PROD_FRENTE' }), 1000, operador))).toMatchObject({ status: 400 });
    expect(await recusa(autorizarEnvio(db, meta(r.id, { tipo: 'PROD_FRENTE', itemId: outra.itens[0] }), 1000, operador))).toMatchObject({
      status: 400,
      message: 'O item não é desta retirada.',
    });
    expect(await recusa(autorizarEnvio(db, meta(r.id, { tipoConteudo: 'video/mp4' }), 1000, operador))).toMatchObject({ status: 415 });
    expect(await recusa(autorizarEnvio(db, meta(r.id), undefined, operador))).toMatchObject({ status: 400 });
    expect(await recusa(autorizarEnvio(db, meta(r.id), 16 * 1024 * 1024, operador))).toMatchObject({ status: 413 });
    expect(await recusa(autorizarEnvio(db, meta(r.id), 1000, await criarUsuarioTeste(db, 'FISCAL')))).toMatchObject({ status: 403 });
  });

  it('(extra, 11/12) Vídeo de Prova do item: vídeo até 300 MB, nas mesmas situações das 12; foto no lugar do vídeo e vídeo no lugar da foto são recusados', async () => {
    const r = await criarRetiradaV2(db, operador);
    const video = (extra: Partial<MetadadosEnvio> = {}) => meta(r.id, { tipo: 'VIDEO_PROVA', tipoConteudo: 'video/mp4', nome: 'video.mp4', itemId: r.itens[0], ...extra });
    await autorizarEnvio(db, video(), 200 * 1024 * 1024, operador);
    await autorizarEnvio(db, video({ tipoConteudo: 'video/quicktime' }), 1000, operador);
    expect(await recusa(autorizarEnvio(db, video({ tipoConteudo: 'image/jpeg' }), 1000, operador))).toMatchObject({
      status: 415,
      message: 'O Vídeo de Prova precisa ser um arquivo de vídeo.',
    });
    expect(await recusa(autorizarEnvio(db, video(), 301 * 1024 * 1024, operador))).toMatchObject({
      status: 413,
      message: 'Vídeo grande demais (máximo 300 MB). Grave em 1080p, com até 2 minutos.',
    });
    expect(await recusa(autorizarEnvio(db, video(), undefined, operador))).toMatchObject({ status: 400 });
    expect(await recusa(autorizarEnvio(db, video({ itemId: null }), 1000, operador))).toMatchObject({ status: 400 });
    const outra = await criarRetiradaV2(db, operador);
    expect(await recusa(autorizarEnvio(db, video({ itemId: outra.itens[0] }), 1000, operador))).toMatchObject({ status: 400, message: 'O item não é desta retirada.' });
    // Foto com conteúdo de vídeo continua recusada (e com o limite das fotos).
    expect(await recusa(autorizarEnvio(db, meta(r.id, { tipo: 'PROD_FRENTE', itemId: r.itens[0], tipoConteudo: 'video/mp4' }), 1000, operador))).toMatchObject({ status: 415 });
    expect(await recusa(autorizarEnvio(db, meta(r.id, { tipo: 'PROD_FRENTE', itemId: r.itens[0] }), 200 * 1024 * 1024, operador))).toMatchObject({ status: 413 });
    // Situações: ABERTA, AGUARDANDO_ANALISE e AGUARDANDO_GUARDAR, como as 12; na CONFERIDA, não.
    for (const situacao of ['AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR'] as const) {
      const x = await criarRetiradaV2(db, operador, { situacao });
      await autorizarEnvio(db, meta(x.id, { tipo: 'VIDEO_PROVA', tipoConteudo: 'video/mp4', itemId: x.itens[0] }), 1000, operador);
    }
    const conferida = await criarRetiradaV2(db, operador, { situacao: 'CONFERIDA' });
    expect(await recusa(autorizarEnvio(db, meta(conferida.id, { tipo: 'VIDEO_PROVA', tipoConteudo: 'video/mp4', itemId: conferida.itens[0] }), 1000, operador))).toMatchObject({
      status: 409,
    });
  });

  it('(extra, 11/12) refazer o vídeo em AGUARDANDO_ANALISE é edição (dados_versao + 1), como as fotos', async () => {
    const r = await criarRetiradaV2(db, operador, { situacao: 'AGUARDANDO_ANALISE', video: true });
    await enviarFoto(r.id, { tipo: 'VIDEO_PROVA', tipoConteudo: 'video/mp4', nome: 'video.mp4', itemId: r.itens[0] });
    expect(await retirada(r.id)).toMatchObject({ dadosVersao: 2, editadaAposDecisaoEm: null });
    expect((await fotosDoItem(r.itens[0])).filter((f) => f.tipo === 'VIDEO_PROVA')).toHaveLength(1);
  });

  it('GUARDADO só em AGUARDANDO_GUARDAR; na CONFERIDA nenhuma foto', async () => {
    const aberta = await criarRetiradaV2(db, operador);
    const analise = await criarRetiradaV2(db, operador, { situacao: 'AGUARDANDO_ANALISE' });
    const guardar = await criarRetiradaV2(db, operador, { situacao: 'AGUARDANDO_GUARDAR' });
    const conferida = await criarRetiradaV2(db, operador, { situacao: 'CONFERIDA' });
    for (const r of [aberta, analise]) {
      expect(await recusa(autorizarEnvio(db, meta(r.id, { tipo: 'GUARDADO' }), 1000, operador))).toMatchObject({ status: 409 });
    }
    await autorizarEnvio(db, meta(guardar.id, { tipo: 'GUARDADO' }), 1000, operador);
    await autorizarEnvio(db, meta(analise.id, { tipo: 'PROD_FRENTE', itemId: analise.itens[0] }), 1000, operador);
    await autorizarEnvio(db, meta(guardar.id, { tipo: 'PROD_FRENTE', itemId: guardar.itens[0] }), 1000, operador);
    expect(await recusa(autorizarEnvio(db, meta(conferida.id, { tipo: 'PROD_FRENTE', itemId: conferida.itens[0] }), 1000, operador))).toMatchObject({
      status: 409,
    });
    expect(await recusa(autorizarEnvio(db, meta(conferida.id, { tipo: 'GUARDADO' }), 1000, operador))).toMatchObject({ status: 409 });
  });

  it('na ABERTA, foto nova não é edição (dados_versao fica 0)', async () => {
    const r = await criarRetiradaV2(db, operador);
    await enviarFoto(r.id, { tipo: 'PROD_FRENTE', itemId: r.itens[0] });
    expect((await retirada(r.id)).dadosVersao).toBe(0);
    expect(await acoes(r.id)).not.toContain('retirada_full_editada_pelo_operador');
  });

  it('refazer em AGUARDANDO_ANALISE: dados_versao + 1 e o evento, sem marcar a edição depois da decisão', async () => {
    const r = await criarRetiradaV2(db, operador, { situacao: 'AGUARDANDO_ANALISE' });
    await enviarFoto(r.id, { tipo: 'PROD_FRENTE', itemId: r.itens[0] });
    expect(await retirada(r.id)).toMatchObject({ dadosVersao: 2, editadaAposDecisaoEm: null });
    const eventos = await listarEventos(db, 'retirada_full', r.id);
    expect(eventos.map((e) => e.acao)).toEqual(['evidencia_refeita', 'retirada_full_editada_pelo_operador']);
    expect(eventos[1].dados).toEqual({ campos: [`foto:PROD_FRENTE:item ${r.itens[0]}`], aposDecisao: false, dadosVersao: 2 });
    // A anterior da mesma vaga foi trocada (uma por tipo e item).
    expect((await fotosDoItem(r.itens[0])).filter((f) => f.tipo === 'PROD_FRENTE')).toHaveLength(1);
  });

  it('refazer em AGUARDANDO_GUARDAR (a etiqueta): marca editada depois da decisão; o GUARDADO não é edição', async () => {
    const r = await criarRetiradaV2(db, operador, { situacao: 'AGUARDANDO_GUARDAR' });
    await enviarFoto(r.id, { tipo: 'GUARDADO' });
    expect(await retirada(r.id)).toMatchObject({ dadosVersao: 1, editadaAposDecisaoEm: null });
    const agora = new Date();
    await enviarFoto(r.id, { tipo: 'FOTO_1_ETIQUETA' });
    const depois = await retirada(r.id);
    expect(depois.dadosVersao).toBe(2);
    expect(depois.editadaAposDecisaoEm!.getTime()).toBeGreaterThanOrEqual(agora.getTime() - 1000);
    const [evento] = (await listarEventos(db, 'retirada_full', r.id)).filter((e) => e.acao === 'retirada_full_editada_pelo_operador');
    expect(evento.dados).toEqual({ campos: ['foto:FOTO_1_ETIQUETA'], aposDecisao: true, dadosVersao: 2 });
  });

  it('a foto do Defeito desmarca o "Sem defeito" do item', async () => {
    const r = await criarRetiradaV2(db, operador, { itens: [{ descricao: 'A', quantidade: 1, semDefeito: true }] });
    await enviarFoto(r.id, { tipo: 'PROD_DEFEITO', itemId: r.itens[0] });
    expect((await itensDe(r.id))[0].semDefeito).toBe(false);
  });
});

describe('separar, juntar e "Sem defeito" (fluxo 2)', () => {
  it('separar: a linha nova nasce sem destino e sem fotos; a soma não muda', async () => {
    const r = await criarRetiradaV2(db, operador, { fotos: 'todas', itens: [{ descricao: 'Fone', eanLido: '789123', quantidade: 3 }] });
    const { novoItemId } = await separarItem(db, r.id, r.itens[0], { quantidade: 1 }, operador);
    const itens = await itensDe(r.id);
    expect(itens.find((i) => i.id === r.itens[0])).toMatchObject({ quantidade: 2, destino: null });
    expect(itens.find((i) => i.id === novoItemId)).toMatchObject({
      quantidade: 1,
      destino: null,
      motivo: null,
      descricao: 'Fone',
      eanLido: '789123',
      semDefeito: false,
    });
    expect(await fotosDoItem(novoItemId)).toEqual([]);
    expect(await fotosDoItem(r.itens[0])).toHaveLength(12);
    const [evento] = (await listarEventos(db, 'retirada_full', r.id)).filter((e) => e.acao === 'retirada_full_item_dividido');
    expect(evento.dados).toMatchObject({ itemId: r.itens[0], novoItemId, novaLinha: { quantidade: 1, destino: null } });
    expect(await mensagem(separarItem(db, r.id, r.itens[0], { quantidade: 2 }, operador))).toBe('Diga quantas unidades vão para a linha nova: de 1 até 1.');
    expect(await mensagem(separarItem(db, r.id, novoItemId, { quantidade: 1 }, operador))).toBe('Só dá para separar um item com 2 ou mais unidades.');
  });

  it('juntar: por tipo, a foto da linha que fica vence, a que falta é movida e a repetida é apagada; "Sem defeito" só se as duas eram', async () => {
    const r = await criarRetiradaV2(db, operador, {
      itens: [
        { descricao: 'Fone', eanLido: '789123', quantidade: 1, semDefeito: true },
        { descricao: 'Fone', eanLido: '789123', quantidade: 1, semDefeito: false },
      ],
    });
    const [fica, sai] = r.itens;
    const frenteFica = await fotoRetiradaTeste(db, { retiradaId: r.id, itemId: fica, tipo: 'PROD_FRENTE' });
    const versoFica = await fotoRetiradaTeste(db, { retiradaId: r.id, itemId: fica, tipo: 'PROD_VERSO' });
    const frenteSai = await fotoRetiradaTeste(db, { retiradaId: r.id, itemId: sai, tipo: 'PROD_FRENTE' });
    const topoSai = await fotoRetiradaTeste(db, { retiradaId: r.id, itemId: sai, tipo: 'PROD_TOPO' });
    await juntarItem(db, r.id, sai, operador);
    const itens = await itensDe(r.id);
    expect(itens).toHaveLength(1);
    expect(itens[0]).toMatchObject({ id: fica, quantidade: 2, semDefeito: false, destino: null });
    const fotos = await fotosDoItem(fica);
    expect(fotos.map((f) => f.id).sort()).toEqual([frenteFica, versoFica, topoSai].sort());
    expect(await db.select().from(evidencias).where(eq(evidencias.id, frenteSai))).toEqual([]);
  });

  it('(extra, 11/12) juntar: o Vídeo de Prova segue a regra das fotos (o da linha que fica vence; sem ele, o da que sai é movido)', async () => {
    const r = await criarRetiradaV2(db, operador, {
      itens: [
        { descricao: 'Fone', eanLido: '789124', quantidade: 1 },
        { descricao: 'Fone', eanLido: '789124', quantidade: 1 },
        { descricao: 'Fone', eanLido: '789124', quantidade: 1 },
      ],
    });
    const [fica, sai1, sai2] = r.itens;
    const videoSai1 = await fotoRetiradaTeste(db, { retiradaId: r.id, itemId: sai1, tipo: 'VIDEO_PROVA' });
    await juntarItem(db, r.id, sai1, operador);
    expect((await fotosDoItem(fica)).map((f) => f.id)).toEqual([videoSai1]);
    const videoSai2 = await fotoRetiradaTeste(db, { retiradaId: r.id, itemId: sai2, tipo: 'VIDEO_PROVA' });
    await juntarItem(db, r.id, sai2, operador);
    expect((await fotosDoItem(fica)).map((f) => f.id)).toEqual([videoSai1]);
    expect(await db.select().from(evidencias).where(eq(evidencias.id, videoSai2))).toEqual([]);
  });

  it('juntar: a foto boa da linha que sai vence a que falhou na linha que fica (revisão da integração)', async () => {
    const r = await criarRetiradaV2(db, operador, {
      itens: [
        { descricao: 'Fone', eanLido: '789124', quantidade: 1 },
        { descricao: 'Fone', eanLido: '789124', quantidade: 1 },
      ],
    });
    const [fica, sai] = r.itens;
    const falhouFica = await fotoRetiradaTeste(db, { retiradaId: r.id, itemId: fica, tipo: 'PROD_FRENTE', situacao: 'FALHOU' });
    const boaSai = await fotoRetiradaTeste(db, { retiradaId: r.id, itemId: sai, tipo: 'PROD_FRENTE' });
    const boaFica = await fotoRetiradaTeste(db, { retiradaId: r.id, itemId: fica, tipo: 'PROD_VERSO' });
    const falhouSai = await fotoRetiradaTeste(db, { retiradaId: r.id, itemId: sai, tipo: 'PROD_VERSO', situacao: 'FALHOU' });
    await juntarItem(db, r.id, sai, operador);
    expect((await fotosDoItem(fica)).map((f) => f.id).sort()).toEqual([boaSai, boaFica].sort());
    expect(await db.select().from(evidencias).where(eq(evidencias.id, falhouFica))).toEqual([]);
    expect(await db.select().from(evidencias).where(eq(evidencias.id, falhouSai))).toEqual([]);
  });

  it('"Sem defeito": grava no item; recusa se ele já tem a foto do Defeito; desmarca', async () => {
    const r = await criarRetiradaV2(db, operador);
    await marcarSemDefeito(db, { retiradaId: r.id, itemId: r.itens[0], semDefeito: true }, operador);
    expect((await itensDe(r.id)).find((i) => i.id === r.itens[0])?.semDefeito).toBe(true);
    await marcarSemDefeito(db, { retiradaId: r.id, itemId: r.itens[0], semDefeito: false }, operador);
    expect((await itensDe(r.id)).find((i) => i.id === r.itens[0])?.semDefeito).toBe(false);
    await fotoRetiradaTeste(db, { retiradaId: r.id, itemId: r.itens[1], tipo: 'PROD_DEFEITO' });
    expect(await mensagem(marcarSemDefeito(db, { retiradaId: r.id, itemId: r.itens[1], semDefeito: true }, operador))).toBe(
      'Este item já tem a foto do Defeito.',
    );
    const outra = await criarRetiradaV2(db, operador);
    expect(await mensagem(marcarSemDefeito(db, { retiradaId: r.id, itemId: outra.itens[0], semDefeito: true }, operador))).toBe(
      'Item não encontrado nesta retirada.',
    );
  });

  it('cada caminho recusa o fluxo que não é o dele', async () => {
    const v2 = await criarRetiradaV2(db, operador, { itens: [{ descricao: 'A', quantidade: 2 }] });
    const v1 = await criarRetiradaTeste(db, operador, { itens: [{ descricao: 'A', quantidade: 2 }] });
    const [itemV1] = (await itensDe(v1.id)).map((i) => i.id);
    expect(await mensagem(decidirDestinoItem(db, v2.id, v2.itens[0], { destino: 'BOM' }, operador))).toBe(MENSAGEM_FLUXO_NOVO);
    expect(await mensagem(dividirItem(db, v2.id, v2.itens[0], { quantidade: 1, motivo: 'AVARIADO' }, operador))).toBe(MENSAGEM_FLUXO_NOVO);
    expect(await mensagem(concluirRetirada(db, v2.id, operador))).toBe(MENSAGEM_FLUXO_NOVO);
    expect(await mensagem(separarItem(db, v1.id, itemV1, { quantidade: 1 }, operador))).toBe(MENSAGEM_FLUXO_ANTIGO);
    expect(await mensagem(marcarSemDefeito(db, { retiradaId: v1.id, itemId: itemV1, semDefeito: true }, operador))).toBe(MENSAGEM_FLUXO_ANTIGO);
  });
});

describe('criarRetirada e a chave FLUXO_DAS_RETIRADAS', () => {
  it('sem a chave (1), nasce no fluxo antigo; com "2", no novo', async () => {
    chave.fluxo = 1;
    const antiga = await criarRetirada(db, 'FULL-CHAVE-1', operador, empresa);
    chave.fluxo = 2;
    const nova = await criarRetirada(db, 'FULL-CHAVE-2', operador, empresa);
    expect((await retirada(antiga.id)).fluxoVersao).toBe(1);
    expect((await retirada(nova.id)).fluxoVersao).toBe(2);
  });

  it('exige acesso à empresa que recebe registro (D18)', async () => {
    const outra = await criarEmpresaTeste(db, { nome: 'Outra' });
    expect(await mensagem(criarRetirada(db, 'FULL-FORA', operador, outra))).toBe('Empresa não encontrada.');
    expect(await db.select().from(retiradasFull)).toEqual([]);
  });
});
