import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { evidencias, itensRetiradaFull, retiradasFull } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { listarEventos } from '@/modules/historico/eventos';
import { listarVoltaAoArmazem, resumirVoltaAoArmazem } from '@/modules/volta-armazem/consulta';
import { escopoPadraoTeste } from '../../../tests/apoio-e34e/escopo';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarUsuarioDaEmpresa, criarUsuarioTeste, empresaPadraoTeste } from '../../../tests/helpers/fabricas';
import { criarRetiradaTeste } from '../../../tests/helpers/fabricas-retiradas';
import { listarItensRetirada, listarProblemasDeRetiradas, obterRetirada } from './consultas';
import { apagarRetirada, reabrirRetirada, trocarDestinoItemRetirada } from './correcoes';
import { biparProduto, concluirRetirada, criarRetirada, decidirDestinoItem, dividirItem, juntarItem } from './retiradas';

// (E35, §17.4) Testes do fluxo 1 (decidir o destino e concluir): a retirada criada pelo serviço nasce no 1 qualquer que seja a
// chave FLUXO_DAS_RETIRADAS do ambiente. O fluxo novo: processo-v2.int.test.ts.
vi.mock('@/modules/retiradas/dominio', async (original) => ({ ...(await original<typeof import('@/modules/retiradas/dominio')>()), FLUXO_DAS_RETIRADAS: 1 }));

/**
 * (extra, E30) O Operador decide Estoque Bom ou Estoque Problema para cada item da retirada do Full; só o Bom entra na
 * planilha Volta ao armazém; o Gestor troca o destino depois de conferida; as retiradas antigas continuam como estavam.
 */
const { db, sql } = criarDbTeste();
const DIA_16 = new Date('2026-11-16T17:00:00Z');
const DIA_18 = new Date('2026-11-18T17:00:00Z');
const D16 = { de: '2026-11-16', ate: '2026-11-16' };
const D18 = { de: '2026-11-18', ate: '2026-11-18' };

let operador: UsuarioSessao;
let gestor: UsuarioSessao;
let fiscal: UsuarioSessao;

beforeEach(async () => {
  await limparTabelas(sql);
  // (extra, E35, D18) As escritas da retirada conferem a empresa: o Operador precisa estar ligado a ela.
  operador = await criarUsuarioDaEmpresa(db, 'OPERADOR', await empresaPadraoTeste(db));
  gestor = await criarUsuarioTeste(db, 'GESTOR');
  fiscal = await criarUsuarioTeste(db, 'FISCAL');
});
afterAll(() => sql.end());

async function fotoDaEtiqueta(retiradaId: string) {
  await db.insert(evidencias).values({
    retiradaId,
    tipo: 'FOTO_1_ETIQUETA',
    tipoConteudo: 'image/jpeg',
    caminho: `retiradas/${retiradaId}/etiqueta.jpg`,
    provedor: 'disco',
    tamanhoOriginal: 10,
    tamanho: 10,
    sha256Original: 'a'.repeat(64),
    sha256Final: 'a'.repeat(64),
    situacaoProcessamento: 'PRONTA',
    idCliente: randomUUID(),
    processadoEm: DIA_16,
  });
}

async function itens(retiradaId: string) {
  return db.select().from(itensRetiradaFull).where(eq(itensRetiradaFull.retiradaId, retiradaId)).orderBy(itensRetiradaFull.criadoEm, itensRetiradaFull.id);
}
const descricoes = async (p: { de: string; ate: string }) => (await listarVoltaAoArmazem(db, await escopoPadraoTeste(db), p)).map((l) => l.descricao).sort();

/** Retirada Aberta com dois itens bipados (Fone, Cabo) e a foto da etiqueta, pelo serviço. */
async function retiradaComDoisItens() {
  const r = await criarRetirada(db, `FULL-${randomUUID().slice(0, 8)}`, operador, await empresaPadraoTeste(db));
  await fotoDaEtiqueta(r.id);
  await biparProduto(db, r.id, '111', 'Fone', operador);
  await biparProduto(db, r.id, '222', 'Cabo', operador);
  const [fone, cabo] = await itens(r.id);
  return { ...r, fone, cabo };
}

