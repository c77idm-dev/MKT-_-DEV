import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { devolucoes, evidencias, itensRetiradaFull, produtos, retiradasFull } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { buscarDevolucoes } from '@/modules/devolucoes/busca';
import { montarQuadro } from '@/modules/devolucoes/quadro';
import { receberPorRastreio } from '@/modules/devolucoes/recebimento';
import { definirFilaParaTestes, FilaMemoria } from '@/modules/fila/fila';
import { listarEventos } from '@/modules/historico/eventos';
import { obterArmazenamento } from '@/modules/midia/armazenamento';
import type { ArmazenamentoMemoria } from '@/modules/midia/armazenamento-memoria';
import { processarFoto } from '@/modules/midia/processamento';
import { autorizarEnvio, registrarRecebida, type MetadadosEnvio } from '@/modules/midia/recepcao';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarDevolucaoTeste, criarProdutoTeste, criarUsuarioDaEmpresa, criarUsuarioTeste, empresaPadraoTeste } from '../../../tests/helpers/fabricas';
import { listarItensRetirada, listarRetiradas, obterRetirada } from './consultas';
import { ErroRetirada } from './erros';
import {
  alterarQuantidade,
  biparProduto,
  concluirRetirada,
  criarRetirada,
  darChegadaPelaEtiquetaAmarela,
  decidirDestinoItem,
  procurarPelaEtiquetaAmarela,
  removerItem,
} from './retiradas';
import { escopoPadraoTeste } from '../../../tests/apoio-e34e/escopo';

// (E35) Estes testes são do fluxo 1 da retirada (as retiradas antigas seguem assim): as retiradas nascem no 1 qualquer que
// seja a chave FLUXO_DAS_RETIRADAS do ambiente. O fluxo novo tem os próprios testes (Frentes A, B e C).
vi.mock('@/modules/retiradas/dominio', async (original) => ({ ...(await original<typeof import('@/modules/retiradas/dominio')>()), FLUXO_DAS_RETIRADAS: 1 }));

const { db, sql } = criarDbTeste();
let operador: UsuarioSessao;
let pasta: string;

beforeEach(async () => {
  await limparTabelas(sql);
  definirFilaParaTestes(new FilaMemoria());
  // (E34) O Operador acessa a empresa das retiradas e devoluções de teste (a etiqueta amarela procura na empresa da retirada).
  operador = await criarUsuarioDaEmpresa(db, 'OPERADOR', await empresaPadraoTeste(db));
  pasta = await mkdtemp(join(tmpdir(), 'rf-'));
});
afterEach(async () => {
  await rm(pasta, { recursive: true, force: true });
});
afterAll(async () => {
  await sql.end();
});

function meta(retiradaId: string, extra: Partial<MetadadosEnvio> = {}): MetadadosEnvio {
  return { idCliente: randomUUID(), devolucaoId: null, retiradaId, itemId: null, tipo: 'FOTO_1_ETIQUETA', tipoConteudo: 'image/jpeg', nome: 'foto.jpg', ...extra };
}

async function fotoNoDisco(nome: string): Promise<string> {
  const caminho = join(pasta, nome);
  await writeFile(caminho, await sharp({ create: { width: 320, height: 240, channels: 3, background: '#88aa99' } }).jpeg().toBuffer());
  return caminho;
}

async function enviarFoto(retiradaId: string, extra: Partial<MetadadosEnvio> = {}) {
  const caminho = await fotoNoDisco(randomUUID());
  return registrarRecebida(db, { meta: meta(retiradaId, extra), caminhoTemporario: caminho, tamanho: 1000, sha256: 'b'.repeat(64), usuario: operador });
}

async function itensDe(retiradaId: string) {
  return db.select().from(itensRetiradaFull).where(eq(itensRetiradaFull.retiradaId, retiradaId));
}

