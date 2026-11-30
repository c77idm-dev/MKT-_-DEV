import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { evidencias, itensRetiradaFull, retiradasFull } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { listarEventos } from '@/modules/historico/eventos';
import { listarVoltaAoArmazem, resumirVoltaAoArmazem } from '@/modules/volta-armazem/consulta';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { criarRetiradaTeste } from '../../../tests/helpers/fabricas-retiradas';
import { listarItensRetirada, listarProblemasDeRetiradas, obterRetirada } from './consultas';
import { apagarRetirada, reabrirRetirada, trocarDestinoItemRetirada } from './correcoes';
import { biparProduto, concluirRetirada, criarRetirada, decidirDestinoItem } from './retiradas';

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
  operador = await criarUsuarioTeste(db, 'OPERADOR');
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
const descricoes = async (p: { de: string; ate: string }) => (await listarVoltaAoArmazem(db, p)).map((l) => l.descricao).sort();

/** Retirada Aberta com dois itens bipados (Fone, Cabo) e a foto da etiqueta, pelo serviço. */
async function retiradaComDoisItens() {
  const r = await criarRetirada(db, `FULL-${randomUUID().slice(0, 8)}`, operador);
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
    expect(await resumirVoltaAoArmazem(db, D16)).toEqual({ linhas: 1, unidades: 1 });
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

    const todos = await listarProblemasDeRetiradas(db, { pagina: 1 });
    expect(todos.total).toBe(2);
    expect(todos.itens.map((i) => [i.retiradaCodigo, i.descricao, i.quantidade, i.motivo, i.observacao])).toEqual([
      [b.codigo, 'Mouse', 1, 'USADO', null],
      [a.codigo, 'Fone', 2, 'AVARIADO', 'rasgado'],
    ]);
    expect((await listarProblemasDeRetiradas(db, { pagina: 1, motivo: 'USADO' })).itens.map((i) => i.descricao)).toEqual(['Mouse']);
    expect((await listarProblemasDeRetiradas(db, { pagina: 1, codigo: a.codigo.toLowerCase() })).itens.map((i) => i.descricao)).toEqual(['Fone']);
    expect((await listarProblemasDeRetiradas(db, { pagina: 1, codigo: '%' })).total).toBe(0);
  });
});

describe('retiradas antigas e a migração 0020', () => {
  it('a retirada conferida sem escolha (a de antes da E30) segue Bom e na planilha', async () => {
    const r = await criarRetiradaTeste(db, operador, { itens: [{ eanLido: '1', descricao: 'Fone', quantidade: 3 }], concluidaEm: DIA_16 });
    expect((await itens(r.id))[0].destino).toBe('BOM');
    expect(await resumirVoltaAoArmazem(db, D16)).toEqual({ linhas: 1, unidades: 3 });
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
