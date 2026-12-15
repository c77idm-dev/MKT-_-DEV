import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { devolucoes, itensDevolucao, notasFiscais, retiradasFull, vendasMl } from '@/db/schema';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { escopoPadraoTeste, escopoTeste } from '../../../tests/apoio-e34e/escopo';
import { criarDevolucaoTeste, criarEmpresaTeste, criarProdutoTeste, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { criarFornecedorCompletoTeste, criarLoteTeste } from '../../../tests/helpers/fabricas-lotes';
import { criarRetiradaTeste } from '../../../tests/helpers/fabricas-retiradas';
import type { UsuarioSessao } from '../auth/usuarios';
import type { Escopo } from '../empresas/tipos';
import { consultarPlanilha, idsDaPlanilha } from './consulta';
import { lerParametrosPlanilha } from './parametros';

const { db, sql } = criarDbTeste();
let operador: UsuarioSessao;
let escopo: Escopo;

async function consultar(parametros: Record<string, string> = {}) {
  return consultarPlanilha(db, escopo, lerParametrosPlanilha(parametros));
}
async function codigos(parametros: Record<string, string> = {}) {
  return (await consultar(parametros)).linhas.map((l) => l.codigo);
}
async function datar(tabela: typeof devolucoes | typeof retiradasFull, id: string, data: string) {
  if (tabela === devolucoes)
    await db
      .update(devolucoes)
      .set({ criadaEm: new Date(data) })
      .where(eq(devolucoes.id, id));
  else
    await db
      .update(retiradasFull)
      .set({ recebidaEm: new Date(data) })
      .where(eq(retiradasFull.id, id));
}

beforeEach(async () => {
  await limparTabelas(sql);
  operador = await criarUsuarioTeste(db, 'OPERADOR');
  escopo = await escopoPadraoTeste(db);
});
afterAll(async () => {
  await sql.end();
});

describe('consultarPlanilha (E33)', () => {
  it('junta devoluções e retiradas numa lista só, da mais nova para a mais antiga, com o total', async () => {
    const d = await criarDevolucaoTeste(db, operador, {
      canal: 'AMAZON',
      itens: [
        { sku: 'A-1', quantidade: 2 },
        { sku: 'B-2', quantidade: 1 },
      ],
    });
    const r = await criarRetiradaTeste(db, operador, {
      itens: [{ eanLido: '789000', quantidade: 5 }],
    });
    await datar(devolucoes, d.id, '2026-11-01T12:00:00Z');
    await datar(retiradasFull, r.id, '2026-11-02T12:00:00Z');
    const res = await consultar();
    expect(res.total).toBe(2);
    expect(res.linhas.map((l) => l.codigo)).toEqual([r.codigo, d.codigo]);
    const [linhaR, linhaD] = res.linhas;
    expect(linhaR).toMatchObject({
      tipo: 'RETIRADA_FULL',
      canal: 'MERCADO_LIVRE',
      quantidade: 5,
      etapa: null,
      situacao: 'RF_ABERTA',
      skus: ['789000'],
      nf: null,
    });
    expect(linhaR.href).toBe(`/fluxo/retiradas-full/${r.codigo}`);
    expect(linhaD).toMatchObject({
      tipo: 'DEVOLUCAO',
      canal: 'AMAZON',
      quantidade: 3,
      etapa: 1,
      situacao: 'PENDENTE_CHEGADA',
      skus: ['A-1', 'B-2'],
    });
    expect(linhaD.data).toBe('2026-11-01T12:00:00.000Z');
    expect(linhaD.href).toBe(`/fluxo/devolucoes/${d.codigo}`);
  });

  it('ordena por data nos dois sentidos', async () => {
    const d = await criarDevolucaoTeste(db, operador);
    const r = await criarRetiradaTeste(db, operador, {
      itens: [{ eanLido: '1', quantidade: 1 }],
    });
    await datar(devolucoes, d.id, '2026-10-01T12:00:00Z');
    await datar(retiradasFull, r.id, '2026-10-05T12:00:00Z');
    expect(await codigos({ ordem: 'data_asc' })).toEqual([d.codigo, r.codigo]);
    expect(await codigos({ ordem: 'data_desc' })).toEqual([r.codigo, d.codigo]);
  });

  it('não lista devolução nem retirada apagadas, nem as conta', async () => {
    const d = await criarDevolucaoTeste(db, operador);
    const d2 = await criarDevolucaoTeste(db, operador);
    const r = await criarRetiradaTeste(db, operador, {
      itens: [{ eanLido: '1', quantidade: 1 }],
    });
    await db.update(devolucoes).set({ apagadaEm: new Date() }).where(eq(devolucoes.id, d.id));
    await db.update(retiradasFull).set({ apagadaEm: new Date() }).where(eq(retiradasFull.id, r.id));
    const res = await consultar();
    expect(res.linhas.map((l) => l.codigo)).toEqual([d2.codigo]);
    expect(res.total).toBe(1);
    expect(res.contagem.total).toBe(1);
  });

  it('(extra) o nome do produto: o do cadastro; sem cadastro, o título do anúncio do ML; sem nenhum, nulo; e a busca acha pelos dois', async () => {
    await criarProdutoTeste(db, { sku: 'NM-CAD', descricao: 'Fone Bluetooth Premium com estojo' });
    const comCadastro = await criarDevolucaoTeste(db, operador, {
      pedido: 'NM-PED-1',
      itens: [
        { sku: 'NM-CAD', quantidade: 1 },
        { sku: 'NM-OUTRO', quantidade: 1 },
      ],
    });
    const soAnuncio = await criarDevolucaoTeste(db, operador, { pedido: 'NM-PED-2', itens: [{ sku: 'nm-ml', quantidade: 1 }] });
    const semNada = await criarDevolucaoTeste(db, operador, { pedido: 'NM-PED-3', itens: [{ sku: 'NM-VAZIO', quantidade: 1 }] });
    await db.insert(vendasMl).values([
      {
        pedidoId: 'NM-PED-2',
        atualizadaEm: new Date(),
        itens: [
          { anuncioId: 'MLB1', titulo: 'Cabo USB-C 2m reforçado', sku: 'NM-ML', variacaoId: null, quantidade: 1, valorUnitario: 10 },
          { anuncioId: 'MLB2', titulo: 'Capinha transparente', sku: 'NM-OUTRO-ANUNCIO', variacaoId: null, quantidade: 1, valorUnitario: 5 },
        ],
      },
      // O título do anúncio não vence o cadastro.
      {
        pedidoId: 'NM-PED-1',
        atualizadaEm: new Date(),
        itens: [{ anuncioId: 'MLB3', titulo: 'Título do anúncio do fone', sku: 'NM-CAD', variacaoId: null, quantidade: 1, valorUnitario: 99 }],
      },
    ]);
    const r = await criarRetiradaTeste(db, operador, { itens: [{ eanLido: '777000', descricao: 'Teclado mecânico', quantidade: 1 }] });

    const res = await consultar();
    const linha = (c: string) => res.linhas.find((l) => l.codigo === c)!;
    expect(linha(comCadastro.codigo).skus).toEqual(['NM-CAD', 'NM-OUTRO']);
    expect(linha(comCadastro.codigo).nomes).toEqual(['Fone Bluetooth Premium com estojo', null]);
    expect(linha(soAnuncio.codigo).nomes).toEqual(['Cabo USB-C 2m reforçado']);
    expect(linha(semNada.codigo).nomes).toEqual([null]);
    expect(linha(r.codigo).nomes).toEqual(['Teclado mecânico']);

    expect(await codigos({ q: 'bluetooth premium' })).toEqual([comCadastro.codigo]);
    expect(await codigos({ q: 'USB-C 2M' })).toEqual([soAnuncio.codigo]);
    expect(await codigos({ q: 'capinha' })).toEqual([soAnuncio.codigo]);
    expect(await codigos({ q: 'teclado' })).toEqual([r.codigo]);
    expect(await codigos({ q: 'nome-que-nao-existe' })).toEqual([]);
  });

  it('busca por ref, NF, SKU, EAN, pedido e rastreio, sem diferenciar maiúsculas', async () => {
    const produto = await criarProdutoTeste(db, {
      sku: 'FONE-77',
      descricao: 'Fone Azul',
      ean: '7891234500017',
    });
    void produto;
    const d1 = await criarDevolucaoTeste(db, operador, {
      pedido: 'PED-XYZ-1',
      rastreio: 'BR123RASTRO',
      itens: [{ sku: 'FONE-77', quantidade: 1 }],
    });
    const d2 = await criarDevolucaoTeste(db, operador, {
      itens: [{ sku: 'CABO-9', quantidade: 1 }],
    });
    const r = await criarRetiradaTeste(db, operador, {
      itens: [{ eanLido: '555123', descricao: 'Mouse sem fio', quantidade: 1 }],
    });
    await db.insert(notasFiscais).values({
      tipo: 'DEVOLUCAO_VENDA',
      devolucaoId: d2.id,
      ambiente: 'HOMOLOGACAO',
      numero: '45678',
      situacao: 'AUTORIZADA',
      referenciaEmissor: 'refe33nf1',
    });
    expect(await codigos({ q: d1.codigo.toLowerCase() })).toEqual([d1.codigo]);
    expect(await codigos({ q: '45678' })).toEqual([d2.codigo]);
    expect(await codigos({ q: 'fone-77' })).toEqual([d1.codigo]);
    expect(await codigos({ q: 'cabo' })).toEqual([d2.codigo]);
    expect(await codigos({ q: 'ped-xyz' })).toEqual([d1.codigo]);
    expect(await codigos({ q: 'br123rastro' })).toEqual([d1.codigo]);
    expect(await codigos({ q: '555123' })).toEqual([r.codigo]);
    expect(await codigos({ q: 'mouse' })).toEqual([r.codigo]);
    expect(await codigos({ q: 'nada-disso' })).toEqual([]);
  });

  it('o texto da busca é literal: % e _ não viram curinga e aspas não quebram a consulta', async () => {
    await criarDevolucaoTeste(db, operador, {
      itens: [{ sku: 'ABC-1', quantidade: 1 }],
    });
    expect(await codigos({ q: '%' })).toEqual([]);
    expect(await codigos({ q: 'A_C' })).toEqual([]);
    expect(await codigos({ q: "'; drop table devolucoes; --" })).toEqual([]);
    expect((await consultar()).total).toBe(1);
  });

  it('filtra por período inclusivo (fuso de São Paulo)', async () => {
    const velha = await criarDevolucaoTeste(db, operador);
    const nova = await criarDevolucaoTeste(db, operador);
    const borda = await criarRetiradaTeste(db, operador, {
      itens: [{ eanLido: '1', quantidade: 1 }],
    });
    await datar(devolucoes, velha.id, '2026-09-10T15:00:00Z');
    await datar(devolucoes, nova.id, '2026-11-20T15:00:00Z');
    // 30/11 às 23:30 em São Paulo = 01/12 02:30 UTC: ainda é dia 30.
    await datar(retiradasFull, borda.id, '2026-12-01T02:30:00Z');
    expect(await codigos({ de: '2026-11-01', ate: '2026-11-30' })).toEqual([borda.codigo, nova.codigo]);
    expect(await codigos({ de: '2026-11-21' })).toEqual([borda.codigo]);
    expect(await codigos({ ate: '2026-09-10' })).toEqual([velha.codigo]);
    expect(await codigos({ de: '2026-11-20', ate: '2026-11-20' })).toEqual([nova.codigo]);
  });

  it('filtra por tipo, canal, etapa e status', async () => {
    const pend = await criarDevolucaoTeste(db, operador, { canal: 'SHOPEE' });
    const conf = await criarDevolucaoTeste(db, operador, { canal: 'MAGALU' });
    await db.update(devolucoes).set({ status: 'AGUARDANDO_CONFERENCIA' }).where(eq(devolucoes.id, conf.id));
    const rf = await criarRetiradaTeste(db, operador, {
      itens: [{ eanLido: '1', quantidade: 1 }],
    });
    const rfc = await criarRetiradaTeste(db, operador, {
      itens: [{ eanLido: '2', quantidade: 1 }],
      concluidaEm: new Date(),
    });
    expect((await codigos({ tipo: 'retirada' })).sort()).toEqual([rf.codigo, rfc.codigo].sort());
    expect((await codigos({ tipo: 'devolucao' })).sort()).toEqual([pend.codigo, conf.codigo].sort());
    expect(await codigos({ canal: 'MAGALU' })).toEqual([conf.codigo]);
    expect((await codigos({ canal: 'MERCADO_LIVRE' })).sort()).toEqual([rf.codigo, rfc.codigo].sort());
    expect(await codigos({ etapa: '1' })).toEqual([pend.codigo]);
    expect(await codigos({ etapa: '2' })).toEqual([conf.codigo]);
    expect(await codigos({ etapa: '3' })).toEqual([]);
    expect(await codigos({ status: 'RF_CONFERIDA' })).toEqual([rfc.codigo]);
    expect(await codigos({ status: 'AGUARDANDO_CONFERENCIA' })).toEqual([conf.codigo]);
  });

  it('os cartões: contam por grupo respeitando os outros filtros, e o grupo filtra a lista', async () => {
    const pend = await criarDevolucaoTeste(db, operador, { canal: 'SHOPEE' });
    const andamento = await criarDevolucaoTeste(db, operador, {
      canal: 'SHOPEE',
    });
    const concl = await criarDevolucaoTeste(db, operador, { canal: 'AMAZON' });
    const cancel = await criarDevolucaoTeste(db, operador, { canal: 'AMAZON' });
    const extrav = await criarDevolucaoTeste(db, operador, { canal: 'SHOPEE' });
    await db.update(devolucoes).set({ status: 'EM_CONFERENCIA' }).where(eq(devolucoes.id, andamento.id));
    await db.update(devolucoes).set({ status: 'CONCLUIDA' }).where(eq(devolucoes.id, concl.id));
    await db.update(devolucoes).set({ status: 'CANCELADA' }).where(eq(devolucoes.id, cancel.id));
    await db.update(devolucoes).set({ status: 'EXTRAVIADA' }).where(eq(devolucoes.id, extrav.id));
    const rfAberta = await criarRetiradaTeste(db, operador, {
      itens: [{ eanLido: '1', quantidade: 1 }],
    });
    const rfConf = await criarRetiradaTeste(db, operador, {
      itens: [{ eanLido: '2', quantidade: 1 }],
      concluidaEm: new Date(),
    });

    const todos = await consultar();
    expect(todos.contagem).toEqual({
      PENDENTES: 1,
      EM_ANDAMENTO: 2,
      CONCLUIDAS: 2,
      CANCELADAS: 2,
      total: 7,
    });
    // O Total continua somando tudo.
    expect(todos.contagem.PENDENTES + todos.contagem.EM_ANDAMENTO + todos.contagem.CONCLUIDAS + todos.contagem.CANCELADAS).toBe(
      todos.contagem.total,
    );

    const emAndamento = await consultar({ grupo: 'andamento' });
    expect(emAndamento.total).toBe(2);
    expect(emAndamento.linhas.map((l) => l.codigo).sort()).toEqual([andamento.codigo, rfAberta.codigo].sort());
    // O próprio cartão não zera os outros.
    expect(emAndamento.contagem).toEqual({
      PENDENTES: 1,
      EM_ANDAMENTO: 2,
      CONCLUIDAS: 2,
      CANCELADAS: 2,
      total: 7,
    });

    // (extra, 11/12) "Concluídas" é só o que terminou de verdade; canceladas e extraviadas têm o cartão delas.
    const concluidas = await consultar({ grupo: 'concluidas' });
    expect(concluidas.linhas.map((l) => l.codigo).sort()).toEqual([concl.codigo, rfConf.codigo].sort());
    const canceladas = await consultar({ grupo: 'canceladas' });
    expect(canceladas.total).toBe(2);
    expect(canceladas.linhas.map((l) => l.codigo).sort()).toEqual([cancel.codigo, extrav.codigo].sort());
    expect(pend.codigo).toBeTruthy();

    // Os outros filtros mudam os cartões.
    const soAmazon = await consultar({ canal: 'AMAZON' });
    expect(soAmazon.contagem).toEqual({
      PENDENTES: 0,
      EM_ANDAMENTO: 0,
      CONCLUIDAS: 1,
      CANCELADAS: 1,
      total: 2,
    });
  });

  it('etapa 5: devolução concluída com unidade em lote', async () => {
    const d = await criarDevolucaoTeste(db, operador);
    await db.update(devolucoes).set({ status: 'CONCLUIDA' }).where(eq(devolucoes.id, d.id));
    expect(await codigos({ etapa: '5' })).toEqual([]);
    const { id: fornecedorId } = await criarFornecedorCompletoTeste(db, {});
    const [item] = await db.select({ id: itensDevolucao.id }).from(itensDevolucao).where(eq(itensDevolucao.devolucaoId, d.id));
    await criarLoteTeste(db, { fornecedorId, itemIds: [item.id] });
    expect(await codigos({ etapa: '5' })).toEqual([d.codigo]);
  });

  it('pagina no servidor e ajusta a página que passa do fim', async () => {
    for (let i = 0; i < 17; i++) await criarDevolucaoTeste(db, operador);
    const p1 = await consultar();
    expect(p1).toMatchObject({
      total: 17,
      pagina: 1,
      porPagina: 15,
      totalPaginas: 2,
    });
    expect(p1.linhas).toHaveLength(15);
    const p2 = await consultar({ pagina: '2' });
    expect(p2.linhas).toHaveLength(2);
    const alem = await consultar({ pagina: '99' });
    expect(alem.pagina).toBe(2);
    expect(alem.linhas).toHaveLength(2);
    const p30 = await consultar({ por_pagina: '30' });
    expect(p30.linhas).toHaveLength(17);
    expect(p30.totalPaginas).toBe(1);
    // Sem repetir nem pular registros entre as páginas.
    expect(new Set([...p1.linhas, ...p2.linhas].map((l) => l.codigo)).size).toBe(17);
  });

  it('banco vazio: zero, uma página', async () => {
    const res = await consultar();
    expect(res).toMatchObject({
      total: 0,
      totalPaginas: 1,
      pagina: 1,
      linhas: [],
    });
    expect(res.contagem).toEqual({
      PENDENTES: 0,
      EM_ANDAMENTO: 0,
      CONCLUIDAS: 0,
      CANCELADAS: 0,
      total: 0,
    });
  });

  it('(E34) só mostra e conta a empresa do escopo: duas empresas disjuntas; o balde também vê as sem empresa', async () => {
    const empA = await criarEmpresaTeste(db, { nome: 'Planilha A' });
    const empB = await criarEmpresaTeste(db, { nome: 'Planilha B' });
    const balde = await criarEmpresaTeste(db, { nome: 'Planilha Balde', aClassificar: true });
    const dA = await criarDevolucaoTeste(db, operador, {}, empA);
    const rA = await criarRetiradaTeste(db, operador, { itens: [{ eanLido: '111', quantidade: 1 }], empresaId: empA });
    const dB = await criarDevolucaoTeste(db, operador, {}, empB);
    const rB = await criarRetiradaTeste(db, operador, { itens: [{ eanLido: '222', quantidade: 1 }], empresaId: empB });
    const semEmpresa = await criarDevolucaoTeste(db, operador, {}, empB);
    await db.update(devolucoes).set({ empresaId: null }).where(eq(devolucoes.id, semEmpresa.id));

    const escA = await escopoTeste(db, empA);
    const escB = await escopoTeste(db, empB);
    const escBalde = await escopoTeste(db, balde);
    const resA = await consultarPlanilha(db, escA, lerParametrosPlanilha({}));
    const resB = await consultarPlanilha(db, escB, lerParametrosPlanilha({}));
    expect(resA.linhas.map((l) => l.codigo).sort()).toEqual([dA.codigo, rA.codigo].sort());
    expect(resB.linhas.map((l) => l.codigo).sort()).toEqual([dB.codigo, rB.codigo].sort());
    expect(resA.total).toBe(2);
    expect(resA.contagem.total).toBe(2);
    expect(resB.contagem.total).toBe(2);
    // A busca não fura o escopo.
    expect((await consultarPlanilha(db, escA, lerParametrosPlanilha({ q: dB.codigo }))).total).toBe(0);
    // O balde vê a devolução ainda sem empresa, e só ela.
    expect((await consultarPlanilha(db, escBalde, lerParametrosPlanilha({}))).linhas.map((l) => l.codigo)).toEqual([semEmpresa.codigo]);

    const idsA = await idsDaPlanilha(db, escA);
    const idsB = await idsDaPlanilha(db, escB);
    expect(idsA).toEqual([dA.id]);
    expect(idsB).toEqual([dB.id]);
  });
});