describe('criarRetirada', () => {
  it('nasce de um código não encontrado no Recebimento: RF-000001, Aberta, com quem recebeu e o histórico', async () => {
    expect(await receberPorRastreio(db, 'FULL123', operador)).toEqual({ tipo: 'nao_encontrada', rastreio: 'FULL123' });
    const agora = new Date('2026-11-16T12:00:00Z');
    const r = await criarRetirada(db, ' full 123 ', operador, await empresaPadraoTeste(db), agora);
    expect(r).toMatchObject({ codigo: 'RF-000001', nova: true });
    const [linha] = await db.select().from(retiradasFull).where(eq(retiradasFull.id, r.id));
    expect(linha).toMatchObject({ codigoEtiqueta: 'FULL123', situacao: 'ABERTA', recebidaPor: operador.id, recebidaEm: agora, concluidaEm: null });
    expect((await listarEventos(db, 'retirada_full', r.id)).map((e) => [e.acao, e.para, e.usuarioNome])).toEqual([
      ['retirada_full_criada', 'ABERTA', operador.nome],
    ]);
  });

  it('a mesma etiqueta com uma retirada aberta devolve a mesma (toque duplo não cria duas)', async () => {
    const [a, b] = await Promise.all([criarRetirada(db, 'FULL9', operador, await empresaPadraoTeste(db)), criarRetirada(db, 'FULL9', operador, await empresaPadraoTeste(db))]);
    expect(a.id).toBe(b.id);
    expect([a.nova, b.nova].sort()).toEqual([false, true]);
    expect(await db.select().from(retiradasFull)).toHaveLength(1);
  });

  it('recusa etiqueta vazia e o perfil Fiscal', async () => {
    await expect(criarRetirada(db, '   ', operador, await empresaPadraoTeste(db))).rejects.toThrow(new ErroRetirada('Leia ou digite o código da etiqueta.'));
    const fiscal = await criarUsuarioTeste(db, 'FISCAL');
    await expect(criarRetirada(db, 'FULL1', fiscal, await empresaPadraoTeste(db))).rejects.toBeInstanceOf(ErroRetirada);
  });
});

describe('biparProduto, alterarQuantidade e removerItem', () => {
  it('EAN do cadastro soma no mesmo item; EAN sem cadastro pede descrição uma vez só', async () => {
    const produtoId = await criarProdutoTeste(db, { ean: '7891000000014', descricao: 'Fone Bluetooth' });
    const r = await criarRetirada(db, 'FULL1', operador, await empresaPadraoTeste(db));
    const primeiro = await biparProduto(db, r.id, '7891000000014', null, operador);
    expect(primeiro.tipo).toBe('somado');
    await biparProduto(db, r.id, '0007891000000014', null, operador);
    expect(await biparProduto(db, r.id, '555', null, operador)).toEqual({ tipo: 'pedir_descricao', ean: '555' });
    await expect(biparProduto(db, r.id, '555', '   ', operador)).rejects.toBeInstanceOf(ErroRetirada);
    await biparProduto(db, r.id, '555', 'Cabo USB-C', operador);
    expect(await biparProduto(db, r.id, ' 555 ', null, operador)).toMatchObject({ tipo: 'somado' });

    const itens = await itensDe(r.id);
    expect(itens.map((i) => [i.produtoId, i.descricao, i.quantidade]).sort()).toEqual(
      [
        [produtoId, null, 2],
        [null, 'Cabo USB-C', 2],
      ].sort(),
    );
    const acoes = (await listarEventos(db, 'retirada_full', r.id)).map((e) => e.acao);
    expect(acoes.filter((a) => a === 'retirada_full_item_incluido')).toHaveLength(2);
    expect(acoes.filter((a) => a === 'retirada_full_quantidade_alterada')).toHaveLength(2);

    const detalhe = await obterRetirada(db, r.codigo);
    expect(detalhe?.itens.find((i) => i.semCadastro)).toMatchObject({ descricao: 'Cabo USB-C', eanLido: '555', quantidade: 2, sku: null });
    expect(detalhe?.itens.find((i) => !i.semCadastro)).toMatchObject({ descricao: 'Fone Bluetooth', quantidade: 2 });
  });

  it('− para em 1, + soma, e remover tira o item, a foto dele e o arquivo', async () => {
    const r = await criarRetirada(db, 'FULL2', operador, await empresaPadraoTeste(db));
    await biparProduto(db, r.id, '123', 'Capinha', operador);
    const [item] = await itensDe(r.id);
    await alterarQuantidade(db, r.id, item.id, 1, operador);
    await alterarQuantidade(db, r.id, item.id, -1, operador);
    await alterarQuantidade(db, r.id, item.id, -1, operador);
    expect((await itensDe(r.id))[0].quantidade).toBe(1);

    const { evidenciaId } = await enviarFoto(r.id, { tipo: 'FOTO_3_PRODUTO', itemId: item.id });
    await processarFoto(db, evidenciaId, { tentativa: 1, agora: new Date() });
    const armazenamento = obterArmazenamento() as ArmazenamentoMemoria;
    expect(armazenamento.arquivos.size).toBe(1);

    await removerItem(db, r.id, item.id, operador);
    expect(await itensDe(r.id)).toHaveLength(0);
    expect(await db.select().from(evidencias).where(eq(evidencias.id, evidenciaId))).toHaveLength(0);
    expect(armazenamento.arquivos.size).toBe(0);
    expect((await listarEventos(db, 'retirada_full', r.id)).map((e) => e.acao)).toContain('retirada_full_item_removido');
  });

  it('item de outra retirada é recusado', async () => {
    const a = await criarRetirada(db, 'FULLA', operador, await empresaPadraoTeste(db));
    const b = await criarRetirada(db, 'FULLB', operador, await empresaPadraoTeste(db));
    await biparProduto(db, a.id, '123', 'Capinha', operador);
    const [item] = await itensDe(a.id);
    await expect(alterarQuantidade(db, b.id, item.id, 1, operador)).rejects.toBeInstanceOf(ErroRetirada);
    await expect(removerItem(db, b.id, item.id, operador)).rejects.toBeInstanceOf(ErroRetirada);
    // Id que não é UUID (vindo da tela) vira mensagem, não erro do banco.
    await expect(alterarQuantidade(db, 'x', item.id, 1, operador)).rejects.toThrow('Retirada não encontrada.');
    await expect(removerItem(db, a.id, 'x', operador)).rejects.toThrow('Item não encontrado nesta retirada.');
  });
});