describe('decidirDestinoItem (Operador)', () => {
  it('o item novo nasce sem destino ("não decidido")', async () => {
    const r = await retiradaComDoisItens();
    expect([r.fone.destino, r.cabo.destino]).toEqual([null, null]);
    expect((await listarItensRetirada(db, r.id)).map((i) => i.destino)).toEqual([null, null]);
  });

  it('grava Bom e Problema (com motivo e observação) e o histórico diz quem decidiu e quando', async () => {
    const r = await retiradaComDoisItens();
    const quando = new Date('2026-11-30T12:00:00Z');
    await decidirDestinoItem(db, r.id, r.fone.id, { destino: 'BOM', motivo: 'AVARIADO' }, operador, quando);
    await decidirDestinoItem(db, r.id, r.cabo.id, { destino: 'PROBLEMA', motivo: 'AVARIADO', observacao: '  caixa rasgada ' }, operador, quando);
    const [fone, cabo] = await itens(r.id);
    expect(fone).toMatchObject({ destino: 'BOM', motivo: null, observacao: null });
    expect(cabo).toMatchObject({ destino: 'PROBLEMA', motivo: 'AVARIADO', observacao: 'caixa rasgada' });
    const eventos = (await listarEventos(db, 'retirada_full', r.id)).filter((e) => e.acao === 'retirada_full_destino_decidido');
    expect(eventos).toHaveLength(2);
    expect(eventos[1]).toMatchObject({
      de: null,
      para: 'Estoque Problema',
      usuarioNome: operador.nome,
      dados: { itemId: cabo.id, depois: { destino: 'PROBLEMA', motivo: 'AVARIADO', observacao: 'caixa rasgada' } },
    });
    expect(eventos[1].em).toEqual(quando);
  });

  it('Problema sem motivo (ou com Ausente), destino inválido e observação longa são recusados', async () => {
    const r = await retiradaComDoisItens();
    await expect(decidirDestinoItem(db, r.id, r.fone.id, { destino: 'PROBLEMA' }, operador)).rejects.toThrow('Escolha o motivo do Estoque Problema.');
    await expect(decidirDestinoItem(db, r.id, r.fone.id, { destino: 'PROBLEMA', motivo: 'AUSENTE' }, operador)).rejects.toThrow('Escolha o motivo do Estoque Problema.');
    await expect(decidirDestinoItem(db, r.id, r.fone.id, { destino: 'NADA' }, operador)).rejects.toThrow('Escolha Estoque Bom ou Estoque Problema.');
    await expect(decidirDestinoItem(db, r.id, r.fone.id, { destino: 'BOM', observacao: 'x'.repeat(501) }, operador)).rejects.toThrow('até 500');
    expect((await itens(r.id))[0].destino).toBeNull();
  });

  it('só quem opera decide; o item é da retirada; depois de conferida, não muda por aqui', async () => {
    const r = await retiradaComDoisItens();
    await expect(decidirDestinoItem(db, r.id, r.fone.id, { destino: 'BOM' }, fiscal)).rejects.toThrow('Seu perfil não pode');
    const outra = await retiradaComDoisItens();
    await expect(decidirDestinoItem(db, r.id, outra.fone.id, { destino: 'BOM' }, operador)).rejects.toThrow('Item não encontrado nesta retirada.');
    await expect(decidirDestinoItem(db, r.id, 'nao-e-uuid', { destino: 'BOM' }, operador)).rejects.toThrow('Item não encontrado nesta retirada.');
    for (const i of [r.fone, r.cabo]) await decidirDestinoItem(db, r.id, i.id, { destino: 'BOM' }, operador);
    await concluirRetirada(db, r.id, operador);
    await expect(decidirDestinoItem(db, r.id, r.fone.id, { destino: 'PROBLEMA', motivo: 'USADO' }, operador)).rejects.toThrow('já foi conferida');
  });

  it('mudar só a observação grava sem novo evento; repetir a mesma escolha não faz nada', async () => {
    const r = await retiradaComDoisItens();
    await decidirDestinoItem(db, r.id, r.fone.id, { destino: 'BOM' }, operador);
    await decidirDestinoItem(db, r.id, r.fone.id, { destino: 'BOM', observacao: 'confirmado' }, operador);
    await decidirDestinoItem(db, r.id, r.fone.id, { destino: 'BOM', observacao: 'confirmado' }, operador);
    expect((await itens(r.id))[0].observacao).toBe('confirmado');
    expect((await listarEventos(db, 'retirada_full', r.id)).filter((e) => e.acao === 'retirada_full_destino_decidido')).toHaveLength(1);
  });

  it('trocar de Problema para Bom limpa o motivo', async () => {
    const r = await retiradaComDoisItens();
    await decidirDestinoItem(db, r.id, r.fone.id, { destino: 'PROBLEMA', motivo: 'USADO' }, operador);
    await decidirDestinoItem(db, r.id, r.fone.id, { destino: 'BOM' }, operador);
    expect((await itens(r.id))[0]).toMatchObject({ destino: 'BOM', motivo: null });
  });
});

