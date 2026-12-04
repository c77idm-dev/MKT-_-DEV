import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { evidencias, itensDevolucao, itensRetiradaFull } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { concluirConferencia } from '@/modules/conferencia/concluir';
import { salvarItem } from '@/modules/conferencia/itens';
import type { EntradaItem } from '@/modules/conferencia/regras';
import { iniciarConferencia } from '@/modules/conferencia/trava';
import { definirFilaParaTestes, FilaMemoria } from '@/modules/fila/fila';
import { desfazerChegada, reabrirConferencia, trocarDestinoItem } from '@/modules/devolucoes/correcoes';
import { reabrirRetirada } from '@/modules/retiradas/correcoes';
import { biparProduto, concluirRetirada, decidirDestinoItem } from '@/modules/retiradas/retiradas';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarDevolucaoEmConferencia, criarEvidenciasCompletas } from '../../../tests/helpers/fabricas-conferencia';
import { criarUsuarioDaEmpresa, criarUsuarioTeste, empresaPadraoTeste } from '../../../tests/helpers/fabricas';
import { criarRetiradaTeste } from '../../../tests/helpers/fabricas-retiradas';
import { listarVoltaAoArmazem } from './consulta';

import { escopoPadraoTeste } from '../../../tests/apoio-e34e/escopo';
/**
 * (extra, E29, revisão; decisão do usuário de 30/11) Reabrir a conferência (ou a retirada) e concluir de novo mantém a
 * data da primeira conclusão na planilha Volta ao armazém: o estoque não é lançado duas vezes. A unidade (ou o item)
 * novo entra com a data da nova conclusão.
 */
const { db, sql } = criarDbTeste();
const DIA_16 = new Date('2026-11-16T17:00:00Z');
const DIA_18 = new Date('2026-11-18T17:00:00Z');
const D16 = { de: '2026-11-16', ate: '2026-11-16' };
const D18 = { de: '2026-11-18', ate: '2026-11-18' };
const BOM: EntradaItem = { serial: 'SN-1', loteFabricacao: '', validade: '', decisao: 'BOM', motivo: null, observacao: '' };
const PROBLEMA: EntradaItem = { ...BOM, decisao: 'PROBLEMA', motivo: 'AVARIADO' };

let operador: UsuarioSessao;
let gestor: UsuarioSessao;

beforeEach(async () => {
  await limparTabelas(sql);
  definirFilaParaTestes(new FilaMemoria());
  // (E35, D18) O Operador precisa do vínculo com a empresa para mexer na retirada.
  operador = await criarUsuarioDaEmpresa(db, 'OPERADOR', await empresaPadraoTeste(db));
  gestor = await criarUsuarioTeste(db, 'GESTOR');
});
afterAll(() => sql.end());

const seriais = async (p: { de: string; ate: string }) => (await listarVoltaAoArmazem(db, await escopoPadraoTeste(db), p)).map((l) => l.serial);

