import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { devolucoes, empresas, itensDevolucao, reclamacoesMl, retiradasFull } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import type { StatusDevolucao } from '@/modules/devolucoes/dominio';
import { criarNaoIdentificada } from '@/modules/devolucoes/recebimento';
import { escopoDe } from '@/modules/empresas/escopo';
import type { Escopo } from '@/modules/empresas/tipos';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import {
  criarDevolucaoTeste,
  criarDevolucaoV2,
  criarEmpresaTeste,
  criarProdutoTeste,
  criarUsuarioTeste,
  empresaPadraoTeste,
} from '../../../tests/helpers/fabricas';
import { criarEvidenciaTeste } from '../../../tests/helpers/fabricas-conferencia';
import { criarRetiradaTeste, criarRetiradaV2 } from '../../../tests/helpers/fabricas-retiradas';
import { contagemDaBancada, ehCartaoRetirada, listarFilaBancada, type CartaoParaGuardar } from './fila';

// A fábrica `criarDevolucaoV2` grava o fluxo do interruptor (ainda 1 até o integrador virar): aqui as novas nascem no 2.
vi.mock('@/modules/devolucoes/dominio', async (original) => ({ ...(await original<typeof import('@/modules/devolucoes/dominio')>()), FLUXO_DAS_NOVAS: 2 }));

const { db, sql } = criarDbTeste();

async function empresa(id: string) {
  const [e] = await db.select().from(empresas).where(eq(empresas.id, id));
  return { id: e.id, nome: e.nome, contaBitbrain: e.contaBitbrain, aClassificar: e.aClassificar, ativa: e.ativa };
}
/** O escopo da empresa padrão das fábricas (a dos testes antigos). */
async function escopoPadrao(usuario: UsuarioSessao): Promise<Escopo> {
  return escopoDe(await empresa(await empresaPadraoTeste(db)), usuario);
}
beforeEach(async () => {
  await limparTabelas(sql);
});
afterAll(async () => {
  await sql.end();
});

async function emStatus(
  usuario: Awaited<ReturnType<typeof criarUsuarioTeste>>,
  status: StatusDevolucao,
  extra: { recebidaEm?: Date; conferenteId?: string; canal?: 'MERCADO_LIVRE' | 'SHOPEE'; empresaId?: string } = {},
) {
  const d = await criarDevolucaoTeste(db, usuario, { canal: extra.canal ?? 'SHOPEE', itens: [{ sku: 'FONE-01', quantidade: 1 }] }, extra.empresaId);
  await db
    .update(devolucoes)
    .set({
      status,
      recebidaEm: status === 'PENDENTE_CHEGADA' ? null : (extra.recebidaEm ?? new Date()),
      recebidaPor: status === 'PENDENTE_CHEGADA' ? null : usuario.id,
      conferenteId: extra.conferenteId ?? null,
      conferenciaIniciadaEm: extra.conferenteId ? new Date() : null,
    })
    .where(eq(devolucoes.id, d.id));
  return d;
}

