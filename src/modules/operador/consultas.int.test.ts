import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { devolucoes, empresas, itensDevolucao, retiradasFull } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { devolucaoV2Teste, fotosV2Teste } from '@/modules/analise/apoio-testes';
import { escopoDe } from '@/modules/empresas/escopo';
import type { Escopo } from '@/modules/empresas/tipos';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarEmpresaTeste, criarUsuarioDaEmpresa, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { criarRetiradaV2 } from '../../../tests/helpers/fabricas-retiradas';
import { emAndamento, feitoNoPeriodo, idsDoOperadorNoEscopo, numerosDoDia, operadoresRecentes } from './consultas';

/** (extra) Consultas da aba Operador (Gestor): o que está em andamento, o que foi feito e os números do dia, por empresa. */
const { db, sql } = criarDbTeste();

let A: string;
let B: string;
let gestor: UsuarioSessao;
let X: UsuarioSessao;
let Y: UsuarioSessao;
let escA: Escopo;
let escB: Escopo;
const agora = () => new Date();
const diasAtras = (n: number) => new Date(Date.now() - n * 24 * 3600_000);

async function escopoEmpresa(id: string, usuario: UsuarioSessao): Promise<Escopo> {
  const [e] = await db.select().from(empresas).where(eq(empresas.id, id));
  return escopoDe({ id: e.id, nome: e.nome, contaBitbrain: e.contaBitbrain, aClassificar: e.aClassificar, ativa: e.ativa }, usuario);
}

beforeEach(async () => {
  await limparTabelas(sql);
  A = await criarEmpresaTeste(db, { nome: 'Empresa A' });
  B = await criarEmpresaTeste(db, { nome: 'Empresa B' });
  gestor = await criarUsuarioTeste(db, 'GESTOR');
  X = await criarUsuarioDaEmpresa(db, 'OPERADOR', A);
  Y = await criarUsuarioDaEmpresa(db, 'OPERADOR', A);
  escA = await escopoEmpresa(A, gestor);
  escB = await escopoEmpresa(B, gestor);
});
afterAll(async () => {
  await sql.end();
});

describe('emAndamento', () => {
  it('traz a devolução em conferência do operador com bipadas e fotos', async () => {
    const d = await devolucaoV2Teste(db, { status: 'EM_CONFERENCIA', empresaId: A, criador: gestor, operador: X, fotos: false });
    await fotosV2Teste(db, d.id, { tipos: ['PROD_FRENTE', 'PROD_VERSO', 'PROD_BASE'], usuarioId: X.id });
    await fotosV2Teste(db, d.id, { tipos: ['PROD_TOPO'], situacao: 'FALHOU', usuarioId: X.id }); // não pronta: não conta
    await db.update(itensDevolucao).set({ eanLido: '7890000000011' }).where(eq(itensDevolucao.devolucaoId, d.id));
    const itens = await emAndamento(db, escA);
    expect(itens).toHaveLength(1);
    const i = itens[0];
    expect(i).toMatchObject({ tipo: 'DEVOLUCAO', id: d.id, operadorId: X.id, operadorNome: X.nome, unidades: 1, bipadas: 1, correcaoPedida: false });
    expect(i.tipo === 'DEVOLUCAO' && i.fotos).toBe(3);
    expect(i.desde).toBeInstanceOf(Date);
  });

  it('traz a devolvida para correção sem operador', async () => {
    const d = await devolucaoV2Teste(db, { status: 'EM_CONFERENCIA', empresaId: A, criador: gestor, operador: X, fotos: false });
    await db.update(devolucoes).set({ conferenteId: null, correcaoPedidaEm: new Date(), correcaoPedidaMotivo: 'foto ruim' }).where(eq(devolucoes.id, d.id));
    const [i] = await emAndamento(db, escA);
    expect(i).toMatchObject({ tipo: 'DEVOLUCAO', id: d.id, operadorId: null, operadorNome: null, correcaoPedida: true });
  });

  it('traz a retirada aberta com a soma das quantidades', async () => {
    const r = await criarRetiradaV2(db, X, { situacao: 'ABERTA', empresaId: A, itens: [{ descricao: 'a', quantidade: 2 }, { descricao: 'b', quantidade: 3 }] });
    const itens = await emAndamento(db, escA);
    expect(itens).toHaveLength(1);
    expect(itens[0]).toMatchObject({ tipo: 'RETIRADA', id: r.id, operadorId: X.id, itens: 2, quantidade: 5 });
  });

  it('não traz nada da empresa B', async () => {
    await devolucaoV2Teste(db, { status: 'EM_CONFERENCIA', empresaId: B, criador: gestor, operador: X, fotos: false });
    await criarRetiradaV2(db, X, { situacao: 'ABERTA', empresaId: B });
    expect(await emAndamento(db, escA)).toEqual([]);
    expect(await emAndamento(db, escB)).toHaveLength(2);
  });
});

