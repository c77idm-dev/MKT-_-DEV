import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { itensRetiradaFull, retiradasFull } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import type { Escopo } from '@/modules/empresas/tipos';
import { escopoPadraoTeste } from '../../../tests/apoio-e34e/escopo';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { criarRetiradaTeste, criarRetiradaV2 } from '../../../tests/helpers/fabricas-retiradas';
import { listarProblemasDeRetiradas, listarRetiradas } from './consultas';

const { db, sql } = criarDbTeste();
let operador: UsuarioSessao;
let escopo: Escopo;

beforeEach(async () => {
  await limparTabelas(sql);
  operador = await criarUsuarioTeste(db, 'OPERADOR');
  escopo = await escopoPadraoTeste(db);
});
afterAll(() => sql.end());

describe('(E35) listarProblemasDeRetiradas: no fluxo 2 só depois do "Guardei"', () => {
  it('v2 entra só Conferida; v1 continua Aberta e Conferida', async () => {
    const PROBLEMA = [{ destino: 'PROBLEMA' as const, motivo: 'USADO' as const }, { destino: 'BOM' as const }];
    const guardar = await criarRetiradaV2(db, operador, { situacao: 'AGUARDANDO_GUARDAR', decisao: PROBLEMA });
    const guardada = await criarRetiradaV2(db, operador, { situacao: 'CONFERIDA', decisao: PROBLEMA });
    const v1Aberta = await criarRetiradaTeste(db, operador, { itens: [{ descricao: 'Fone', quantidade: 1 }] });
    await db.update(itensRetiradaFull).set({ destino: 'PROBLEMA', motivo: 'AVARIADO' }).where(eq(itensRetiradaFull.retiradaId, v1Aberta.id));

    const { itens, total } = await listarProblemasDeRetiradas(db, escopo, { pagina: 1 });
    expect(total).toBe(2);
    expect(itens.map((i) => i.retiradaCodigo).sort()).toEqual([guardada.codigo, v1Aberta.codigo].sort());
    expect(itens.map((i) => i.retiradaCodigo)).not.toContain(guardar.codigo);
    expect(itens.find((i) => i.retiradaCodigo === guardada.codigo)).toMatchObject({ motivo: 'USADO', retiradaSituacao: 'CONFERIDA' });
  });
});

describe('(E35) listarRetiradas: filtro de situação', () => {
  it('sem filtro, todas; com filtro, só a situação pedida (inclusive as novas), com o total certo', async () => {
    const analise = await criarRetiradaV2(db, operador, { situacao: 'AGUARDANDO_ANALISE' });
    const guardar = await criarRetiradaV2(db, operador, { situacao: 'AGUARDANDO_GUARDAR' });
    const aberta = await criarRetiradaV2(db, operador, { situacao: 'ABERTA' });
    const apagada = await criarRetiradaV2(db, operador, { situacao: 'AGUARDANDO_ANALISE' });
    await db.update(retiradasFull).set({ apagadaEm: new Date() }).where(eq(retiradasFull.id, apagada.id));

    expect((await listarRetiradas(db, escopo, { pagina: 1 })).total).toBe(3);
    const soAnalise = await listarRetiradas(db, escopo, { pagina: 1, situacao: 'AGUARDANDO_ANALISE' });
    expect(soAnalise).toMatchObject({ total: 1, retiradas: [{ codigo: analise.codigo, situacao: 'AGUARDANDO_ANALISE' }] });
    expect((await listarRetiradas(db, escopo, { pagina: 1, situacao: 'AGUARDANDO_GUARDAR' })).retiradas.map((r) => r.codigo)).toEqual([guardar.codigo]);
    expect((await listarRetiradas(db, escopo, { pagina: 1, situacao: 'ABERTA' })).retiradas.map((r) => r.codigo)).toEqual([aberta.codigo]);
    expect((await listarRetiradas(db, escopo, { pagina: 1, situacao: 'CONFERIDA' })).total).toBe(0);
    expect((await listarRetiradas(db, escopo, { pagina: 1, situacao: null })).total).toBe(3);
  });
});
