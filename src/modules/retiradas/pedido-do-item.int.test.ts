import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { itensRetiradaFull, reclamacoesMl, retiradasFull } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { definirFilaParaTestes, FilaMemoria } from '@/modules/fila/fila';
import { listarEventos } from '@/modules/historico/eventos';
import { MENSAGEM_NAO_E_PEDIDO } from './empresa-da-sacola';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarEmpresaTeste, criarUsuarioDaEmpresa, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { contasFalsasTeste } from '../../../tests/helpers/fabricas-bitbrain';
import { criarRetiradaTeste, criarRetiradaV2 } from '../../../tests/helpers/fabricas-retiradas';
import { usarModoBitbrain } from '../../../tests/helpers/modo-bitbrain';
import { motivosDosItensDaRetirada } from './motivo-do-pedido';
import { corrigirPedidoDoItem } from './pedido-gestor';
import { informarPedidoDoItem, juntarItem, MENSAGEM_FLUXO_ANTIGO, separarItem } from './retiradas';

/**
 * (extra, 14/12) O pedido da etiqueta amarela no item da Retirada do Full (fluxo 2) e o "Motivo do cliente" achado por ele,
 * só da empresa da retirada.
 */

const { db, sql } = criarDbTeste();
const AGORA = new Date('2026-12-14T15:00:00Z');
const P1 = '2000008003035430';
const P2 = '2000019276477104';
const TRIAGE = '1000123456789';
const CONTA = 'loja-falsa-1';

let empresa: string;
let operador: UsuarioSessao;

beforeEach(async () => {
  await limparTabelas(sql);
  definirFilaParaTestes(new FilaMemoria());
  usarModoBitbrain();
  await contasFalsasTeste(db, { recebe: [CONTA] });
  empresa = await criarEmpresaTeste(db, { nome: 'Loja Um', contaBitbrain: CONTA });
  operador = await criarUsuarioDaEmpresa(db, 'OPERADOR', empresa);
});
afterEach(() => {
  vi.unstubAllEnvs();
});
afterAll(async () => {
  await sql.end();
});

async function pedidoDe(itemId: string): Promise<string | null> {
  const [i] = await db.select({ p: itensRetiradaFull.pedidoMl }).from(itensRetiradaFull).where(eq(itensRetiradaFull.id, itemId));
  return i?.p ?? null;
}

async function mensagem(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error('esperava um erro');
}

describe('informarPedidoDoItem', () => {
  it('grava o pedido (sem "#" e espaços), registra no histórico, não repete o igual, troca e tira', async () => {
    const r = await criarRetiradaV2(db, operador, { empresaId: empresa });
    const item = r.itens[0];
    expect(await informarPedidoDoItem(db, { retiradaId: r.id, itemId: item, pedido: ` #${P1} ` }, operador, AGORA)).toBe(true);
    expect(await pedidoDe(item)).toBe(P1);
    expect(await informarPedidoDoItem(db, { retiradaId: r.id, itemId: item, pedido: P1 }, operador, AGORA)).toBe(false);
    expect(await informarPedidoDoItem(db, { retiradaId: r.id, itemId: item, pedido: P2 }, operador, AGORA)).toBe(true);
    expect(await informarPedidoDoItem(db, { retiradaId: r.id, itemId: item, pedido: '' }, operador, AGORA)).toBe(true);
    expect(await pedidoDe(item)).toBeNull();
    const eventos = (await listarEventos(db, 'retirada_full', r.id)).filter((e) => e.acao === 'retirada_full_pedido_ml_alterado');
    expect(eventos.map((e) => e.dados)).toEqual([
      { itemId: item, antes: null, depois: P1 },
      { itemId: item, antes: P1, depois: P2 },
      { itemId: item, antes: P2, depois: null },
    ]);
  });

  it('recusa o número do triage (o do QR) com a mensagem da etiqueta amarela; o banco recusa formato errado', async () => {
    const r = await criarRetiradaV2(db, operador, { empresaId: empresa });
    expect(await mensagem(informarPedidoDoItem(db, { retiradaId: r.id, itemId: r.itens[0], pedido: TRIAGE }, operador))).toBe(MENSAGEM_NAO_E_PEDIDO);
    expect(await pedidoDe(r.itens[0])).toBeNull();
    await expect(db.update(itensRetiradaFull).set({ pedidoMl: TRIAGE }).where(eq(itensRetiradaFull.id, r.itens[0]))).rejects.toThrow();
  });

  it('só na retirada Aberta do fluxo 2, só quem opera, só o item da retirada', async () => {
    const enviada = await criarRetiradaV2(db, operador, { empresaId: empresa, situacao: 'AGUARDANDO_ANALISE' });
    expect(await mensagem(informarPedidoDoItem(db, { retiradaId: enviada.id, itemId: enviada.itens[0], pedido: P1 }, operador))).toMatch(/enviada para o Gestor/);
    const antiga = await criarRetiradaTeste(db, operador, { empresaId: empresa, itens: [{ quantidade: 1, descricao: 'Fone' }] });
    const [itemAntigo] = await db.select({ id: itensRetiradaFull.id }).from(itensRetiradaFull).where(eq(itensRetiradaFull.retiradaId, antiga.id));
    expect(await mensagem(informarPedidoDoItem(db, { retiradaId: antiga.id, itemId: itemAntigo.id, pedido: P1 }, operador))).toBe(MENSAGEM_FLUXO_ANTIGO);
    const aberta = await criarRetiradaV2(db, operador, { empresaId: empresa });
    expect(await mensagem(informarPedidoDoItem(db, { retiradaId: aberta.id, itemId: enviada.itens[0], pedido: P1 }, operador))).toBe('Item não encontrado nesta retirada.');
    const fiscal = await criarUsuarioTeste(db, 'FISCAL');
    expect(await mensagem(informarPedidoDoItem(db, { retiradaId: aberta.id, itemId: aberta.itens[0], pedido: P1 }, fiscal))).toBe('Seu perfil não pode registrar retiradas do Full.');
  });

  it('juntar guarda o pedido de uma das linhas; separar deixa a linha nova sem pedido', async () => {
    const r = await criarRetiradaV2(db, operador, {
      empresaId: empresa,
      itens: [
        { descricao: 'Fone', eanLido: '789123', quantidade: 2 },
        { descricao: 'Fone', eanLido: '789123', quantidade: 1 },
      ],
    });
    const [fica, sai] = r.itens;
    await informarPedidoDoItem(db, { retiradaId: r.id, itemId: sai, pedido: P1 }, operador);
    await juntarItem(db, r.id, sai, operador);
    expect(await pedidoDe(fica)).toBe(P1);
    const { novoItemId } = await separarItem(db, r.id, fica, { quantidade: 1 }, operador);
    expect(await pedidoDe(novoItemId)).toBeNull();
    expect(await pedidoDe(fica)).toBe(P1);
  });
});