describe('feitoNoPeriodo', () => {
  const hoje = () => ({ de: new Date(Date.now() - 3600_000), ate: new Date(Date.now() + 3600_000) });

  it('a guardada hoje entra em Hoje, com bom e problema certos', async () => {
    const d = await devolucaoV2Teste(db, { status: 'AGUARDANDO_NF', empresaId: A, criador: gestor, operador: X, gestor, dados: { itens: [{ sku: 'SKU-TESTE', quantidade: 2 }] } });
    const [primeiro] = await db.select().from(itensDevolucao).where(eq(itensDevolucao.devolucaoId, d.id)).orderBy(itensDevolucao.unidade);
    await db.update(itensDevolucao).set({ destino: 'PROBLEMA', motivo: 'AVARIADO' }).where(eq(itensDevolucao.id, primeiro.id));
    const r = await feitoNoPeriodo(db, escA, { ...hoje(), pagina: 1 });
    expect(r.total).toBe(1);
    expect(r.linhas[0]).toMatchObject({ tipo: 'DEVOLUCAO', id: d.id, operadorId: X.id, bom: 1, problema: 1 });
  });

  it('a guardada há 10 dias só entra em 30d', async () => {
    const d = await devolucaoV2Teste(db, { status: 'AGUARDANDO_NF', empresaId: A, criador: gestor, operador: X, gestor });
    await db.update(devolucoes).set({ guardadaEm: diasAtras(10), conferidaEm: diasAtras(10) }).where(eq(devolucoes.id, d.id));
    expect((await feitoNoPeriodo(db, escA, { ...hoje(), pagina: 1 })).total).toBe(0);
    expect((await feitoNoPeriodo(db, escA, { de: diasAtras(29), ate: agora(), pagina: 1 })).total).toBe(1);
  });

  it('com operadorId de Y, a de X some', async () => {
    await devolucaoV2Teste(db, { status: 'AGUARDANDO_NF', empresaId: A, criador: gestor, operador: X, gestor });
    expect((await feitoNoPeriodo(db, escA, { ...hoje(), operadorId: Y.id, pagina: 1 })).total).toBe(0);
    expect((await feitoNoPeriodo(db, escA, { ...hoje(), operadorId: X.id, pagina: 1 })).total).toBe(1);
  });

  it('a do fluxo antigo (conferidaEm sem guardadaEm) entra, pelo conferente', async () => {
    const d = await devolucaoV2Teste(db, { status: 'AGUARDANDO_NF', empresaId: A, criador: gestor, operador: X, gestor });
    await db.update(devolucoes).set({ guardadaEm: null, guardadaPor: null, conferenteId: Y.id }).where(eq(devolucoes.id, d.id));
    const r = await feitoNoPeriodo(db, escA, { ...hoje(), pagina: 1 });
    expect(r.linhas.map((l) => [l.id, l.operadorId])).toEqual([[d.id, Y.id]]);
  });

  it('a retirada guardada entra pelo guardadaPor, e a de outra empresa não', async () => {
    const r = await criarRetiradaV2(db, X, { situacao: 'CONFERIDA', empresaId: A, operador: X, itens: [{ descricao: 'a', quantidade: 2, destino: 'BOM' }, { descricao: 'b', quantidade: 1, destino: 'PROBLEMA' }] });
    await db.update(retiradasFull).set({ guardadaEm: new Date(), guardadaPor: X.id }).where(eq(retiradasFull.id, r.id));
    await criarRetiradaV2(db, X, { situacao: 'CONFERIDA', empresaId: B, operador: X });
    const res = await feitoNoPeriodo(db, escA, { ...hoje(), pagina: 1 });
    expect(res.total).toBe(1);
    expect(res.linhas[0]).toMatchObject({ tipo: 'RETIRADA', id: r.id, operadorId: X.id, bom: 2, problema: 1 });
  });
});