describe('listarFilaBancada (E29)', () => {
  it('separa o que espera conferência, o que é da pessoa e as retiradas abertas, cada um na sua ordem', async () => {
    const eu = await criarUsuarioTeste(db, 'OPERADOR');
    const colega = await criarUsuarioTeste(db, 'OPERADOR');
    await criarProdutoTeste(db, { sku: 'FONE-01', descricao: 'Fone Bluetooth' });

    await emStatus(eu, 'PENDENTE_CHEGADA');
    const antiga = await emStatus(eu, 'AGUARDANDO_CONFERENCIA', { recebidaEm: new Date('2026-11-27T10:00:00Z') });
    const nova = await emStatus(eu, 'AGUARDANDO_CONFERENCIA', { recebidaEm: new Date('2026-11-27T11:00:00Z') });
    // A urgente do ML chegou por último e vem primeiro (a ordem da etapa 2 do quadro).
    const urgente = await emStatus(eu, 'AGUARDANDO_CONFERENCIA', { recebidaEm: new Date('2026-11-27T12:00:00Z'), canal: 'MERCADO_LIVRE' });
    await db.insert(reclamacoesMl).values({ claimId: '5000009001', devolucaoId: urgente.id, urgente: true, sincronizadaEm: new Date() });
    const minha = await emStatus(eu, 'EM_CONFERENCIA', { conferenteId: eu.id });
    await emStatus(colega, 'EM_CONFERENCIA', { conferenteId: colega.id });
    await emStatus(eu, 'AGUARDANDO_NF');
    await emStatus(eu, 'NO_CD_MARKETPLACE');

    const velha = await criarRetiradaTeste(db, eu, { itens: [], etiqueta: 'FULL-VELHA' });
    const recente = await criarRetiradaTeste(db, eu, { itens: [], etiqueta: 'FULL-RECENTE' });
    await criarRetiradaTeste(db, eu, { itens: [], concluidaEm: new Date(), etiqueta: 'FULL-CONCLUIDA' });
    // As mais antigas primeiro: a "velha" foi aberta antes.
    await db.update(retiradasFull).set({ recebidaEm: new Date('2026-11-26T09:00:00Z') }).where(eq(retiradasFull.id, velha.id));

    const fila = await listarFilaBancada(db, await escopoPadrao(eu));
    expect(fila.esperando.map((c) => c.codigo)).toEqual([urgente.codigo, antiga.codigo, nova.codigo]);
    expect(fila.totalEsperando).toBe(3);
    expect(fila.esperando[0]).toMatchObject({ id: urgente.id, urgenteML: true, naoIdentificada: false, titulo: 'Fone Bluetooth' });
    expect(fila.esperando[1]).toMatchObject({ urgenteML: false, chegouEm: new Date('2026-11-27T10:00:00Z') });
    // Só a EM_CONFERENCIA travada com a pessoa; a do colega não aparece em lugar nenhum.
    expect(fila.continuar.map((c) => c.codigo)).toEqual([minha.codigo]);
    expect(fila.retiradas.map((r) => r.codigo)).toEqual([velha.codigo, recente.codigo]);
    expect(fila.retiradas[0]).toMatchObject({ id: velha.id, abertaEm: new Date('2026-11-26T09:00:00Z'), codigoEtiqueta: 'FULL-VELHA' });
  });

  it('a não identificada espera o Gestor: aparece marcada (sem produto)', async () => {
    const eu = await criarUsuarioTeste(db, 'OPERADOR');
    const ni = await criarNaoIdentificada(db, 'BRDESCONHECIDO1', eu, await empresaPadraoTeste(db));
    const fila = await listarFilaBancada(db, await escopoPadrao(eu));
    expect(fila.esperando).toEqual([expect.objectContaining({ codigo: ni.codigo, naoIdentificada: true, titulo: 'Pacote não identificado' })]);
  });

  it('a apagada não aparece (E29, Apagadas): nem a devolução, em nenhuma lista, nem a retirada aberta', async () => {
    const eu = await criarUsuarioTeste(db, 'OPERADOR');
    const gestor = await criarUsuarioTeste(db, 'GESTOR');
    const marca = { apagadaEm: new Date('2026-11-27T13:00:00Z'), apagadaPor: gestor.id };

    const visivel = await emStatus(eu, 'AGUARDANDO_CONFERENCIA');
    const apagada = await emStatus(eu, 'AGUARDANDO_CONFERENCIA');
    const minhaVisivel = await emStatus(eu, 'EM_CONFERENCIA', { conferenteId: eu.id });
    const minhaApagada = await emStatus(eu, 'EM_CONFERENCIA', { conferenteId: eu.id });
    await db.update(devolucoes).set(marca).where(eq(devolucoes.id, apagada.id));
    await db.update(devolucoes).set(marca).where(eq(devolucoes.id, minhaApagada.id));

    const aberta = await criarRetiradaTeste(db, eu, { itens: [], etiqueta: 'FULL-ABERTA' });
    const apagadaRetirada = await criarRetiradaTeste(db, eu, { itens: [], etiqueta: 'FULL-APAGADA' });
    await db.update(retiradasFull).set(marca).where(eq(retiradasFull.id, apagadaRetirada.id));

    const fila = await listarFilaBancada(db, await escopoPadrao(eu));
    expect(fila.esperando.map((c) => c.codigo)).toEqual([visivel.codigo]);
    expect(fila.totalEsperando).toBe(1);
    expect(fila.continuar.map((c) => c.codigo)).toEqual([minhaVisivel.codigo]);
    expect(fila.retiradas.map((r) => r.codigo)).toEqual([aberta.codigo]);
  });

  it('vazia: as três listas vazias', async () => {
    const eu = await criarUsuarioTeste(db, 'OPERADOR');
    expect(await listarFilaBancada(db, await escopoPadrao(eu))).toEqual({
      esperando: [],
      totalEsperando: 0,
      continuar: [],
      aguardandoGestor: [],
      paraGuardar: [],
      retiradas: [],
    });
  });
});