describe('concluirRetirada com o destino (E30)', () => {
  it('exige todos os itens decididos e diz quantos faltam', async () => {
    const r = await retiradaComDoisItens();
    await expect(concluirRetirada(db, r.id, operador)).rejects.toThrow('Escolha o destino dos 2 itens que faltam: Estoque Bom ou Estoque Problema.');
    await decidirDestinoItem(db, r.id, r.fone.id, { destino: 'BOM' }, operador);
    await expect(concluirRetirada(db, r.id, operador)).rejects.toThrow('Escolha o destino do item que falta');
    await decidirDestinoItem(db, r.id, r.cabo.id, { destino: 'PROBLEMA', motivo: 'COM_DEFEITO' }, operador);
    await concluirRetirada(db, r.id, operador, DIA_16);
    expect((await obterRetirada(db, r.codigo))?.situacao).toBe('CONFERIDA');
  });

  it('só o item Bom ganha a data da planilha; o Problema fica sem data e fora da planilha', async () => {
    const r = await retiradaComDoisItens();
    await decidirDestinoItem(db, r.id, r.fone.id, { destino: 'BOM' }, operador);
    await decidirDestinoItem(db, r.id, r.cabo.id, { destino: 'PROBLEMA', motivo: 'AVARIADO' }, operador);
    await concluirRetirada(db, r.id, operador, DIA_16);
    const [fone, cabo] = await itens(r.id);
    expect(fone.entrouNaPlanilhaEm).toEqual(DIA_16);
    expect(cabo.entrouNaPlanilhaEm).toBeNull();
    expect(await descricoes(D16)).toEqual(['Fone']);
    expect(await resumirVoltaAoArmazem(db, await escopoPadraoTeste(db), D16)).toEqual({ linhas: 1, unidades: 1 });
  });

  it('reabrir e concluir de novo mantém a data da primeira conclusão do item Bom', async () => {
    const r = await retiradaComDoisItens();
    await decidirDestinoItem(db, r.id, r.fone.id, { destino: 'BOM' }, operador);
    await decidirDestinoItem(db, r.id, r.cabo.id, { destino: 'PROBLEMA', motivo: 'AVARIADO' }, operador);
    await concluirRetirada(db, r.id, operador, DIA_16);
    await reabrirRetirada(db, r.id, gestor, DIA_18);
    await concluirRetirada(db, r.id, operador, DIA_18);
    expect(await descricoes(D16)).toEqual(['Fone']);
    expect(await descricoes(D18)).toEqual([]);
  });
});

