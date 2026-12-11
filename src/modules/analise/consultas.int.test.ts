import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { devolucoes, empresas, itensDevolucao, reclamacoesMl } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { escopoDe } from '@/modules/empresas/escopo';
import { registrarEvento } from '@/modules/historico/eventos';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarEmpresaTeste, criarUsuarioDaEmpresa, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { devolucaoV2Teste } from './apoio-testes';
import { contagemParaDecidir, detalheDaAnalise, filaDeAnalise } from './consultas';

const { db, sql } = criarDbTeste();
let A: string;
let B: string;
let gestor: UsuarioSessao;
let opA: UsuarioSessao;
let opB: UsuarioSessao;

async function escopo(id: string, usuario: UsuarioSessao = gestor) {
  const [e] = await db.select().from(empresas).where(eq(empresas.id, id));
  return escopoDe({ id: e.id, nome: e.nome, contaBitbrain: e.contaBitbrain, aClassificar: e.aClassificar, ativa: e.ativa }, usuario);
}
async function v2(status: 'AGUARDANDO_ANALISE' | 'AGUARDANDO_GUARDAR' | 'EM_CONFERENCIA' | 'AGUARDANDO_NF', empresaId = A, o: { destino?: 'BOM' | 'PROBLEMA' } = {}) {
  return devolucaoV2Teste(db, { status, empresaId, criador: opA, operador: empresaId === A ? opA : opB, gestor, destino: o.destino });
}
async function urgente(devolucaoId: string) {
  await db.insert(reclamacoesMl).values({ claimId: randomUUID(), devolucaoId, sincronizadaEm: new Date(), urgente: true });
}

beforeEach(async () => {
  await limparTabelas(sql);
  A = await criarEmpresaTeste(db, { nome: 'Empresa A' });
  B = await criarEmpresaTeste(db, { nome: 'Empresa B' });
  gestor = await criarUsuarioTeste(db, 'GESTOR');
  opA = await criarUsuarioDaEmpresa(db, 'OPERADOR', A);
  opB = await criarUsuarioDaEmpresa(db, 'OPERADOR', B);
});
afterAll(async () => {
  await sql.end();
});