describe('devolução: reabrir a conferência e concluir de novo', () => {
  it('a unidade que já estava na planilha fica na data de antes; a que virou Bom depois entra na data da nova conclusão', async () => {
    const c = await criarDevolucaoEmConferencia(db, operador, { itens: [{ sku: 'A', quantidade: 2 }] });
    await salvarItem(db, c.id, c.itens[0], { ...BOM, serial: 'SN-A' }, operador);
    await salvarItem(db, c.id, c.itens[1], { ...PROBLEMA, serial: 'SN-B' }, operador);
    await criarEvidenciasCompletas(db, c.id, c.itens);
    await concluirConferencia(db, c.id, operador, DIA_16);
    expect(await seriais(D16)).toEqual(['SN-A']);

    await reabrirConferencia(db, c.id, gestor, DIA_18);
    // Reaberta, as unidades voltam a Pendente e saem da planilha até a nova conclusão.
    expect(await seriais(D16)).toEqual([]);
    await iniciarConferencia(db, c.id, operador, DIA_18);
    await salvarItem(db, c.id, c.itens[1], { ...BOM, serial: 'SN-B' }, operador);
    await concluirConferencia(db, c.id, operador, DIA_18);

    expect(await seriais(D16)).toEqual(['SN-A']);
    expect(await seriais(D18)).toEqual(['SN-B']);
    const [a, b] = await db.select().from(itensDevolucao).where(eq(itensDevolucao.devolucaoId, c.id)).orderBy(itensDevolucao.unidade);
    expect(a.entrouNaPlanilhaEm).toEqual(DIA_16);
    expect(b.entrouNaPlanilhaEm).toEqual(DIA_18);
  });

  it('a unidade que saiu do Estoque Bom numa conclusão e volta numa conclusão depois entra na data da conclusão em que voltou', async () => {
    const c = await criarDevolucaoEmConferencia(db, operador, { itens: [{ sku: 'A', quantidade: 1 }] });
    await salvarItem(db, c.id, c.itens[0], { ...BOM, serial: 'SN-A' }, operador);
    await criarEvidenciasCompletas(db, c.id, c.itens);
    await concluirConferencia(db, c.id, operador, DIA_16);
    await reabrirConferencia(db, c.id, gestor, DIA_18);
    await iniciarConferencia(db, c.id, operador, DIA_18);
    await salvarItem(db, c.id, c.itens[0], { ...PROBLEMA, serial: 'SN-A' }, operador);
    await concluirConferencia(db, c.id, operador, DIA_18);
    expect(await seriais(D16)).toEqual([]);
    await reabrirConferencia(db, c.id, gestor, DIA_18);
    await iniciarConferencia(db, c.id, operador, DIA_18);
    await salvarItem(db, c.id, c.itens[0], { ...BOM, serial: 'SN-A' }, operador);
    await concluirConferencia(db, c.id, operador, new Date('2026-11-19T17:00:00Z'));
    expect(await seriais(D16)).toEqual([]);
    expect(await seriais({ de: '2026-11-19', ate: '2026-11-19' })).toEqual(['SN-A']);
  });

  it('a unidade que vira Bom pela troca de estoque depois da conclusão fica na data da conclusão, mesmo se a conferência for reaberta e concluída em outro dia', async () => {
    const c = await criarDevolucaoEmConferencia(db, operador, { itens: [{ sku: 'A', quantidade: 2 }] });
    await salvarItem(db, c.id, c.itens[0], { ...BOM, serial: 'SN-A' }, operador);
    await salvarItem(db, c.id, c.itens[1], { ...PROBLEMA, serial: 'SN-B' }, operador);
    await criarEvidenciasCompletas(db, c.id, c.itens);
    await concluirConferencia(db, c.id, operador, DIA_16);
    await trocarDestinoItem(db, c.id, c.itens[1], 'BOM', null, gestor, DIA_16);
    expect(await seriais(D16)).toEqual(['SN-A', 'SN-B']);

    await reabrirConferencia(db, c.id, gestor, DIA_18);
    await iniciarConferencia(db, c.id, operador, DIA_18);
    await concluirConferencia(db, c.id, operador, DIA_18);
    expect(await seriais(D16)).toEqual(['SN-A', 'SN-B']);
    expect(await seriais(D18)).toEqual([]);
  });

  it('desfazer a chegada recomeça: a nova conferência entra na planilha com a data dela', async () => {
    const c = await criarDevolucaoEmConferencia(db, operador, { itens: [{ sku: 'A', quantidade: 1 }] });
    await salvarItem(db, c.id, c.itens[0], { ...BOM, serial: 'SN-A' }, operador);
    await criarEvidenciasCompletas(db, c.id, c.itens);
    await concluirConferencia(db, c.id, operador, DIA_16);
    await desfazerChegada(db, c.id, gestor, DIA_18);
    const [u] = await db.select().from(itensDevolucao).where(eq(itensDevolucao.devolucaoId, c.id));
    expect(u.entrouNaPlanilhaEm).toBeNull();
    expect(await seriais(D16)).toEqual([]);
  });
});