describe('trocarDestinoItemRetirada (Gestor)', () => {
  async function conferida() {
    const r = await criarRetiradaTeste(db, operador, {
      itens: [
        { eanLido: '111', descricao: 'Fone', quantidade: 2 },
        { eanLido: '222', descricao: 'Cabo', quantidade: 1, destino: 'PROBLEMA', motivo: 'AVARIADO', observacao: 'rasgado' },
      ],
      concluidaEm: DIA_16,
    });
    const [fone, cabo] = await itens(r.id);
    return { ...r, fone, cabo };
  }

  it('Bom → Problema: sai da planilha, a data zera, e o histórico guarda antes e depois', async () => {
    const r = await conferida();
    expect(await descricoes(D16)).toEqual(['Fone']);
    const quando = new Date('2026-11-30T15:00:00Z');
    await trocarDestinoItemRetirada(db, r.id, r.fone.id, { destino: 'PROBLEMA', motivo: 'USADO', observacao: 'sem caixa' }, gestor, quando);
    expect(await descricoes(D16)).toEqual([]);
    expect((await itens(r.id))[0]).toMatchObject({ destino: 'PROBLEMA', motivo: 'USADO', observacao: 'sem caixa', entrouNaPlanilhaEm: null });
    const evento = (await listarEventos(db, 'retirada_full', r.id)).find((e) => e.acao === 'retirada_destino_trocado');
    expect(evento).toMatchObject({
      de: 'Estoque Bom',
      para: 'Estoque Problema',
      usuarioNome: gestor.nome,
      dados: {
        itemId: r.fone.id,
        antes: { destino: 'BOM', motivo: null, observacao: null },
        depois: { destino: 'PROBLEMA', motivo: 'USADO', observacao: 'sem caixa' },
      },
    });
    expect(evento?.em).toEqual(quando);
  });

  it('Problema → Bom: entra na planilha com a data da conclusão da retirada', async () => {
    const r = await conferida();
    await trocarDestinoItemRetirada(db, r.id, r.cabo.id, { destino: 'BOM' }, gestor, DIA_18);
    expect((await itens(r.id))[1]).toMatchObject({ destino: 'BOM', motivo: null, entrouNaPlanilhaEm: DIA_16 });
    expect(await descricoes(D16)).toEqual(['Cabo', 'Fone']);
    expect(await descricoes(D18)).toEqual([]);
  });

  it('só o Gestor troca; sem mudança, sem motivo, item de outra retirada e Aberta são recusados', async () => {
    const r = await conferida();
    await expect(trocarDestinoItemRetirada(db, r.id, r.fone.id, { destino: 'PROBLEMA', motivo: 'USADO' }, operador)).rejects.toThrow('Só o Gestor troca');
    await expect(trocarDestinoItemRetirada(db, r.id, r.fone.id, { destino: 'PROBLEMA', motivo: 'USADO' }, fiscal)).rejects.toThrow('Só o Gestor troca');
    await expect(trocarDestinoItemRetirada(db, r.id, r.fone.id, { destino: 'BOM' }, gestor)).rejects.toThrow('Nada mudou');
    await expect(trocarDestinoItemRetirada(db, r.id, r.fone.id, { destino: 'PROBLEMA' }, gestor)).rejects.toThrow('Escolha o motivo');
    const outra = await conferida();
    await expect(trocarDestinoItemRetirada(db, r.id, outra.fone.id, { destino: 'PROBLEMA', motivo: 'USADO' }, gestor)).rejects.toThrow('Item não encontrado nesta retirada.');
    const aberta = await retiradaComDoisItens();
    await expect(trocarDestinoItemRetirada(db, aberta.id, aberta.fone.id, { destino: 'BOM' }, gestor)).rejects.toThrow('está Aberta');
    expect((await itens(r.id))[0].destino).toBe('BOM');
  });

  it('retirada apagada não é achada', async () => {
    const r = await conferida();
    await apagarRetirada(db, r.id, gestor);
    await expect(trocarDestinoItemRetirada(db, r.id, r.fone.id, { destino: 'PROBLEMA', motivo: 'USADO' }, gestor)).rejects.toThrow('Retirada não encontrada.');
  });
});

describe('listarProblemasDeRetiradas (E30)', () => {
  it('lista só o Problema das retiradas visíveis, com filtro de motivo e de código', async () => {
    const a = await criarRetiradaTeste(db, operador, {
      itens: [
        { eanLido: '1', descricao: 'Fone', quantidade: 2, destino: 'PROBLEMA', motivo: 'AVARIADO', observacao: 'rasgado' },
        { eanLido: '2', descricao: 'Cabo', quantidade: 1 },
      ],
      concluidaEm: DIA_16,
    });
    const b = await criarRetiradaTeste(db, operador, { itens: [{ eanLido: '3', descricao: 'Mouse', quantidade: 1, destino: 'PROBLEMA', motivo: 'USADO' }] });
    const apagada = await criarRetiradaTeste(db, operador, { itens: [{ eanLido: '4', descricao: 'Teclado', quantidade: 1, destino: 'PROBLEMA', motivo: 'USADO' }], concluidaEm: DIA_16 });
    await apagarRetirada(db, apagada.id, gestor);

    const todos = await listarProblemasDeRetiradas(db, await escopoPadraoTeste(db), { pagina: 1 });
    expect(todos.total).toBe(2);
    expect(todos.itens.map((i) => [i.retiradaCodigo, i.descricao, i.quantidade, i.motivo, i.observacao])).toEqual([
      [b.codigo, 'Mouse', 1, 'USADO', null],
      [a.codigo, 'Fone', 2, 'AVARIADO', 'rasgado'],
    ]);
    expect((await listarProblemasDeRetiradas(db, await escopoPadraoTeste(db), { pagina: 1, motivo: 'USADO' })).itens.map((i) => i.descricao)).toEqual(['Mouse']);
    expect((await listarProblemasDeRetiradas(db, await escopoPadraoTeste(db), { pagina: 1, codigo: a.codigo.toLowerCase() })).itens.map((i) => i.descricao)).toEqual(['Fone']);
    expect((await listarProblemasDeRetiradas(db, await escopoPadraoTeste(db), { pagina: 1, codigo: '%' })).total).toBe(0);
  });
});