describe('numerosDoDia', () => {
  it('conta o que cada operador enviou e guardou hoje; o envio de ontem 23:50 não conta', async () => {
    await devolucaoV2Teste(db, { status: 'AGUARDANDO_ANALISE', empresaId: A, criador: gestor, operador: X });
    await devolucaoV2Teste(db, { status: 'AGUARDANDO_ANALISE', empresaId: A, criador: gestor, operador: X });
    await devolucaoV2Teste(db, { status: 'AGUARDANDO_NF', empresaId: A, criador: gestor, operador: X, gestor });
    const ontem = await devolucaoV2Teste(db, { status: 'AGUARDANDO_ANALISE', empresaId: A, criador: gestor, operador: Y });
    // 20:50 de hoje em Brasília menos 1 dia = ontem, antes da meia-noite de Brasília (UTC−3).
    const agoraTeste = new Date('2026-12-11T15:00:00Z');
    const ontem2350 = new Date('2026-12-11T02:50:00Z');
    await db.update(devolucoes).set({ enviadaAnaliseEm: ontem2350 }).where(eq(devolucoes.id, ontem.id));
    const nums = await numerosDoDia(db, escA, new Date());
    const x = nums.find((n) => n.operadorId === X.id)!;
    expect(x).toMatchObject({ nome: X.nome, enviadas: 3, guardadas: 1 });
    expect(nums.find((n) => n.operadorId === Y.id)).toBeUndefined();
    // Com "agora" fixo em 11/12 15:00Z, o envio de 02:50Z (23:50 de 10/12 em Brasília) fica de fora.
    const fixos = await numerosDoDia(db, escA, agoraTeste);
    expect(fixos.find((n) => n.operadorId === Y.id)).toBeUndefined();
  });

  it('o tempo médio de conferência usa só as devoluções enviadas hoje', async () => {
    const d = await devolucaoV2Teste(db, { status: 'AGUARDANDO_ANALISE', empresaId: A, criador: gestor, operador: X });
    const fim = new Date();
    await db.update(devolucoes).set({ conferenciaIniciadaEm: new Date(fim.getTime() - 10 * 60_000), enviadaAnaliseEm: fim }).where(eq(devolucoes.id, d.id));
    const [x] = await numerosDoDia(db, escA, fim);
    expect(x.minutosMedioConferencia).toBe(10);
  });
});

describe('operadoresRecentes e idsDoOperadorNoEscopo', () => {
  it('lista X e Y, ordenados pelo nome, sem quem só trabalhou na empresa B', async () => {
    const Z = await criarUsuarioDaEmpresa(db, 'OPERADOR', B);
    await devolucaoV2Teste(db, { status: 'AGUARDANDO_ANALISE', empresaId: A, criador: gestor, operador: X });
    await criarRetiradaV2(db, Y, { situacao: 'ABERTA', empresaId: A });
    await devolucaoV2Teste(db, { status: 'AGUARDANDO_ANALISE', empresaId: B, criador: gestor, operador: Z });
    const r = await operadoresRecentes(db, escA, new Date());
    expect(r.map((o) => o.id).sort()).toEqual([X.id, Y.id].sort());
    expect([...r].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))).toEqual(r);
    expect(await idsDoOperadorNoEscopo(db, escB, new Date())).toHaveLength(1);
  });
});

describe('só contas de Operador (pedido de 15/12/2026)', () => {
  it('o trabalho feito por uma conta de Gestor não aparece em Agora, Feito, Hoje nem no filtro; o do Operador continua', async () => {
    const hoje = { de: new Date(Date.now() - 3600_000), ate: new Date(Date.now() + 3600_000) };
    // O Gestor (ex.: o desenvolvedor testando) confere, recebe uma retirada, envia e guarda.
    await devolucaoV2Teste(db, { status: 'EM_CONFERENCIA', empresaId: A, criador: gestor, operador: gestor, fotos: false });
    await criarRetiradaV2(db, gestor, { situacao: 'ABERTA', empresaId: A });
    await devolucaoV2Teste(db, { status: 'AGUARDANDO_ANALISE', empresaId: A, criador: gestor, operador: gestor });
    await devolucaoV2Teste(db, { status: 'AGUARDANDO_NF', empresaId: A, criador: gestor, operador: gestor, gestor });
    // O Operador X faz o mesmo tanto.
    const dX = await devolucaoV2Teste(db, { status: 'EM_CONFERENCIA', empresaId: A, criador: gestor, operador: X, fotos: false });
    await devolucaoV2Teste(db, { status: 'AGUARDANDO_ANALISE', empresaId: A, criador: gestor, operador: X });
    const gX = await devolucaoV2Teste(db, { status: 'AGUARDANDO_NF', empresaId: A, criador: gestor, operador: X, gestor });

    expect((await emAndamento(db, escA)).map((i) => i.id)).toEqual([dX.id]);
    expect((await feitoNoPeriodo(db, escA, { ...hoje, pagina: 1 })).linhas.map((l) => l.id)).toEqual([gX.id]);
    const nums = await numerosDoDia(db, escA, new Date());
    expect(nums.map((n) => n.operadorId)).toEqual([X.id]);
    expect((await operadoresRecentes(db, escA, new Date())).map((o) => o.id)).toEqual([X.id]);
  });
});