describe('concluirRetirada', () => {
  it('sem foto da etiqueta ou sem item é recusado; com os dois fica Conferida e só leitura', async () => {
    const r = await criarRetirada(db, 'FULL3', operador, await empresaPadraoTeste(db));
    await expect(concluirRetirada(db, r.id, operador)).rejects.toThrow('Tire a foto da etiqueta. Bipe pelo menos 1 produto.');
    await enviarFoto(r.id);
    await expect(concluirRetirada(db, r.id, operador)).rejects.toThrow('Bipe pelo menos 1 produto.');
    await biparProduto(db, r.id, '123', 'Capinha', operador);
    // (extra, E30) O item sem destino decidido segura a conclusão.
    await expect(concluirRetirada(db, r.id, operador)).rejects.toThrow('Escolha o destino do item que falta: Estoque Bom ou Estoque Problema.');
    await decidirDestinoItem(db, r.id, (await itensDe(r.id))[0].id, { destino: 'BOM' }, operador);
    const agora = new Date('2026-11-16T13:00:00Z');
    await concluirRetirada(db, r.id, operador, agora);
    const [linha] = await db.select().from(retiradasFull).where(eq(retiradasFull.id, r.id));
    expect(linha).toMatchObject({ situacao: 'CONFERIDA', concluidaEm: agora });
    expect((await listarEventos(db, 'retirada_full', r.id)).at(-1)).toMatchObject({ acao: 'retirada_full_concluida', de: 'ABERTA', para: 'CONFERIDA' });

    const [item] = await itensDe(r.id);
    const mensagem = 'Esta retirada já foi conferida.';
    await expect(biparProduto(db, r.id, '123', null, operador)).rejects.toThrow(mensagem);
    await expect(alterarQuantidade(db, r.id, item.id, 1, operador)).rejects.toThrow(mensagem);
    await expect(removerItem(db, r.id, item.id, operador)).rejects.toThrow(mensagem);
    await expect(concluirRetirada(db, r.id, operador)).rejects.toThrow(mensagem);
    await expect(autorizarEnvio(db, meta(r.id), 1000, operador)).rejects.toMatchObject({ status: 409 });
  });

  it('foto da etiqueta que falhou no servidor não conta', async () => {
    const r = await criarRetirada(db, 'FULL4', operador, await empresaPadraoTeste(db));
    await biparProduto(db, r.id, '123', 'Capinha', operador);
    const { evidenciaId } = await enviarFoto(r.id);
    await db.update(evidencias).set({ situacaoProcessamento: 'FALHOU' }).where(eq(evidencias.id, evidenciaId));
    await expect(concluirRetirada(db, r.id, operador)).rejects.toThrow('Tire a foto da etiqueta.');
  });

  it('o Fiscal não bipa nem conclui', async () => {
    const r = await criarRetirada(db, 'FULL5', operador, await empresaPadraoTeste(db));
    const fiscal = await criarUsuarioTeste(db, 'FISCAL');
    await expect(biparProduto(db, r.id, '123', 'Capinha', fiscal)).rejects.toBeInstanceOf(ErroRetirada);
    await expect(concluirRetirada(db, r.id, fiscal)).rejects.toBeInstanceOf(ErroRetirada);
    await expect(autorizarEnvio(db, meta(r.id), 1000, fiscal)).rejects.toMatchObject({ status: 403 });
  });
});