describe('Bancada por empresa e fluxo novo (E34)', () => {
  it('só a empresa do escopo: a outra empresa não aparece em lista nenhuma', async () => {
    const eu = await criarUsuarioTeste(db, 'OPERADOR');
    const x = await criarEmpresaTeste(db, { nome: 'Empresa X' });
    const y = await criarEmpresaTeste(db, { nome: 'Empresa Y' });
    const dx = await emStatus(eu, 'AGUARDANDO_CONFERENCIA', { empresaId: x });
    await emStatus(eu, 'AGUARDANDO_CONFERENCIA', { empresaId: y });
    await emStatus(eu, 'EM_CONFERENCIA', { conferenteId: eu.id, empresaId: y });
    const rx = await criarRetiradaTeste(db, eu, { itens: [], etiqueta: 'FULL-X', empresaId: x });
    await criarRetiradaTeste(db, eu, { itens: [], etiqueta: 'FULL-Y', empresaId: y });
    const fila = await listarFilaBancada(db, escopoDe(await empresa(x), eu));
    expect(fila.esperando.map((c) => c.id)).toEqual([dx.id]);
    expect(fila.continuar).toEqual([]);
    expect(fila.retiradas.map((r) => r.id)).toEqual([rx.id]);
    expect(await contagemDaBancada(db, eu, [await empresa(x), await empresa(y)])).toEqual({ [x]: 2, [y]: 3 });
  });

  it('"Aguardando o Gestor" e "Para guardar": a decisão, a observação e o cartão vermelho de quem passou do dia', async () => {
    const eu = await criarUsuarioTeste(db, 'OPERADOR');
    const gestor = await criarUsuarioTeste(db, 'GESTOR');
    const e = await empresaPadraoTeste(db);
    const analise = await criarDevolucaoV2(db, { status: 'AGUARDANDO_ANALISE', empresaId: e, criador: gestor, operador: eu });
    const hoje = await criarDevolucaoV2(db, { status: 'AGUARDANDO_GUARDAR', empresaId: e, criador: gestor, operador: eu, gestor, destino: 'BOM' });
    const ontem = await criarDevolucaoV2(db, { status: 'AGUARDANDO_GUARDAR', empresaId: e, criador: gestor, operador: eu, gestor, destino: 'PROBLEMA' });
    const agora = new Date('2026-12-03T15:00:00Z');
    await db.update(devolucoes).set({ analisadaEm: new Date('2026-12-03T12:00:00Z'), analiseObservacao: 'Sem uso' }).where(eq(devolucoes.id, hoje.id));
    await db.update(devolucoes).set({ analisadaEm: new Date('2026-12-02T20:00:00Z'), editadaAposDecisaoEm: agora }).where(eq(devolucoes.id, ontem.id));

    const fila = await listarFilaBancada(db, await escopoPadrao(eu), agora);
    expect(fila.aguardandoGestor.map((c) => c.id)).toEqual([analise.id]);
    expect(fila.paraGuardar.map((c) => c.id)).toEqual([ontem.id, hoje.id]);
    expect(fila.paraGuardar[0]).toMatchObject({ destino: 'PROBLEMA', vencida: true, editada: true, decisaoVersao: 1 });
    expect(fila.paraGuardar[1]).toMatchObject({ destino: 'BOM', vencida: false, editada: false, observacao: 'Sem uso' });
  });

  it('mista: uma unidade Bom e outra Problema', async () => {
    const eu = await criarUsuarioTeste(db, 'OPERADOR');
    const d = await criarDevolucaoV2(db, { status: 'AGUARDANDO_GUARDAR', criador: eu, operador: eu, dados: { itens: [{ sku: 'SKU-TESTE', quantidade: 2 }] } });
    await db.update(itensDevolucao).set({ destino: 'PROBLEMA', motivo: 'USADO' }).where(eq(itensDevolucao.id, d.itemIds[1]));
    const fila = await listarFilaBancada(db, await escopoPadrao(eu));
    expect((fila.paraGuardar[0] as CartaoParaGuardar).destino).toBe('MISTA');
  });

  it('"Continuar" do fluxo novo traz as fotos tiradas e a correção pedida pelo Gestor (sem dono, qualquer um assume)', async () => {
    const eu = await criarUsuarioTeste(db, 'OPERADOR');
    const d = await criarDevolucaoV2(db, { status: 'EM_CONFERENCIA', criador: eu, operador: eu });
    await criarEvidenciaTeste(db, { devolucaoId: d.id, tipo: 'PROD_FRENTE' });
    await criarEvidenciaTeste(db, { devolucaoId: d.id, tipo: 'ETIQ_1', situacao: 'PRONTA' });
    await criarEvidenciaTeste(db, { devolucaoId: d.id, tipo: 'ETIQ_2', situacao: 'FALHOU' });
    const corrigir = await criarDevolucaoV2(db, { status: 'EM_CONFERENCIA', criador: eu });
    await db.update(devolucoes).set({ conferenteId: null, correcaoPedidaMotivo: 'Foto da etiqueta desfocada' }).where(eq(devolucoes.id, corrigir.id));
    const fila = await listarFilaBancada(db, await escopoPadrao(eu));
    const porId = Object.fromEntries(fila.continuar.map((c) => [c.id, c]));
    expect(porId[d.id]).toMatchObject({ fotosV2: 2, correcaoPedida: null });
    expect(porId[corrigir.id]).toMatchObject({ fotosV2: 0, correcaoPedida: 'Foto da etiqueta desfocada' });
  });
});