describe('retiradas antigas e a migração 0020', () => {
  it('a retirada conferida sem escolha (a de antes da E30) segue Bom e na planilha', async () => {
    const r = await criarRetiradaTeste(db, operador, { itens: [{ eanLido: '1', descricao: 'Fone', quantidade: 3 }], concluidaEm: DIA_16 });
    expect((await itens(r.id))[0].destino).toBe('BOM');
    expect(await resumirVoltaAoArmazem(db, await escopoPadraoTeste(db), D16)).toEqual({ linhas: 1, unidades: 3 });
  });

  it('o backfill marca BOM só os itens das retiradas Conferidas; os da Aberta ficam não decididos', async () => {
    const conferida = await criarRetiradaTeste(db, operador, { itens: [{ eanLido: '1', descricao: 'Fone', quantidade: 1 }], concluidaEm: DIA_16 });
    const aberta = await criarRetiradaTeste(db, operador, { itens: [{ eanLido: '2', descricao: 'Cabo', quantidade: 1 }] });
    // O estado de antes da migração: nenhum destino.
    await db.update(itensRetiradaFull).set({ destino: null });
    const comandos = readFileSync('drizzle/0020_destino_retirada.sql', 'utf8')
      .split('--> statement-breakpoint')
      .map((c) => c.replace(/^--.*$/gm, '').trim())
      .filter((c) => c.toUpperCase().startsWith('UPDATE'));
    expect(comandos).toHaveLength(1);
    for (const comando of comandos) await sql.unsafe(comando);
    expect((await itens(conferida.id))[0].destino).toBe('BOM');
    expect((await itens(aberta.id))[0].destino).toBeNull();
    expect((await db.select().from(retiradasFull).where(eq(retiradasFull.id, conferida.id)))[0].situacao).toBe('CONFERIDA');
  });

  it('o banco recusa Problema sem motivo, Bom com motivo e observação acima de 500', async () => {
    const r = await criarRetiradaTeste(db, operador, { itens: [{ eanLido: '1', descricao: 'Fone', quantidade: 1 }] });
    const [item] = await itens(r.id);
    await expect(db.update(itensRetiradaFull).set({ destino: 'PROBLEMA', motivo: null }).where(eq(itensRetiradaFull.id, item.id))).rejects.toThrow();
    await expect(db.update(itensRetiradaFull).set({ destino: 'PROBLEMA', motivo: 'AUSENTE' }).where(eq(itensRetiradaFull.id, item.id))).rejects.toThrow();
    await expect(db.update(itensRetiradaFull).set({ destino: 'BOM', motivo: 'USADO' }).where(eq(itensRetiradaFull.id, item.id))).rejects.toThrow();
    await expect(db.update(itensRetiradaFull).set({ observacao: 'x'.repeat(501) }).where(eq(itensRetiradaFull.id, item.id))).rejects.toThrow();
  });
});

describe('data da planilha do item que deixou de ser Bom (revisão da E30)', () => {
  it('reabrir, o Operador muda Bom → Problema, concluir, o Gestor volta para Bom: entra na data da troca, não na primeira', async () => {
    const r = await retiradaComDoisItens();
    await decidirDestinoItem(db, r.id, r.fone.id, { destino: 'BOM' }, operador);
    await decidirDestinoItem(db, r.id, r.cabo.id, { destino: 'BOM' }, operador);
    await concluirRetirada(db, r.id, operador, DIA_16);
    expect(await descricoes(D16)).toEqual(['Cabo', 'Fone']);
    await reabrirRetirada(db, r.id, gestor, DIA_16);
    await decidirDestinoItem(db, r.id, r.cabo.id, { destino: 'PROBLEMA', motivo: 'USADO' }, operador);
    await concluirRetirada(db, r.id, operador, DIA_18);
    expect((await itens(r.id))[1].entrouNaPlanilhaEm).toBeNull();
    await trocarDestinoItemRetirada(db, r.id, r.cabo.id, { destino: 'BOM' }, gestor, DIA_18);
    expect(await descricoes(D16)).toEqual(['Fone']);
    expect(await descricoes(D18)).toEqual(['Cabo']);
  });
});