describe('fotos da retirada pelo mesmo envio das evidências', () => {
  it('registra no dono certo, processa com o carimbo do código RF e grava o histórico da retirada', async () => {
    const r = await criarRetirada(db, 'FULL6', operador, await empresaPadraoTeste(db));
    const { evidenciaId } = await enviarFoto(r.id);
    await processarFoto(db, evidenciaId, { tentativa: 1, agora: new Date() });
    const [e] = await db.select().from(evidencias).where(eq(evidencias.id, evidenciaId));
    expect(e).toMatchObject({ devolucaoId: null, retiradaId: r.id, itemRetiradaId: null, situacaoProcessamento: 'PRONTA' });
    expect(e.caminho).toBe(`evidencias/${r.id}/${evidenciaId}.jpg`);
    expect((await listarEventos(db, 'retirada_full', r.id)).map((x) => x.acao)).toEqual([
      'retirada_full_criada',
      'evidencia_enviada',
      'evidencia_processada',
    ]);
    // Refazer a foto da etiqueta troca a anterior.
    const refeita = await enviarFoto(r.id);
    expect(await db.select().from(evidencias).where(eq(evidencias.retiradaId, r.id))).toHaveLength(1);
    expect(refeita.repetida).toBe(false);
    const detalhe = await obterRetirada(db, r.codigo);
    expect(detalhe?.evidencias).toHaveLength(1);
  });

  it('recusa vídeo, Foto 2 e a foto de um item de outra retirada', async () => {
    const a = await criarRetirada(db, 'FULL7', operador, await empresaPadraoTeste(db));
    const b = await criarRetirada(db, 'FULL8', operador, await empresaPadraoTeste(db));
    await biparProduto(db, b.id, '123', 'Capinha', operador);
    const [itemB] = await itensDe(b.id);
    await expect(autorizarEnvio(db, meta(a.id, { tipo: 'VIDEO_PROVA', tipoConteudo: 'video/mp4' }), 1000, operador)).rejects.toMatchObject({ status: 400 });
    await expect(autorizarEnvio(db, meta(a.id, { tipo: 'FOTO_2_EMBALAGEM' }), 1000, operador)).rejects.toMatchObject({ status: 400 });
    await expect(autorizarEnvio(db, meta(a.id, { tipo: 'FOTO_3_PRODUTO', itemId: itemB.id }), 1000, operador)).rejects.toMatchObject({
      status: 400,
      message: 'O item não é desta retirada.',
    });
    await expect(autorizarEnvio(db, meta(b.id, { tipo: 'FOTO_3_PRODUTO', itemId: itemB.id }), 1000, operador)).resolves.toBeUndefined();
    await expect(autorizarEnvio(db, meta(randomUUID()), 1000, operador)).rejects.toMatchObject({ status: 404 });
  });
});