describe('filaDeAnalise e contagemParaDecidir', () => {
  it('(extra) o cartão traz quem enviou para análise (id e nome)', async () => {
    await v2('AGUARDANDO_ANALISE');
    const fila = await filaDeAnalise(db, await escopo(A));
    expect(fila.paraDecidir[0]).toMatchObject({ enviadaPorId: opA.id, enviadaPorNome: opA.nome });
  });

  it('(extra) a decidida traz quem decidiu (id e nome); a não decidida, nulos', async () => {
    await v2('AGUARDANDO_GUARDAR');
    await v2('AGUARDANDO_ANALISE');
    const fila = await filaDeAnalise(db, await escopo(A));
    expect(fila.aguardandoGuardar[0]).toMatchObject({ analisadaPorId: gestor.id, analisadaPorNome: gestor.nome });
    expect(fila.paraDecidir[0]).toMatchObject({ analisadaPorId: null, analisadaPorNome: null });
  });

  it('só a empresa do escopo; urgentes do ML primeiro, depois a enviada há mais tempo; apagada fora', async () => {
    const velha = await v2('AGUARDANDO_ANALISE');
    const nova = await v2('AGUARDANDO_ANALISE');
    const urg = await v2('AGUARDANDO_ANALISE');
    const apagada = await v2('AGUARDANDO_ANALISE');
    await v2('AGUARDANDO_ANALISE', B);
    await v2('EM_CONFERENCIA');
    await db.update(devolucoes).set({ enviadaAnaliseEm: new Date('2026-12-01T10:00:00Z') }).where(eq(devolucoes.id, velha.id));
    await db.update(devolucoes).set({ enviadaAnaliseEm: new Date('2026-12-02T10:00:00Z') }).where(eq(devolucoes.id, nova.id));
    await db.update(devolucoes).set({ enviadaAnaliseEm: new Date('2026-12-02T12:00:00Z') }).where(eq(devolucoes.id, urg.id));
    await db.update(devolucoes).set({ apagadaEm: new Date() }).where(eq(devolucoes.id, apagada.id));
    await urgente(urg.id);

    const fila = await filaDeAnalise(db, await escopo(A));
    expect(fila.paraDecidir.map((c) => c.codigo)).toEqual([urg.codigo, velha.codigo, nova.codigo]);
    expect(fila.paraDecidir[0]).toMatchObject({ urgenteML: true, fotosProntas: 12, unidades: 1, produto: 'SKU-TESTE', editada: false, decisao: null });
    expect(await contagemParaDecidir(db, await escopo(A))).toBe(3);
    expect(await contagemParaDecidir(db, await escopo(B))).toBe(1);
    expect((await filaDeAnalise(db, await escopo(B))).paraDecidir).toHaveLength(1);
    expect((await filaDeAnalise(db, await escopo(A), { urgenteSo: true })).paraDecidir.map((c) => c.codigo)).toEqual([urg.codigo]);
  });

  it('decididas: guarda vencida primeiro (antes da urgente do ML); a editada depois da decisão vai para Revisar', async () => {
    const AGORA = new Date('2026-12-03T15:00:00Z'); // 12:00 em São Paulo
    const hoje = await v2('AGUARDANDO_GUARDAR', A, { destino: 'PROBLEMA' });
    const ontem = await v2('AGUARDANDO_GUARDAR');
    const urg = await v2('AGUARDANDO_GUARDAR');
    const editada = await v2('AGUARDANDO_GUARDAR');
    await db.update(devolucoes).set({ analisadaEm: new Date('2026-12-03T13:00:00Z') }).where(eq(devolucoes.id, hoje.id));
    // 23:30 de 02/12 em São Paulo: venceu à meia-noite.
    await db.update(devolucoes).set({ analisadaEm: new Date('2026-12-03T02:30:00Z') }).where(eq(devolucoes.id, ontem.id));
    await db.update(devolucoes).set({ analisadaEm: new Date('2026-12-03T12:00:00Z') }).where(eq(devolucoes.id, urg.id));
    await db.update(devolucoes).set({ analisadaEm: new Date('2026-12-03T11:00:00Z'), editadaAposDecisaoEm: new Date() }).where(eq(devolucoes.id, editada.id));
    await urgente(urg.id);

    const fila = await filaDeAnalise(db, await escopo(A), {}, AGORA);
    expect(fila.aguardandoGuardar.map((c) => c.codigo)).toEqual([ontem.codigo, urg.codigo, hoje.codigo]);
    expect(fila.aguardandoGuardar[0]).toMatchObject({ guardaVencida: true, decisao: 'BOM' });
    expect(fila.aguardandoGuardar[2]).toMatchObject({ guardaVencida: false, decisao: 'PROBLEMA' });
    expect(fila.revisar.map((c) => c.codigo)).toEqual([editada.codigo]);
    expect(fila.revisar[0].editada).toBe(true);
    expect(fila.paraDecidir).toEqual([]);
  });

  it('mista e "editada depois do envio" em Para decidir', async () => {
    const d = await devolucaoV2Teste(db, { status: 'AGUARDANDO_GUARDAR', empresaId: A, criador: opA, operador: opA, gestor, dados: { itens: [{ sku: 'X', quantidade: 2 }] } });
    const [u] = await db.select().from(itensDevolucao).where(eq(itensDevolucao.devolucaoId, d.id)).limit(1);
    await db.update(itensDevolucao).set({ destino: 'PROBLEMA', motivo: 'USADO' }).where(eq(itensDevolucao.id, u.id));
    const e = await v2('AGUARDANDO_ANALISE');
    await registrarEvento(db, { entidade: 'devolucao', entidadeId: e.id, acao: 'pacote_editado_pelo_operador', usuarioId: opA.id, em: new Date(Date.now() + 1000) });
    const fila = await filaDeAnalise(db, await escopo(A));
    expect(fila.aguardandoGuardar[0]).toMatchObject({ decisao: 'MISTA', unidades: 2 });
    expect(fila.paraDecidir[0]).toMatchObject({ editada: true });
  });
});

describe('detalheDaAnalise', () => {
  it('as 12 fotos na ordem com link, as unidades e as versões; outra empresa responde "não encontrada"', async () => {
    const d = await v2('AGUARDANDO_ANALISE');
    const det = await detalheDaAnalise(db, gestor, d.id);
    expect(det.fotos.map((f) => f.tipo)).toEqual([
      'PROD_FRENTE',
      'PROD_VERSO',
      'PROD_LADO_E',
      'PROD_LADO_D',
      'PROD_TOPO',
      'PROD_BASE',
      'PROD_EMBALAGEM',
      'PROD_DEFEITO',
      'ETIQ_1',
      'ETIQ_2',
      'ETIQ_3',
      'CODIGO_BARRAS',
    ]);
    expect(det.fotos.every((f) => f.situacao === 'PRONTA' && typeof f.url === 'string')).toBe(true);
    expect(det.fotos[8].rotulo).toBe('Etiq. 1');
    expect(det).toMatchObject({ status: 'AGUARDANDO_ANALISE', dadosVersao: 1, decisaoVersao: 0, guardado: null, decisao: null });
    expect(det.unidades).toHaveLength(1);
    expect(det.unidades[0]).toMatchObject({ unidade: 1, sku: 'SKU-TESTE', ausente: false });
    await expect(detalheDaAnalise(db, opB, d.id)).rejects.toThrow('Devolução não encontrada.');
    await expect(detalheDaAnalise(db, opA, d.id)).resolves.toMatchObject({ codigo: d.codigo });
    await db.update(devolucoes).set({ apagadaEm: new Date() }).where(eq(devolucoes.id, d.id));
    await expect(detalheDaAnalise(db, gestor, d.id)).rejects.toThrow('Devolução não encontrada.');
  });
});