describe('motivosDosItensDaRetirada', () => {
  it('o item com pedido mostra a reclamação da conta da empresa; a de outra conta não; sem achar, diz se a busca ainda está terminando', async () => {
    const r = await criarRetiradaV2(db, operador, { empresaId: empresa });
    const [com, sem] = r.itens;
    await informarPedidoDoItem(db, { retiradaId: r.id, itemId: com, pedido: P1 }, operador);
    await informarPedidoDoItem(db, { retiradaId: r.id, itemId: sem, pedido: P2 }, operador);
    await db.insert(reclamacoesMl).values([
      { claimId: 'C1', conta: CONTA, pedidoId: P1, pedidoLidoEm: AGORA, sincronizadaEm: AGORA, motivoId: 'PDD9949', mensagensComprador: [{ texto: 'Não liga.', enviadaEm: null }] },
      { claimId: 'C2', conta: 'loja-falsa-2', pedidoId: P2, pedidoLidoEm: AGORA, sincronizadaEm: AGORA, motivoId: 'PDD0001' },
      { claimId: 'C3', conta: CONTA, sincronizadaEm: AGORA },
    ]);
    const motivos = await motivosDosItensDaRetirada(db, operador, r.id);
    expect(motivos[com]).toEqual({ tipo: 'achado', pedido: P1, motivo: { motivoReclamacao: 'PDD9949', motivoAnotado: null, mensagens: [{ texto: 'Não liga.', enviadaEm: null, papel: 'comprador' }], chatPosVenda: [] } });
    expect(motivos[sem]).toEqual({ tipo: 'nao_achado', pedido: P2, buscando: true });

    await db.update(reclamacoesMl).set({ pedidoLidoEm: AGORA }).where(eq(reclamacoesMl.claimId, 'C3'));
    expect((await motivosDosItensDaRetirada(db, operador, r.id))[sem]).toEqual({ tipo: 'nao_achado', pedido: P2, buscando: false });
  });

  it('a retirada sem pedido não lê nada; o Operador de outra empresa não vê', async () => {
    const r = await criarRetiradaV2(db, operador, { empresaId: empresa });
    expect(await motivosDosItensDaRetirada(db, operador, r.id)).toEqual({});
    const outra = await criarEmpresaTeste(db, { nome: 'Loja Dois' });
    const intruso = await criarUsuarioDaEmpresa(db, 'OPERADOR', outra);
    await expect(motivosDosItensDaRetirada(db, intruso, r.id)).rejects.toThrow();
  });
});