describe('o mesmo operador nas duas empresas', () => {
  const agoraFixo = new Date('2026-12-11T15:00:00Z');
  const hojeFixo = { de: new Date('2026-12-11T12:00:00Z'), ate: new Date('2026-12-11T18:00:00Z') };
  const doDia = new Date('2026-12-11T14:00:00Z');

  it('numerosDoDia, operadoresRecentes e feitoNoPeriodo só contam o trabalho da empresa pedida', async () => {
    const Z = await criarUsuarioDaEmpresa(db, 'OPERADOR', A); // só trabalha na A
    // X em A: 1 enviada e 1 guardada hoje + 1 em conferência.
    const enviadaA = await devolucaoV2Teste(db, { status: 'AGUARDANDO_ANALISE', empresaId: A, criador: gestor, operador: X });
    const guardadaA = await devolucaoV2Teste(db, { status: 'AGUARDANDO_NF', empresaId: A, criador: gestor, operador: X, gestor });
    await devolucaoV2Teste(db, { status: 'EM_CONFERENCIA', empresaId: A, criador: gestor, operador: X, fotos: false });
    // X em B: 2 enviadas e 1 guardada hoje + 1 em conferência.
    const enviadaB1 = await devolucaoV2Teste(db, { status: 'AGUARDANDO_ANALISE', empresaId: B, criador: gestor, operador: X });
    const enviadaB2 = await devolucaoV2Teste(db, { status: 'AGUARDANDO_ANALISE', empresaId: B, criador: gestor, operador: X });
    const guardadaB = await devolucaoV2Teste(db, { status: 'AGUARDANDO_NF', empresaId: B, criador: gestor, operador: X, gestor });
    await devolucaoV2Teste(db, { status: 'EM_CONFERENCIA', empresaId: B, criador: gestor, operador: X, fotos: false });
    // Z trabalhou só na A.
    const zA = await devolucaoV2Teste(db, { status: 'AGUARDANDO_ANALISE', empresaId: A, criador: gestor, operador: Z });
    for (const d of [enviadaA, enviadaB1, enviadaB2, zA]) await db.update(devolucoes).set({ enviadaAnaliseEm: doDia }).where(eq(devolucoes.id, d.id));
    for (const d of [guardadaA, guardadaB]) await db.update(devolucoes).set({ enviadaAnaliseEm: doDia, guardadaEm: doDia, conferidaEm: doDia }).where(eq(devolucoes.id, d.id));

    const numsA = await numerosDoDia(db, escA, agoraFixo);
    expect(numsA.find((n) => n.operadorId === X.id)).toMatchObject({ enviadas: 2, guardadas: 1 }); // A: enviadaA + guardadaA; guardada conta enviada
    const numsB = await numerosDoDia(db, escB, agoraFixo);
    expect(numsB.find((n) => n.operadorId === X.id)).toMatchObject({ enviadas: 3, guardadas: 1 });
    expect(numsB.find((n) => n.operadorId === Z.id)).toBeUndefined();

    const recentesB = await operadoresRecentes(db, escB, agoraFixo);
    expect(recentesB.filter((o) => o.id === X.id)).toHaveLength(1);
    expect(recentesB.find((o) => o.id === Z.id)).toBeUndefined();

    const feitoA = await feitoNoPeriodo(db, escA, { ...hojeFixo, pagina: 1 });
    expect(feitoA.linhas.map((l) => l.id)).toEqual([guardadaA.id]);
    expect(feitoA.linhas.map((l) => l.id)).not.toContain(guardadaB.id);
  });
});
