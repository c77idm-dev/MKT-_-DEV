import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { devolucoes, empresas, itensDevolucao, retiradasFull } from '@/db/schema';
import { devolucaoV2Teste } from '@/modules/analise/apoio-testes';
import { decidirAnalise } from '@/modules/analise/decidir';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { escopoDe } from '@/modules/empresas/escopo';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarEmpresaTeste, criarUsuarioDaEmpresa, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { criarRetiradaTeste } from '../../../tests/helpers/fabricas-retiradas';
import { registrarEvento } from './eventos';
import { historicoDoGestor, quemDecidiu } from './historico-gestor';
import { linhaDoTempo } from './linha-do-tempo';

const { db, sql } = criarDbTeste();
const AGORA = new Date('2026-12-03T15:00:00Z');
let A: string;
let B: string;
let gestor: UsuarioSessao;
let opA: UsuarioSessao;
let outroOpA: UsuarioSessao;
let opB: UsuarioSessao;

async function escopo(id: string) {
  const [e] = await db.select().from(empresas).where(eq(empresas.id, id));
  return escopoDe({ id: e.id, nome: e.nome, contaBitbrain: e.contaBitbrain, aClassificar: e.aClassificar, ativa: e.ativa }, gestor);
}

beforeEach(async () => {
  await limparTabelas(sql);
  A = await criarEmpresaTeste(db, { nome: 'Empresa A' });
  B = await criarEmpresaTeste(db, { nome: 'Empresa B' });
  gestor = await criarUsuarioTeste(db, 'GESTOR');
  opA = await criarUsuarioDaEmpresa(db, 'OPERADOR', A);
  outroOpA = await criarUsuarioDaEmpresa(db, 'OPERADOR', A);
  opB = await criarUsuarioDaEmpresa(db, 'OPERADOR', B);
});
afterAll(async () => {
  await sql.end();
});

async function decidida() {
  const d = await devolucaoV2Teste(db, { status: 'AGUARDANDO_ANALISE', empresaId: A, criador: opA, operador: opA });
  const ev = (acao: string, usuarioId: string | null, dados: Record<string, unknown> = {}, minutos = 0) =>
    registrarEvento(db, { entidade: 'devolucao', entidadeId: d.id, acao, usuarioId, dados, em: new Date(AGORA.getTime() - 60_000 * (10 - minutos)) });
  await ev('recebida', opA.id, {}, 0);
  await ev('enviada_para_analise', opA.id, { fotos: 12 }, 1);
  await ev('nf_emitida', null, { numero: '123' }, 2);
  await ev('ml_resultado_ok_enviado', null, {}, 3);
  await ev('dossie_gerado', gestor.id, { paginas: 3 }, 4);
  await ev('unidade_no_lote', gestor.id, { lote: 'LOT-1' }, 5);
  await decidirAnalise(db, { devolucaoId: d.id, dadosVersao: 1, geral: { destino: 'BOM', motivo: null }, porUnidade: [], observacao: 'Sem uso' }, gestor, AGORA);
  return d;
}

describe('linhaDoTempo', () => {
  it('Gestor: tudo, da mais nova para a mais antiga, com quem e o detalhe', async () => {
    const d = await decidida();
    const itens = await linhaDoTempo(db, gestor, d.id, 'GESTOR');
    expect(itens.map((i) => i.acao)).toEqual(['analise_decidida', 'unidade_no_lote', 'dossie_gerado', 'ml_resultado_ok_enviado', 'nf_emitida', 'enviada_para_analise', 'recebida', 'criada']);
    expect(itens[0]).toMatchObject({ rotulo: 'Gestor decidiu o estoque', quem: gestor.nome, perfil: 'GESTOR', doUsuario: true });
    expect(itens[0].detalhe).toContain('Estoque Bom');
    expect(itens[0].detalhe).toContain('Obs.: "Sem uso"');
  });

  it('Operador que participou: sem eventos de NF, ML, lote e dossiê; o Gestor pedindo a visão do Gestor como Operador não muda nada', async () => {
    const d = await decidida();
    const itens = await linhaDoTempo(db, opA, d.id, 'GESTOR');
    expect(itens.map((i) => i.acao)).toEqual(['analise_decidida', 'enviada_para_analise', 'recebida', 'criada']);
    expect(itens[1]).toMatchObject({ doUsuario: true, detalhe: '12 fotos' });
    const texto = JSON.stringify(itens);
    for (const proibido of ['LOT-1', 'nf_emitida', 'ml_', 'dossie', 'paginas']) expect(texto).not.toContain(proibido);
  });

  it('Operador da empresa que não participou: nada; Operador de outra empresa: "não encontrada"', async () => {
    const d = await decidida();
    expect(await linhaDoTempo(db, outroOpA, d.id, 'OPERADOR')).toEqual([]);
    await expect(linhaDoTempo(db, opB, d.id, 'OPERADOR')).rejects.toThrow('Devolução não encontrada.');
  });

  it('eventos das unidades entram', async () => {
    const d = await decidida();
    const [u] = await db.select().from(itensDevolucao).where(eq(itensDevolucao.devolucaoId, d.id));
    await registrarEvento(db, { entidade: 'item', entidadeId: u.id, acao: 'item_conferido', usuarioId: opA.id, em: AGORA });
    expect((await linhaDoTempo(db, opA, d.id, 'OPERADOR')).map((i) => i.acao)).toContain('item_conferido');
  });

  // (extra) Bipar pelo EAN ou pelo SKU: a unidade lida pelo SKU mostra "lido pelo SKU", na visão do Operador e na do Gestor.
  it('"Unidade conferida" lida pelo SKU diz "lido pelo SKU"; pelo EAN, ou evento antigo sem o campo, não diz', async () => {
    const d = await decidida();
    const [u] = await db.select().from(itensDevolucao).where(eq(itensDevolucao.devolucaoId, d.id));
    await registrarEvento(db, { entidade: 'item', entidadeId: u.id, acao: 'item_conferido', usuarioId: opA.id, em: AGORA, dados: { codigoUsado: 'SKU', codigoLido: 'FONE-01' } });
    await registrarEvento(db, { entidade: 'item', entidadeId: u.id, acao: 'item_conferido', usuarioId: opA.id, em: AGORA, dados: { codigoUsado: 'EAN', codigoLido: '789' } });
    await registrarEvento(db, { entidade: 'item', entidadeId: u.id, acao: 'item_conferido', usuarioId: opA.id, em: AGORA });
    for (const [usuario, visao] of [[opA, 'OPERADOR'], [gestor, 'GESTOR']] as const) {
      const conferidos = (await linhaDoTempo(db, usuario, d.id, visao)).filter((i) => i.acao === 'item_conferido');
      expect(conferidos.map((i) => i.detalhe)).toEqual([null, null, '(lido pelo SKU)']);
    }
  });
});