describe('separada das devoluções', () => {
  it('uma retirada conferida não aparece no quadro, nas etapas nem na Busca Avançada', async () => {
    const r = await criarRetirada(db, 'FULLSEP', operador, await empresaPadraoTeste(db));
    await enviarFoto(r.id);
    await biparProduto(db, r.id, '123', 'Capinha', operador);
    await decidirDestinoItem(db, r.id, (await itensDe(r.id))[0].id, { destino: 'BOM' }, operador);
    await concluirRetirada(db, r.id, operador);
    for (const coluna of await montarQuadro(db, await escopoPadraoTeste(db))) expect(coluna.total, coluna.titulo).toBe(0);
    expect((await buscarDevolucoes(db, await escopoPadraoTeste(db), {})).total).toBe(0);
    expect((await buscarDevolucoes(db, await escopoPadraoTeste(db), { rastreio: 'FULLSEP' })).total).toBe(0);
  });

  it('a lista traz as retiradas da mais nova para a mais velha, com o total de itens e quem recebeu', async () => {
    const a = await criarRetirada(db, 'FULLL1', operador, await empresaPadraoTeste(db));
    await biparProduto(db, a.id, '1', 'Um', operador);
    await biparProduto(db, a.id, '1', null, operador);
    await biparProduto(db, a.id, '2', 'Dois', operador);
    await criarRetirada(db, 'FULLL2', operador, await empresaPadraoTeste(db));
    const { retiradas, total } = await listarRetiradas(db, await escopoPadraoTeste(db), { pagina: 1 });
    expect(total).toBe(2);
    expect(retiradas.map((x) => [x.codigo, x.codigoEtiqueta, x.situacao, x.totalItens, x.recebidaPorNome])).toEqual([
      ['RF-000002', 'FULLL2', 'ABERTA', 0, operador.nome],
      ['RF-000001', 'FULLL1', 'ABERTA', 3, operador.nome],
    ]);
  });
});