describe('dividir e juntar o item (E30, extra)', () => {
  async function cinco() {
    const r = await criarRetirada(db, `FULL-${randomUUID().slice(0, 8)}`, operador, await empresaPadraoTeste(db));
    await fotoDaEtiqueta(r.id);
    await biparProduto(db, r.id, '111', 'Fone', operador);
    const [item] = await itens(r.id);
    await db.update(itensRetiradaFull).set({ quantidade: 5 }).where(eq(itensRetiradaFull.id, item.id));
    return { ...r, item };
  }
  const soma = async (id: string) => (await itens(id)).reduce((n, i) => n + i.quantidade, 0);

  it('5 → 4 + 1: a nova linha é do mesmo produto, Problema com motivo e observação; a soma não muda; o evento guarda antes e depois', async () => {
    const r = await cinco();
    const quando = new Date('2026-11-30T12:00:00Z');
    const { novoItemId } = await dividirItem(db, r.id, r.item.id, { quantidade: 1, motivo: 'AVARIADO', observacao: ' rasgada ' }, operador, quando);
    const linhas = await itens(r.id);
    expect(linhas.map((i) => [i.quantidade, i.destino, i.motivo, i.observacao, i.descricao, i.eanLido])).toEqual([
      [4, null, null, null, 'Fone', '111'],
      [1, 'PROBLEMA', 'AVARIADO', 'rasgada', 'Fone', '111'],
    ]);
    expect(linhas[1].id).toBe(novoItemId);
    expect(await soma(r.id)).toBe(5);
    const ev = (await listarEventos(db, 'retirada_full', r.id)).find((e) => e.acao === 'retirada_full_item_dividido');
    expect(ev).toMatchObject({
      usuarioNome: operador.nome,
      dados: { itemId: r.item.id, novoItemId, antes: { quantidade: 5 }, depois: { quantidade: 4 }, novaLinha: { quantidade: 1, destino: 'PROBLEMA', motivo: 'AVARIADO' } },
    });
  });

  it('conclui com 4 Bom + 1 Problema: a planilha soma só as linhas Bom', async () => {
    const r = await cinco();
    await dividirItem(db, r.id, r.item.id, { quantidade: 1, motivo: 'USADO' }, operador);
    await expect(concluirRetirada(db, r.id, operador)).rejects.toThrow('Escolha o destino do item que falta');
    await decidirDestinoItem(db, r.id, r.item.id, { destino: 'BOM' }, operador);
    await concluirRetirada(db, r.id, operador, DIA_16);
    expect(await resumirVoltaAoArmazem(db, await escopoPadraoTeste(db), D16)).toEqual({ linhas: 1, unidades: 4 });
    expect((await listarVoltaAoArmazem(db, await escopoPadraoTeste(db), D16)).map((l) => [l.descricao, l.quantidade])).toEqual([['Fone', 4]]);
    expect((await listarProblemasDeRetiradas(db, await escopoPadraoTeste(db), { pagina: 1 })).itens.map((i) => [i.quantidade, i.motivo])).toEqual([[1, 'USADO']]);
  });

  it('recusa: quantidade inválida, item com 1 unidade, sem motivo, outra retirada, perfil, retirada conferida ou apagada', async () => {
    const r = await cinco();
    const msg = 'Diga quantas unidades vão para o Estoque Problema: de 1 até 4.';
    for (const q of [0, 5, -2, 2.5, 'x']) await expect(dividirItem(db, r.id, r.item.id, { quantidade: q, motivo: 'USADO' }, operador)).rejects.toThrow(msg);
    await expect(dividirItem(db, r.id, r.item.id, { quantidade: 1, motivo: null }, operador)).rejects.toThrow('Escolha o motivo');
    await expect(dividirItem(db, r.id, r.item.id, { quantidade: 1, motivo: 'USADO' }, fiscal)).rejects.toThrow('Seu perfil não pode');
    const outra = await cinco();
    await expect(dividirItem(db, r.id, outra.item.id, { quantidade: 1, motivo: 'USADO' }, operador)).rejects.toThrow('Item não encontrado nesta retirada.');
    const um = await retiradaComDoisItens();
    await expect(dividirItem(db, um.id, um.fone.id, { quantidade: 1, motivo: 'USADO' }, operador)).rejects.toThrow('2 ou mais unidades');
    expect(await soma(r.id)).toBe(5);
    await apagarRetirada(db, r.id, gestor);
    await expect(dividirItem(db, r.id, r.item.id, { quantidade: 1, motivo: 'USADO' }, operador)).rejects.toThrow('Retirada não encontrada.');
    const c = await criarRetiradaTeste(db, operador, { itens: [{ eanLido: '9', descricao: 'X', quantidade: 3 }], concluidaEm: DIA_16 });
    const [x] = await itens(c.id);
    await expect(dividirItem(db, c.id, x.id, { quantidade: 1, motivo: 'USADO' }, operador)).rejects.toThrow('já foi conferida');
    await expect(juntarItem(db, c.id, x.id, operador)).rejects.toThrow('já foi conferida');
  });

  it('juntar desfaz a divisão: soma de volta; destinos diferentes voltam a "não decidido"; iguais, mantém', async () => {
    const r = await cinco();
    const { novoItemId } = await dividirItem(db, r.id, r.item.id, { quantidade: 2, motivo: 'USADO' }, operador);
    await expect(juntarItem(db, r.id, 'nao-uuid', operador)).rejects.toThrow('Item não encontrado');
    await decidirDestinoItem(db, r.id, r.item.id, { destino: 'BOM' }, operador);
    await juntarItem(db, r.id, novoItemId, operador);
    expect((await itens(r.id)).map((i) => [i.quantidade, i.destino, i.motivo])).toEqual([[5, null, null]]);
    await expect(juntarItem(db, r.id, r.item.id, operador)).rejects.toThrow('Não há outra linha deste produto');
    const ev = (await listarEventos(db, 'retirada_full', r.id)).find((e) => e.acao === 'retirada_full_itens_juntados');
    expect(ev?.dados).toMatchObject({ itemId: r.item.id, removidoId: novoItemId, depois: { quantidade: 5, destino: null } });

    const outra = await cinco();
    const d = await dividirItem(db, outra.id, outra.item.id, { quantidade: 2, motivo: 'USADO' }, operador);
    await decidirDestinoItem(db, outra.id, outra.item.id, { destino: 'PROBLEMA', motivo: 'USADO' }, operador);
    await juntarItem(db, outra.id, d.novoItemId, operador);
    expect((await itens(outra.id)).map((i) => [i.quantidade, i.destino, i.motivo])).toEqual([[5, 'PROBLEMA', 'USADO']]);
  });

  async function fotoDoItem(retiradaId: string, itemId: string) {
    await db.insert(evidencias).values({
      retiradaId,
      itemRetiradaId: itemId,
      tipo: 'FOTO_3_PRODUTO',
      tipoConteudo: 'image/jpeg',
      caminho: `retiradas/${retiradaId}/${itemId}.jpg`,
      provedor: 'disco',
      tamanhoOriginal: 10,
      tamanho: 10,
      sha256Original: 'b'.repeat(64),
      sha256Final: 'b'.repeat(64),
      situacaoProcessamento: 'PRONTA',
      idCliente: randomUUID(),
      processadoEm: DIA_16,
    });
  }
  const fotosDe = async (itemId: string) => (await db.select().from(evidencias).where(eq(evidencias.itemRetiradaId, itemId))).length;

  it('juntar move a foto da linha que sai para a que fica quando esta não tem foto; se tem, a que sai é descartada', async () => {
    const r = await cinco();
    const { novoItemId } = await dividirItem(db, r.id, r.item.id, { quantidade: 2, motivo: 'USADO' }, operador);
    await fotoDoItem(r.id, novoItemId);
    await juntarItem(db, r.id, novoItemId, operador);
    expect(await fotosDe(r.item.id)).toBe(1);

    const outra = await cinco();
    const d = await dividirItem(db, outra.id, outra.item.id, { quantidade: 2, motivo: 'USADO' }, operador);
    await fotoDoItem(outra.id, outra.item.id);
    await fotoDoItem(outra.id, d.novoItemId);
    await juntarItem(db, outra.id, d.novoItemId, operador);
    expect(await fotosDe(outra.item.id)).toBe(1);
  });

  it('juntar com observação diferente volta a "não decidido" e zera motivo, observação e data da planilha da linha que fica', async () => {
    const r = await cinco();
    const { novoItemId } = await dividirItem(db, r.id, r.item.id, { quantidade: 2, motivo: 'USADO', observacao: 'a' }, operador);
    await decidirDestinoItem(db, r.id, r.item.id, { destino: 'PROBLEMA', motivo: 'USADO', observacao: 'b' }, operador);
    await db.update(itensRetiradaFull).set({ entrouNaPlanilhaEm: DIA_16 }).where(eq(itensRetiradaFull.id, r.item.id));
    await juntarItem(db, r.id, novoItemId, operador);
    expect((await itens(r.id)).map((i) => [i.quantidade, i.destino, i.motivo, i.observacao, i.entrouNaPlanilhaEm])).toEqual([[5, null, null, null, null]]);
  });

  it('bipar o EAN de novo soma na linha que não é Problema, sem criar uma 3ª linha', async () => {
    const r = await cinco();
    await dividirItem(db, r.id, r.item.id, { quantidade: 1, motivo: 'USADO' }, operador);
    await biparProduto(db, r.id, '111', null, operador);
    expect((await itens(r.id)).map((i) => [i.quantidade, i.destino])).toEqual([
      [5, null],
      [1, 'PROBLEMA'],
    ]);
  });

  it('dividir e concluir ao mesmo tempo: a soma não muda e a retirada nunca fecha com item sem destino', async () => {
    const r = await cinco();
    await decidirDestinoItem(db, r.id, r.item.id, { destino: 'BOM' }, operador);
    const [a, b] = await Promise.allSettled([
      dividirItem(db, r.id, r.item.id, { quantidade: 2, motivo: 'USADO' }, operador),
      concluirRetirada(db, r.id, operador, DIA_16),
    ]);
    expect(b.status).toBe('fulfilled');
    const linhas = await itens(r.id);
    expect(linhas.reduce((n, i) => n + i.quantidade, 0)).toBe(5);
    expect(linhas.every((i) => i.destino !== null)).toBe(true);
    expect(linhas).toHaveLength(a.status === 'fulfilled' ? 2 : 1);
    expect((await obterRetirada(db, r.codigo))?.situacao).toBe('CONFERIDA');
    const bom = linhas.filter((i) => i.destino === 'BOM').reduce((n, i) => n + i.quantidade, 0);
    expect((await resumirVoltaAoArmazem(db, await escopoPadraoTeste(db), D16)).unidades).toBe(bom);
  });

  it('o Gestor troca o destino por linha na retirada conferida com o item dividido', async () => {
    const r = await cinco();
    const { novoItemId } = await dividirItem(db, r.id, r.item.id, { quantidade: 1, motivo: 'USADO' }, operador);
    await decidirDestinoItem(db, r.id, r.item.id, { destino: 'BOM' }, operador);
    await concluirRetirada(db, r.id, operador, DIA_16);
    await trocarDestinoItemRetirada(db, r.id, novoItemId, { destino: 'BOM' }, gestor, DIA_18);
    // Problema → Bom depois da conclusão: a linha entra com a data da conclusão (como na devolução).
    expect((await listarVoltaAoArmazem(db, await escopoPadraoTeste(db), D16)).map((l) => l.quantidade).sort()).toEqual([1, 4]);
    expect((await resumirVoltaAoArmazem(db, await escopoPadraoTeste(db), D18)).unidades).toBe(0);
  });
});

describe('migração 0021: duas linhas do mesmo produto na retirada', () => {
  it('o banco aceita (sem UNIQUE por produto ou EAN)', async () => {
    const r = await criarRetiradaTeste(db, operador, {
      itens: [
        { eanLido: '1', descricao: 'Cabo', quantidade: 1 },
        { eanLido: '1', descricao: 'Cabo', quantidade: 2 },
      ],
    });
    expect(await itens(r.id)).toHaveLength(2);
    expect(readFileSync('drizzle/0021_dividir_item.sql', 'utf8')).toContain('DROP INDEX');
  });
});