describe('historicoDoGestor', () => {
  it('finalizadas da empresa (decididas, concluídas, retiradas conferidas), filtros e paginação', async () => {
    const bom = await decidida();
    const problema = await devolucaoV2Teste(db, { status: 'AGUARDANDO_GUARDAR', empresaId: A, criador: opA, operador: opA, gestor, destino: 'PROBLEMA' });
    await db.update(devolucoes).set({ analisadaEm: new Date('2026-12-01T12:00:00Z') }).where(eq(devolucoes.id, problema.id));
    const emAnalise = await devolucaoV2Teste(db, { status: 'AGUARDANDO_ANALISE', empresaId: A, criador: opA, operador: opA });
    const deB = await devolucaoV2Teste(db, { status: 'AGUARDANDO_GUARDAR', empresaId: B, criador: opB, operador: opB, gestor });
    const ret = await criarRetiradaTeste(db, opA, { itens: [{ descricao: 'Item', quantidade: 1 }], etiqueta: 'RF-ETQ', empresaId: A });
    await sql`update itens_retirada_full set destino = 'BOM' where retirada_id = ${ret.id}`;
    await db.update(retiradasFull).set({ situacao: 'CONFERIDA', concluidaEm: new Date('2026-11-30T12:00:00Z') }).where(eq(retiradasFull.id, ret.id));

    const todos = await historicoDoGestor(db, await escopo(A), { pagina: 1, porPagina: 15 });
    expect(todos.total).toBe(3);
    expect(todos.linhas.map((l) => l.codigo)).toEqual([bom.codigo, problema.codigo, ret.codigo]);
    expect(todos.linhas[0]).toMatchObject({ tipo: 'DEVOLUCAO', decisao: 'BOM', decidiuNome: gestor.nome });
    expect(todos.linhas[0].tempoAteDecidirMs).not.toBeNull();
    expect(todos.linhas[2]).toMatchObject({ tipo: 'RETIRADA', decisao: 'BOM', decidiuNome: opA.nome });
    expect(todos.linhas.map((l) => l.codigo)).not.toContain(emAnalise.codigo);
    expect(todos.linhas.map((l) => l.codigo)).not.toContain(deB.codigo);

    expect((await historicoDoGestor(db, await escopo(A), { decisao: 'PROBLEMA', pagina: 1, porPagina: 15 })).linhas.map((l) => l.codigo)).toEqual([problema.codigo]);
    expect(
      (await historicoDoGestor(db, await escopo(A), { de: new Date('2026-12-01T00:00:00Z'), ate: new Date('2026-12-02T00:00:00Z'), pagina: 1, porPagina: 15 })).linhas.map(
        (l) => l.codigo,
      ),
    ).toEqual([problema.codigo]);
    expect((await historicoDoGestor(db, await escopo(A), { decididoPor: opA.id, pagina: 1, porPagina: 15 })).linhas.map((l) => l.codigo)).toEqual([ret.codigo]);
    const pagina2 = await historicoDoGestor(db, await escopo(A), { pagina: 2, porPagina: 15 });
    expect(pagina2.linhas).toEqual([]);
    expect((await historicoDoGestor(db, await escopo(B), { pagina: 1, porPagina: 15 })).linhas.map((l) => l.codigo)).toEqual([deB.codigo]);
    expect(await quemDecidiu(db, await escopo(A))).toEqual([{ id: gestor.id, nome: gestor.nome }]);
  });
});