describe('etiqueta amarela: devolução do ML no meio da retirada (extra, emenda E27)', () => {
  async function devolucaoML(pedido: string) {
    return criarDevolucaoTeste(db, operador, { canal: 'MERCADO_LIVRE', pedido });
  }
  async function statusDe(id: string) {
    const [linha] = await db.select({ status: devolucoes.status }).from(devolucoes).where(eq(devolucoes.id, id));
    return linha.status;
  }

  it('procura pelo número do pedido: mostra as que esperam o pacote, sem registrar nada', async () => {
    const r = await criarRetirada(db, 'FULL-AMARELA-1', operador, await empresaPadraoTeste(db));
    const d = await devolucaoML('2000044440000001');
    expect(await procurarPelaEtiquetaAmarela(db, r.id, '000044440000001', operador)).toEqual({
      tipo: 'escolher',
      codigoLido: '000044440000001',
      ids: [d.id],
      codigos: [d.codigo],
      codigosDoPedido: [d.codigo],
      achadaPor: 'PEDIDO_ML',
    });
    expect(await statusDe(d.id)).toBe('PENDENTE_CHEGADA');
    expect(await procurarPelaEtiquetaAmarela(db, r.id, '2000044449999999', operador)).toEqual({ tipo: 'nao_encontrada', rastreio: '2000044449999999' });
  });

  it('"Dar chegada nesta devolução": registra a chegada com o código da retirada no histórico, e o produto não entra nos itens', async () => {
    const r = await criarRetirada(db, 'FULL-AMARELA-2', operador, await empresaPadraoTeste(db));
    const d = await devolucaoML('2000044440000002');
    await db.update(devolucoes).set({ status: 'NO_CD_MARKETPLACE' }).where(eq(devolucoes.id, d.id));
    const agora = new Date('2026-11-24T13:00:00Z');
    expect(await darChegadaPelaEtiquetaAmarela(db, r.id, { devolucaoId: d.id, codigoLido: '2000044440000002' }, operador, agora)).toEqual({
      tipo: 'recebidas',
      codigos: [d.codigo],
      em: agora,
      achadaPor: 'PEDIDO_ML',
      doArmazemML: [d.codigo],
    });
    expect(await statusDe(d.id)).toBe('AGUARDANDO_CONFERENCIA');
    const recebida = (await listarEventos(db, 'devolucao', d.id)).at(-1);
    expect(recebida).toMatchObject({
      acao: 'recebida',
      de: 'NO_CD_MARKETPLACE',
      para: 'AGUARDANDO_CONFERENCIA',
      dados: { codigoLido: '2000044440000002', achadaPor: 'PEDIDO_ML', voltouDoArmazemML: true, retiradaFull: r.codigo },
    });
    // Não é estoque: nenhum item na retirada e nenhum evento novo nela.
    expect(await itensDe(r.id)).toEqual([]);
    expect((await listarEventos(db, 'retirada_full', r.id)).map((e) => e.acao)).toEqual(['retirada_full_criada']);
  });

  it('os produtos sem etiqueta amarela continuam pelo EAN, como estoque', async () => {
    const r = await criarRetirada(db, 'FULL-AMARELA-3', operador, await empresaPadraoTeste(db));
    await criarProdutoTeste(db, { sku: 'SKU-AMARELA', ean: '7891000012345' });
    const d = await devolucaoML('2000044440000003');
    await darChegadaPelaEtiquetaAmarela(db, r.id, { devolucaoId: d.id, codigoLido: '2000044440000003' }, operador);
    await biparProduto(db, r.id, '7891000012345', null, operador);
    expect((await itensDe(r.id)).map((i) => [i.eanLido, i.quantidade])).toEqual([['7891000012345', 1]]);
  });

  it('dois toques ao mesmo tempo: só um registra; cancelada fica bloqueada', async () => {
    const r = await criarRetirada(db, 'FULL-AMARELA-4', operador, await empresaPadraoTeste(db));
    const outro = await criarUsuarioDaEmpresa(db, 'OPERADOR', await empresaPadraoTeste(db));
    const d = await devolucaoML('2000044440000004');
    const resultados = await Promise.all([
      darChegadaPelaEtiquetaAmarela(db, r.id, { devolucaoId: d.id, codigoLido: '2000044440000004' }, operador),
      darChegadaPelaEtiquetaAmarela(db, r.id, { devolucaoId: d.id, codigoLido: '2000044440000004' }, outro),
    ]);
    expect(resultados.map((x) => x.tipo).sort()).toEqual(['ja_recebida', 'recebidas']);
    expect((await listarEventos(db, 'devolucao', d.id)).filter((e) => e.acao === 'recebida')).toHaveLength(1);

    const c = await devolucaoML('2000044440000005');
    await db.update(devolucoes).set({ status: 'CANCELADA' }).where(eq(devolucoes.id, c.id));
    expect(await darChegadaPelaEtiquetaAmarela(db, r.id, { devolucaoId: c.id, codigoLido: '2000044440000005' }, operador)).toMatchObject({
      tipo: 'bloqueada',
      status: 'CANCELADA',
    });
    expect(await statusDe(c.id)).toBe('CANCELADA');
  });

  it('retirada já conferida, inexistente, ou o perfil Fiscal: recusa, sem registrar a chegada', async () => {
    const r = await criarRetirada(db, 'FULL-AMARELA-5', operador, await empresaPadraoTeste(db));
    const d = await devolucaoML('2000044440000006');
    await db.update(retiradasFull).set({ situacao: 'CONFERIDA', concluidaEm: new Date() }).where(eq(retiradasFull.id, r.id));
    await expect(darChegadaPelaEtiquetaAmarela(db, r.id, { devolucaoId: d.id, codigoLido: '2000044440000006' }, operador)).rejects.toThrow(
      new ErroRetirada('Esta retirada já foi conferida.'),
    );
    await expect(procurarPelaEtiquetaAmarela(db, r.id, '2000044440000006', operador)).rejects.toThrow(new ErroRetirada('Esta retirada já foi conferida.'));
    await expect(darChegadaPelaEtiquetaAmarela(db, randomUUID(), { devolucaoId: d.id, codigoLido: '2000044440000006' }, operador)).rejects.toThrow(
      new ErroRetirada('Retirada não encontrada.'),
    );
    const fiscal = await criarUsuarioTeste(db, 'FISCAL');
    await expect(darChegadaPelaEtiquetaAmarela(db, r.id, { devolucaoId: d.id, codigoLido: '2000044440000006' }, fiscal)).rejects.toThrow(
      new ErroRetirada('Seu perfil não pode registrar retiradas do Full.'),
    );
    expect(await statusDe(d.id)).toBe('PENDENTE_CHEGADA');
  });

  it('(decisão do usuário de 24/11) só com chegadas pela etiqueta amarela, sem item bipado, a retirada conclui; a de outra retirada não conta', async () => {
    const r = await criarRetirada(db, 'FULL-AMARELA-6', operador, await empresaPadraoTeste(db));
    const outra = await criarRetirada(db, 'FULL-AMARELA-7', operador, await empresaPadraoTeste(db));
    await enviarFoto(r.id);
    await enviarFoto(outra.id);
    const d = await devolucaoML('2000044440000007');
    await darChegadaPelaEtiquetaAmarela(db, outra.id, { devolucaoId: d.id, codigoLido: '2000044440000007' }, operador);
    // A chegada foi dada pela outra retirada: esta continua sem item e sem etiqueta amarela.
    await expect(concluirRetirada(db, r.id, operador)).rejects.toThrow('Bipe pelo menos 1 produto.');
    expect((await obterRetirada(db, r.codigo))?.chegadasEtiquetaAmarela).toBe(0);
    expect((await obterRetirada(db, outra.codigo))?.chegadasEtiquetaAmarela).toBe(1);

    const agora = new Date('2026-11-24T14:00:00Z');
    await concluirRetirada(db, outra.id, operador, agora);
    const [linha] = await db.select().from(retiradasFull).where(eq(retiradasFull.id, outra.id));
    expect(linha).toMatchObject({ situacao: 'CONFERIDA', concluidaEm: agora });
    // A entrada de estoque continua só com os itens bipados: nenhum.
    expect(await itensDe(outra.id)).toEqual([]);
    // Uma chegada pela etiqueta que não registrou nada (já tinha chegado) não conta.
    const e = await devolucaoML('2000044440000008');
    await darChegadaPelaEtiquetaAmarela(db, r.id, { devolucaoId: e.id, codigoLido: '2000044440000008' }, operador);
    expect((await obterRetirada(db, r.codigo))?.chegadasEtiquetaAmarela).toBe(1);
    await darChegadaPelaEtiquetaAmarela(db, r.id, { devolucaoId: e.id, codigoLido: '2000044440000008' }, operador);
    expect((await obterRetirada(db, r.codigo))?.chegadasEtiquetaAmarela).toBe(1);
    await concluirRetirada(db, r.id, operador);
  });
});