describe('retirada do Full: reabrir e concluir de novo', () => {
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

  it('o item que já estava na planilha fica na data de antes; o item novo entra na data da nova conclusão', async () => {
    const r = await criarRetiradaTeste(db, operador, { itens: [{ eanLido: '111', descricao: 'Fone', quantidade: 2, destino: 'BOM' }], etiqueta: 'FULL-PRIMEIRA' });
    await fotoDaEtiqueta(r.id);
    await concluirRetirada(db, r.id, operador, DIA_16);
    const descricoes = async (p: { de: string; ate: string }) => (await listarVoltaAoArmazem(db, await escopoPadraoTeste(db), p)).map((l) => l.descricao);
    expect(await descricoes(D16)).toEqual(['Fone']);

    await reabrirRetirada(db, r.id, gestor, DIA_18);
    await biparProduto(db, r.id, '222', 'Cabo', operador);
    const cabo = (await db.select().from(itensRetiradaFull).where(eq(itensRetiradaFull.retiradaId, r.id))).find((i) => i.descricao === 'Cabo')!;
    await decidirDestinoItem(db, r.id, cabo.id, { destino: 'BOM' }, operador);
    await concluirRetirada(db, r.id, operador, DIA_18);

    expect(await descricoes(D16)).toEqual(['Fone']);
    expect(await descricoes(D18)).toEqual(['Cabo']);
    const itens = await db.select().from(itensRetiradaFull).where(eq(itensRetiradaFull.retiradaId, r.id));
    expect(itens.map((i) => [i.descricao, i.entrouNaPlanilhaEm])).toEqual(
      expect.arrayContaining([
        ['Fone', DIA_16],
        ['Cabo', DIA_18],
      ]),
    );
  });
});

describe('migração 0019: o que já estava na planilha guarda a data de hoje', () => {
  it('as linhas existentes ganham a data da conclusão; PENDENTE, AUSENTE e Problema não', async () => {
    const c = await criarDevolucaoEmConferencia(db, operador, { itens: [{ sku: 'A', quantidade: 3 }] });
    await salvarItem(db, c.id, c.itens[0], { ...BOM, serial: 'SN-A' }, operador);
    await salvarItem(db, c.id, c.itens[1], { ...PROBLEMA, serial: 'SN-B' }, operador);
    await salvarItem(db, c.id, c.itens[2], { ...BOM, serial: 'SN-C', decisao: 'AUSENTE', motivo: 'AUSENTE' }, operador);
    await criarEvidenciasCompletas(db, c.id, c.itens);
    await concluirConferencia(db, c.id, operador, DIA_16);
    const retirada = await criarRetiradaTeste(db, operador, { itens: [{ eanLido: '1', descricao: 'Fone', quantidade: 1 }], concluidaEm: DIA_16 });
    // O estado de antes da migração: nada guardado.
    await db.update(itensDevolucao).set({ entrouNaPlanilhaEm: null });
    await db.update(itensRetiradaFull).set({ entrouNaPlanilhaEm: null });

    const { readFileSync } = await import('node:fs');
    const comandos = readFileSync('drizzle/0019_data_da_planilha.sql', 'utf8')
      .split('--> statement-breakpoint')
      .map((c) => c.replace(/^--.*$/gm, '').trim())
      .filter((c) => c.toUpperCase().startsWith('UPDATE'));
    expect(comandos).toHaveLength(2);
    for (const comando of comandos) await sql.unsafe(comando);

    const itens = await db.select().from(itensDevolucao).where(eq(itensDevolucao.devolucaoId, c.id)).orderBy(itensDevolucao.unidade);
    expect(itens.map((i) => i.entrouNaPlanilhaEm)).toEqual([DIA_16, null, null]);
    const [item] = await db.select().from(itensRetiradaFull).where(eq(itensRetiradaFull.retiradaId, retirada.id));
    expect(item.entrouNaPlanilhaEm).toEqual(DIA_16);
  });
});
