import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { empresas, retiradasFull } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { escopoDe } from '@/modules/empresas/escopo';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarEmpresaTeste, criarUsuarioDaEmpresa, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { criarRetiradaTeste, criarRetiradaV2 } from '../../../tests/helpers/fabricas-retiradas';
import { historicoDoGestor, quemDecidiu } from './historico-gestor';

const { db, sql } = criarDbTeste();
let A: string;
let B: string;
let gestor: UsuarioSessao;
let outroGestor: UsuarioSessao;
let opA: UsuarioSessao;
let guardou: UsuarioSessao;

async function escopo(id: string) {
  const [e] = await db.select().from(empresas).where(eq(empresas.id, id));
  return escopoDe({ id: e.id, nome: e.nome, contaBitbrain: e.contaBitbrain, aClassificar: e.aClassificar, ativa: e.ativa }, gestor);
}

beforeEach(async () => {
  await limparTabelas(sql);
  A = await criarEmpresaTeste(db, { nome: 'Empresa A' });
  B = await criarEmpresaTeste(db, { nome: 'Empresa B' });
  gestor = await criarUsuarioTeste(db, 'GESTOR');
  outroGestor = await criarUsuarioTeste(db, 'GESTOR');
  opA = await criarUsuarioDaEmpresa(db, 'OPERADOR', A);
  guardou = await criarUsuarioDaEmpresa(db, 'OPERADOR', A);
});
afterAll(async () => {
  await sql.end();
});

describe('historicoDoGestor com retiradas do fluxo 2 (E35)', () => {
  it('v2 decidida em qualquer situação (com quem decidiu, quem guardou e o tempo desde o envio); v1 só conferida; escopo', async () => {
    const enviada = new Date('2026-12-02T10:00:00Z');
    const guardar = await criarRetiradaV2(db, opA, {
      situacao: 'AGUARDANDO_GUARDAR',
      empresaId: A,
      gestor,
      decisao: [{ destino: 'BOM' }, { destino: 'PROBLEMA', motivo: 'USADO' }],
      enviadaAnaliseEm: enviada,
      analisadaEm: new Date('2026-12-02T12:00:00Z'),
    });
    const conferida = await criarRetiradaV2(db, opA, {
      situacao: 'CONFERIDA',
      empresaId: A,
      gestor: outroGestor,
      operador: guardou,
      decisao: 'PROBLEMA',
      enviadaAnaliseEm: new Date('2026-12-01T09:00:00Z'),
      analisadaEm: new Date('2026-12-01T10:00:00Z'),
    });
    const emAnalise = await criarRetiradaV2(db, opA, { situacao: 'AGUARDANDO_ANALISE', empresaId: A });
    const aberta = await criarRetiradaV2(db, opA, { situacao: 'ABERTA', empresaId: A });
    const deB = await criarRetiradaV2(db, opA, { situacao: 'AGUARDANDO_GUARDAR', empresaId: B, gestor });
    const v1 = await criarRetiradaTeste(db, opA, { itens: [{ descricao: 'Fone', quantidade: 1 }], empresaId: A });
    await sql`update itens_retirada_full set destino = 'BOM' where retirada_id = ${v1.id}`;
    await db.update(retiradasFull).set({ situacao: 'CONFERIDA', concluidaEm: new Date('2026-11-30T12:00:00Z') }).where(eq(retiradasFull.id, v1.id));
    const v1Aberta = await criarRetiradaTeste(db, opA, { itens: [{ descricao: 'Fone', quantidade: 1 }], empresaId: A });

    const todos = await historicoDoGestor(db, await escopo(A), { pagina: 1, porPagina: 15 });
    expect(todos.linhas.map((l) => l.codigo)).toEqual([guardar.codigo, conferida.codigo, v1.codigo]);
    for (const fora of [emAnalise, aberta, deB, v1Aberta]) expect(todos.linhas.map((l) => l.codigo)).not.toContain(fora.codigo);
    expect(todos.linhas[0]).toMatchObject({
      tipo: 'RETIRADA',
      status: 'AGUARDANDO_GUARDAR',
      decisao: 'MISTA',
      decidiuNome: gestor.nome,
      guardouNome: null,
      decididaEm: new Date('2026-12-02T12:00:00Z'),
      tempoAteDecidirMs: 2 * 3_600_000,
    });
    expect(todos.linhas[1]).toMatchObject({ status: 'CONFERIDA', decisao: 'PROBLEMA', decidiuNome: outroGestor.nome, guardouNome: guardou.nome, tempoAteDecidirMs: 3_600_000 });
    expect(todos.linhas[2]).toMatchObject({ decisao: 'BOM', decidiuNome: opA.nome, guardouNome: opA.nome });

    const porGestor = await historicoDoGestor(db, await escopo(A), { decididoPor: gestor.id, pagina: 1, porPagina: 15 });
    expect(porGestor.linhas.map((l) => l.codigo)).toEqual([guardar.codigo]);
    const porOperador = await historicoDoGestor(db, await escopo(A), { decididoPor: opA.id, pagina: 1, porPagina: 15 });
    expect(porOperador.linhas.map((l) => l.codigo)).toEqual([v1.codigo]);
    expect((await historicoDoGestor(db, await escopo(A), { decisao: 'PROBLEMA', pagina: 1, porPagina: 15 })).linhas.map((l) => l.codigo)).toEqual([conferida.codigo]);
    expect((await historicoDoGestor(db, await escopo(A), { decisao: 'MISTA', pagina: 1, porPagina: 15 })).linhas.map((l) => l.codigo)).toEqual([guardar.codigo]);
    expect(
      (await historicoDoGestor(db, await escopo(A), { de: new Date('2026-12-02T00:00:00Z'), pagina: 1, porPagina: 15 })).linhas.map((l) => l.codigo),
    ).toEqual([guardar.codigo]);
    expect((await historicoDoGestor(db, await escopo(B), { pagina: 1, porPagina: 15 })).linhas.map((l) => l.codigo)).toEqual([deB.codigo]);
  });

  it('"Quem decidiu" inclui o Gestor que só decidiu retiradas, sem repetir', async () => {
    await criarRetiradaV2(db, opA, { situacao: 'AGUARDANDO_GUARDAR', empresaId: A, gestor });
    await criarRetiradaV2(db, opA, { situacao: 'CONFERIDA', empresaId: A, gestor });
    await criarRetiradaV2(db, opA, { situacao: 'AGUARDANDO_GUARDAR', empresaId: B, gestor: outroGestor });
    expect(await quemDecidiu(db, await escopo(A))).toEqual([{ id: gestor.id, nome: gestor.nome }]);
  });
});