// (extra) Bipar pelo EAN ou pelo SKU na Retirada do Full: o mesmo campo; o SKU só vale se achar no cadastro.
describe('biparProduto pelo SKU', () => {
  it('SKU do cadastro (maiúsculas trocadas, espaços nas pontas) cria e soma o item; o evento guarda o código usado', async () => {
    const produtoId = await criarProdutoTeste(db, { sku: 'CABO-02', ean: '7891000000014', descricao: 'Cabo USB-C' });
    const r = await criarRetirada(db, 'FULLSKU', operador, await empresaPadraoTeste(db));
    expect(await biparProduto(db, r.id, '  cabo-02 ', null, operador)).toMatchObject({ tipo: 'somado' });
    await biparProduto(db, r.id, '7891000000014', null, operador); // pelo EAN: soma no mesmo item
    await biparProduto(db, r.id, 'CABO-02', null, operador);
    const itens = await itensDe(r.id);
    expect(itens).toHaveLength(1);
    // O SKU não é um EAN: o item criado pelo SKU não guarda "EAN lido" (a planilha mostra o EAN do cadastro).
    expect(itens[0]).toMatchObject({ produtoId, quantidade: 3, eanLido: null });
    // A tela mostra o EAN do cadastro no lugar do "EAN —".
    expect((await listarItensRetirada(db, r.id)).map((i) => i.eanLido)).toEqual(['7891000000014']);
    const eventos = await listarEventos(db, 'retirada_full', r.id);
    const incluido = eventos.find((e) => e.acao === 'retirada_full_item_incluido');
    expect(incluido?.dados).toMatchObject({ produtoId, codigoUsado: 'SKU', codigo: 'CABO-02' });
    const somas = eventos.filter((e) => e.acao === 'retirada_full_quantidade_alterada').map((e) => e.dados?.codigoUsado);
    expect(somas).toEqual(['EAN', 'SKU']);
  });

  it('a leitura por EAN grava codigoUsado EAN e continua igual (EAN do cadastro e sem cadastro)', async () => {
    await criarProdutoTeste(db, { sku: 'CABO-02', ean: '7891000000014', descricao: 'Cabo USB-C' });
    const r = await criarRetirada(db, 'FULLEAN', operador, await empresaPadraoTeste(db));
    await biparProduto(db, r.id, '7891000000014', null, operador);
    await biparProduto(db, r.id, '555', 'Sem cadastro', operador);
    const incluidos = (await listarEventos(db, 'retirada_full', r.id)).filter((e) => e.acao === 'retirada_full_item_incluido');
    expect(incluidos.map((e) => e.dados)).toEqual([
      expect.objectContaining({ ean: '7891000000014', codigoUsado: 'EAN' }),
      expect.objectContaining({ ean: '555', codigoUsado: 'EAN', descricao: 'Sem cadastro' }),
    ]);
    expect((await itensDe(r.id)).map((i) => i.eanLido).sort()).toEqual(['555', '7891000000014']);
  });

  it('texto que é o EAN de um produto e o SKU de outro vale como EAN', async () => {
    const cabo = await criarProdutoTeste(db, { sku: 'CABO-02', ean: '7891000000014', descricao: 'Cabo USB-C' });
    await criarProdutoTeste(db, { sku: '7891000000014', ean: null, descricao: 'SKU igual ao EAN' });
    const r = await criarRetirada(db, 'FULLAMB', operador, await empresaPadraoTeste(db));
    await biparProduto(db, r.id, '7891000000014', null, operador);
    expect((await itensDe(r.id)).map((i) => i.produtoId)).toEqual([cabo]);
  });

  it('EAN desconhecido (só dígitos): igual a hoje, pede a descrição; texto que não é EAN nem SKU de ninguém é recusado e não vira item; vazio, recusado', async () => {
    const r = await criarRetirada(db, 'FULLNADA', operador, await empresaPadraoTeste(db));
    expect(await biparProduto(db, r.id, '7890000000009', null, operador)).toEqual({ tipo: 'pedir_descricao', ean: '7890000000009' });
    await expect(biparProduto(db, r.id, 'NAO-EXISTE', null, operador)).rejects.toThrow(new ErroRetirada('Não achamos este código como EAN nem como SKU.'));
    await expect(biparProduto(db, r.id, 'NAO-EXISTE', 'Capa', operador)).rejects.toThrow('Não achamos este código como EAN nem como SKU.');
    await expect(biparProduto(db, r.id, '   ', null, operador)).rejects.toThrow('Leia ou digite o código de barras (até 50 caracteres).');
    expect(await itensDe(r.id)).toHaveLength(0);
  });

  it('o SKU casa com mais de um produto: devolve a lista e não cria nada; a escolha é conferida de novo no servidor', async () => {
    const [a, b] = await db
      .insert(produtos)
      .values([
        { sku: 'dup-1', descricao: 'Minúsculo' },
        { sku: 'DUP-1', descricao: 'Maiúsculo' },
      ])
      .returning({ id: produtos.id });
    const outro = await criarProdutoTeste(db, { sku: 'OUTRO-9', descricao: 'Outro' });
    const r = await criarRetirada(db, 'FULLDUP', operador, await empresaPadraoTeste(db));
    const lista = await biparProduto(db, r.id, 'Dup-1', null, operador);
    expect(lista.tipo).toBe('escolher');
    if (lista.tipo !== 'escolher') return;
    expect(lista.candidatos.map((c) => c.id).sort()).toEqual([a.id, b.id].sort());
    expect(await itensDe(r.id)).toHaveLength(0);

    await expect(biparProduto(db, r.id, 'Dup-1', null, operador, outro)).rejects.toThrow(new ErroRetirada('Escolha um dos produtos da lista.'));
    expect(await itensDe(r.id)).toHaveLength(0);

    expect(await biparProduto(db, r.id, 'Dup-1', null, operador, b.id)).toMatchObject({ tipo: 'somado' });
    expect((await itensDe(r.id)).map((i) => [i.produtoId, i.quantidade])).toEqual([[b.id, 1]]);
  });
});