describe('corrigirPedidoDoItem (o Gestor, qualquer situação; extra, 14/12)', () => {
  it('depois da decisão (Aguardando guardar) e na Conferida: grava, registra quem mudou e a situação, e o quadro aparece', async () => {
    const gestor = await criarUsuarioTeste(db, 'GESTOR');
    const r = await criarRetiradaV2(db, operador, { empresaId: empresa, situacao: 'AGUARDANDO_GUARDAR', gestor });
    const item = r.itens[0];
    // O Operador não muda mais (a retirada saiu de Aberta).
    expect(await mensagem(informarPedidoDoItem(db, { retiradaId: r.id, itemId: item, pedido: P1 }, operador))).toMatch(/enviada para o Gestor/);
    expect(await mensagem(corrigirPedidoDoItem(db, { retiradaId: r.id, itemId: item, pedido: P1 }, operador))).toBe(
      'Só o Gestor muda o pedido do item depois que a retirada sai de Aberta.',
    );
    expect(await corrigirPedidoDoItem(db, { retiradaId: r.id, itemId: item, pedido: ` #${P1}` }, gestor, AGORA)).toBe(true);
    expect(await pedidoDe(item)).toBe(P1);
    expect(await corrigirPedidoDoItem(db, { retiradaId: r.id, itemId: item, pedido: P1 }, gestor, AGORA)).toBe(false);
    await db.insert(reclamacoesMl).values({ claimId: 'CG', conta: CONTA, pedidoId: P1, pedidoLidoEm: AGORA, sincronizadaEm: AGORA, motivoId: 'PDD9949' });
    expect((await motivosDosItensDaRetirada(db, gestor, r.id))[item]).toMatchObject({ tipo: 'achado', pedido: P1 });

    const conferida = await criarRetiradaV2(db, operador, { empresaId: empresa, situacao: 'CONFERIDA', gestor });
    expect(await corrigirPedidoDoItem(db, { retiradaId: conferida.id, itemId: conferida.itens[0], pedido: P2 }, gestor, AGORA)).toBe(true);
    expect(await corrigirPedidoDoItem(db, { retiradaId: conferida.id, itemId: conferida.itens[0], pedido: null }, gestor, AGORA)).toBe(true);
    const eventos = (await listarEventos(db, 'retirada_full', conferida.id)).filter((e) => e.acao === 'retirada_full_pedido_ml_alterado');
    expect(eventos.map((e) => [e.dados, e.usuarioNome])).toEqual([
      [{ itemId: conferida.itens[0], antes: null, depois: P2, situacao: 'CONFERIDA' }, gestor.nome],
      [{ itemId: conferida.itens[0], antes: P2, depois: null, situacao: 'CONFERIDA' }, gestor.nome],
    ]);
    // A decisão e a situação não mudam.
    const [depois] = await db.select({ situacao: retiradasFull.situacao, dadosVersao: retiradasFull.dadosVersao }).from(retiradasFull).where(eq(retiradasFull.id, r.id));
    expect(depois.situacao).toBe('AGUARDANDO_GUARDAR');
  });

  it('mesma validação; recusa a apagada, o fluxo antigo e o item de outra retirada', async () => {
    const gestor = await criarUsuarioTeste(db, 'GESTOR');
    const r = await criarRetiradaV2(db, operador, { empresaId: empresa, situacao: 'AGUARDANDO_ANALISE' });
    expect(await mensagem(corrigirPedidoDoItem(db, { retiradaId: r.id, itemId: r.itens[0], pedido: TRIAGE }, gestor))).toBe(MENSAGEM_NAO_E_PEDIDO);
    const outra = await criarRetiradaV2(db, operador, { empresaId: empresa });
    expect(await mensagem(corrigirPedidoDoItem(db, { retiradaId: r.id, itemId: outra.itens[0], pedido: P1 }, gestor))).toBe('Item não encontrado nesta retirada.');
    const antiga = await criarRetiradaTeste(db, operador, { empresaId: empresa, itens: [{ quantidade: 1, descricao: 'Fone' }], concluidaEm: AGORA });
    const [itemAntigo] = await db.select({ id: itensRetiradaFull.id }).from(itensRetiradaFull).where(eq(itensRetiradaFull.retiradaId, antiga.id));
    expect(await mensagem(corrigirPedidoDoItem(db, { retiradaId: antiga.id, itemId: itemAntigo.id, pedido: P1 }, gestor))).toBe(
      'O pedido da etiqueta amarela do item é só do fluxo novo da retirada.',
    );
    await db.update(retiradasFull).set({ apagadaEm: AGORA, apagadaPor: gestor.id }).where(eq(retiradasFull.id, r.id));
    expect(await mensagem(corrigirPedidoDoItem(db, { retiradaId: r.id, itemId: r.itens[0], pedido: P1 }, gestor))).toBe(
      'Esta retirada está apagada: restaure-a antes de mudar o pedido do item.',
    );
    expect(await pedidoDe(r.itens[0])).toBeNull();
  });
});