describe('Bancada com a retirada do Full do fluxo novo (E35, D12)', () => {
  it('cartões RF em "Aguardando o Gestor" e "Para guardar", na ordem das devoluções (vencida primeiro), com a decisão resumida', async () => {
    const eu = await criarUsuarioTeste(db, 'OPERADOR');
    const gestor = await criarUsuarioTeste(db, 'GESTOR');
    const e = await empresaPadraoTeste(db);
    const agora = new Date('2026-12-04T15:00:00Z');
    const devAnalise = await criarDevolucaoV2(db, { status: 'AGUARDANDO_ANALISE', empresaId: e, criador: gestor, operador: eu });
    await db
      .update(devolucoes)
      .set({ enviadaAnaliseEm: new Date('2026-12-04T10:00:00Z') })
      .where(eq(devolucoes.id, devAnalise.id));
    const rfAnalise = await criarRetiradaV2(db, eu, { situacao: 'AGUARDANDO_ANALISE', enviadaAnaliseEm: new Date('2026-12-04T09:00:00Z') });
    const devHoje = await criarDevolucaoV2(db, { status: 'AGUARDANDO_GUARDAR', empresaId: e, criador: gestor, operador: eu, gestor, destino: 'BOM' });
    await db
      .update(devolucoes)
      .set({ analisadaEm: new Date('2026-12-04T11:00:00Z') })
      .where(eq(devolucoes.id, devHoje.id));
    const rfHoje = await criarRetiradaV2(db, eu, {
      situacao: 'AGUARDANDO_GUARDAR',
      gestor,
      analisadaEm: new Date('2026-12-04T12:00:00Z'),
      decisao: [{ destino: 'BOM' }, { destino: 'PROBLEMA' }],
    });
    const rfOntem = await criarRetiradaV2(db, eu, {
      situacao: 'AGUARDANDO_GUARDAR',
      gestor,
      analisadaEm: new Date('2026-12-03T12:00:00Z'),
      decisao: 'PROBLEMA',
    });
    await db.update(retiradasFull).set({ analiseObservacao: 'Caixa amassada', editadaAposDecisaoEm: agora }).where(eq(retiradasFull.id, rfOntem.id));
    // A CONFERIDA e a ABERTA não entram nessas seções; a ABERTA fica nas "retiradas".
    await criarRetiradaV2(db, eu, { situacao: 'CONFERIDA' });
    const aberta = await criarRetiradaV2(db, eu);
    await db.update(retiradasFull).set({ correcaoPedidaMotivo: 'Refaça a etiqueta' }).where(eq(retiradasFull.id, aberta.id));

    const fila = await listarFilaBancada(db, await escopoPadrao(eu), agora);
    expect(fila.aguardandoGestor.map((c) => c.id)).toEqual([rfAnalise.id, devAnalise.id]);
    expect(fila.aguardandoGestor[0]).toMatchObject({ tipo: 'RETIRADA', codigo: rfAnalise.codigo, itens: 3, decisao: null, vencida: false });
    expect(fila.paraGuardar.map((c) => c.id)).toEqual([rfOntem.id, devHoje.id, rfHoje.id]);
    expect(fila.paraGuardar[0]).toMatchObject({
      tipo: 'RETIRADA',
      decisao: 'PROBLEMA',
      vencida: true,
      editada: true,
      observacao: 'Caixa amassada',
      decisaoVersao: 1,
    });
    expect(fila.paraGuardar[2]).toMatchObject({ tipo: 'RETIRADA', decisao: 'MISTA', vencida: false, editada: false });
    expect(ehCartaoRetirada(fila.paraGuardar[1])).toBe(false);
    expect(fila.retiradas).toEqual([expect.objectContaining({ id: aberta.id, correcaoPedida: 'Refaça a etiqueta' })]);
  });

  it('só da empresa do escopo; a contagem da aba soma as retiradas para guardar', async () => {
    const eu = await criarUsuarioTeste(db, 'OPERADOR');
    const x = await criarEmpresaTeste(db, { nome: 'Empresa X' });
    const y = await criarEmpresaTeste(db, { nome: 'Empresa Y' });
    const rx = await criarRetiradaV2(db, eu, { situacao: 'AGUARDANDO_GUARDAR', empresaId: x });
    await criarRetiradaV2(db, eu, { situacao: 'AGUARDANDO_ANALISE', empresaId: x });
    await criarRetiradaV2(db, eu, { situacao: 'AGUARDANDO_GUARDAR', empresaId: y });
    await criarRetiradaV2(db, eu, { situacao: 'AGUARDANDO_GUARDAR', empresaId: y });
    const fila = await listarFilaBancada(db, escopoDe(await empresa(x), eu));
    expect(fila.paraGuardar.map((c) => c.id)).toEqual([rx.id]);
    expect(fila.aguardandoGestor).toHaveLength(1);
    // "Aguardando o Gestor" não conta (nada a fazer pelo Operador); "Para guardar" conta.
    expect(await contagemDaBancada(db, eu, [await empresa(x), await empresa(y)])).toEqual({ [x]: 1, [y]: 2 });
  });
});
