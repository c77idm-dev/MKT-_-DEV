import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { devolucoes, empresas, empresasBackfillRelatorio, eventosHistorico, evidencias, reclamacoesMl, retiradasFull, usuariosEmpresas, vendasMl } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { criarDbTeste, limparTabelas } from '../../tests/helpers/db';
import { criarDevolucaoTeste, criarEmpresaTeste, criarUsuarioTeste } from '../../tests/helpers/fabricas';
import { criarRetiradaTeste } from '../../tests/helpers/fabricas-retiradas';

const { db, sql } = criarDbTeste();
let operador: UsuarioSessao;

const ARQUIVO_0023 = readFileSync('drizzle/0023_empresas_dados.sql', 'utf8');

/** Roda o SQL de dados da 0023 como o migrator faria (statement por statement, na mesma conexão). */
async function rodarBackfill(): Promise<void> {
  const partes = ARQUIVO_0023.split('--> statement-breakpoint').map((p) => p.trim()).filter(Boolean);
  await sql.begin(async (tx) => {
    for (const p of partes) await tx.unsafe(p);
  });
}

function codigoPg(erro: unknown): string | undefined {
  const e = erro as { code?: string; cause?: { code?: string } };
  return e.code ?? e.cause?.code;
}
async function codigoDoErro(promessa: PromiseLike<unknown>): Promise<string | undefined> {
  try {
    await promessa;
    return undefined;
  } catch (erro) {
    return codigoPg(erro);
  }
}

beforeEach(async () => {
  await limparTabelas(sql);
  operador = await criarUsuarioTeste(db, 'OPERADOR');
});
afterAll(async () => {
  await sql.end();
});

describe('0023: backfill de empresa (casos do contrato R2)', () => {
  async function cenario() {
    await sql`insert into contas_bitbrain (empresa, nome, seller_id, disponivel) values
      ('biociclo', '  Biociclo  ', '1', true), ('general', 'General', '2', true), ('velha', 'Conta Velha', '3', false),
      ('dup1', 'Mesma', '4', true), ('dup2', 'Mesma', '5', true)`;
    // Fora da lista do Bitbrain por um tempo, mas marcada para receber devoluções: a empresa continua ativa.
    await sql`insert into contas_bitbrain (empresa, nome, seller_id, disponivel, recebe_devolucoes) values ('pausada', 'Pausada', '6', false, true)`;
    const inicial = await criarEmpresaTeste(db, { nome: 'Pre-existente' });
    const nova = async (pedido: string) => {
      const d = await criarDevolucaoTeste(db, operador, { pedido, rastreio: `R${pedido}` }, inicial);
      await db.update(devolucoes).set({ empresaId: null }).where(eq(devolucoes.id, d.id));
      return d;
    };
    const recl = (devolucaoId: string, conta: string | null) =>
      db.insert(reclamacoesMl).values({ claimId: `c-${randomUUID()}`, devolucaoId, conta, sincronizadaEm: new Date() });
    const venda = (pedidoId: string, conta: string | null) => db.insert(vendasMl).values({ pedidoId, conta, atualizadaEm: new Date() });

    const d1 = await nova('P1'); // reclamação de uma conta
    await recl(d1.id, 'biociclo');
    const d2 = await nova('P2'); // só a venda
    await venda('P2', 'general');
    const d3 = await nova('P3'); // duas contas: ambígua
    await recl(d3.id, 'biociclo');
    await venda('P3', 'general');
    const d4 = await nova('P4'); // sem conta
    const d5 = await nova('P5'); // conta fora do cadastro
    await recl(d5.id, 'fantasma');
    const retirada = await criarRetiradaTeste(db, operador, { itens: [{ descricao: 'Item', quantidade: 1 }] });
    await db.update(retiradasFull).set({ empresaId: null }).where(eq(retiradasFull.id, retirada.id));
    const inativo = await criarUsuarioTeste(db, 'OPERADOR');
    await sql`update usuarios set ativo = false where id = ${inativo.id}`;
    const gestor = await criarUsuarioTeste(db, 'GESTOR');
    return { d1, d2, d3, d4, d5, retirada, inativo, gestor };
  }

  const empresaDe = async (id: string) => (await db.select({ e: devolucoes.empresaId }).from(devolucoes).where(eq(devolucoes.id, id)))[0].e;

  it('cria uma empresa por conta (indisponível fica inativa, nome com colisão ganha a conta) e o balde uma vez só', async () => {
    await cenario();
    await rodarBackfill();
    const todas = await db.select().from(empresas);
    const porConta = new Map(todas.filter((e) => e.contaBitbrain).map((e) => [e.contaBitbrain, e]));
    expect(porConta.get('biociclo')!.nome).toBe('Biociclo');
    expect(porConta.get('velha')!.ativa).toBe(false);
    expect(porConta.get('pausada')!.ativa).toBe(true);
    expect(porConta.get('general')!.ativa).toBe(true);
    expect([porConta.get('dup1')!.nome, porConta.get('dup2')!.nome]).toEqual(['Mesma (dup1)', 'Mesma (dup2)']);
    expect(todas.filter((e) => e.aClassificar)).toHaveLength(1);
  });

  it('atribui por conta; ambígua, sem conta e conta fora do cadastro vão ao balde', async () => {
    const c = await cenario();
    await rodarBackfill();
    const [bio] = await db.select().from(empresas).where(eq(empresas.contaBitbrain, 'biociclo'));
    const [gen] = await db.select().from(empresas).where(eq(empresas.contaBitbrain, 'general'));
    const [balde] = await db.select().from(empresas).where(eq(empresas.aClassificar, true));
    expect(await empresaDe(c.d1.id)).toBe(bio.id);
    expect(await empresaDe(c.d2.id)).toBe(gen.id);
    expect(await empresaDe(c.d3.id)).toBe(balde.id);
    expect(await empresaDe(c.d4.id)).toBe(balde.id);
    expect(await empresaDe(c.d5.id)).toBe(balde.id);
    const [r] = await db.select({ e: retiradasFull.empresaId }).from(retiradasFull).where(eq(retiradasFull.id, c.retirada.id));
    expect(r.e).toBe(balde.id);
  });

  it('grava o relatório em tabela (ambíguas, sem conta, retiradas, operadores)', async () => {
    const c = await cenario();
    await rodarBackfill();
    const linhas = await db.select().from(empresasBackfillRelatorio);
    const q = (chave: string) => linhas.filter((l) => l.chave === chave);
    // ambíguas: d3 (duas contas) e d5 (conta fora do cadastro); sem conta: d4
    expect(q('devolucoes_ambiguas')[0].quantidade).toBe(2);
    expect((q('devolucoes_ambiguas')[0].detalhe as { codigos: string[] }).codigos.sort()).toEqual([c.d3.codigo, c.d5.codigo].sort());
    expect(q('devolucoes_sem_conta')[0].quantidade).toBe(1);
    expect(q('retiradas_no_balde')[0].quantidade).toBe(1);
    expect(q('devolucoes_por_empresa').reduce((n, l) => n + l.quantidade, 0)).toBe(5);
    // 2+ empresas ativas: o balde fica para o Gestor triar.
    expect(q('balde_para_empresa_unica')[0].quantidade).toBe(0);
  });

  it('com uma empresa ativa só, o balde inteiro (devoluções e retiradas) vai para ela e o Operador a vê; repetir não muda nada', async () => {
    await sql`insert into contas_bitbrain (empresa, nome, seller_id, disponivel) values ('unica', 'Única', '1', true), ('morta', 'Morta', '2', false)`;
    const inicial = await criarEmpresaTeste(db, { nome: 'Pre-existente' });
    const semConta = await criarDevolucaoTeste(db, operador, { pedido: 'U1', rastreio: 'RU1' }, inicial);
    const ambigua = await criarDevolucaoTeste(db, operador, { pedido: 'U2', rastreio: 'RU2' }, inicial);
    await db.update(devolucoes).set({ empresaId: null });
    await db.insert(vendasMl).values({ pedidoId: 'U2', conta: 'unica', atualizadaEm: new Date() });
    await db.insert(reclamacoesMl).values({ claimId: `c-${randomUUID()}`, devolucaoId: ambigua.id, conta: 'morta', sincronizadaEm: new Date() });
    const retirada = await criarRetiradaTeste(db, operador, { itens: [{ descricao: 'Item', quantidade: 1 }], empresaId: inicial });
    await db.update(retiradasFull).set({ empresaId: null });
    await db.update(empresas).set({ ativa: false }).where(eq(empresas.id, inicial));

    await rodarBackfill();
    const [unica] = await db.select().from(empresas).where(eq(empresas.contaBitbrain, 'unica'));
    expect(await empresaDe(semConta.id)).toBe(unica.id);
    expect(await empresaDe(ambigua.id)).toBe(unica.id);
    const [r] = await db.select({ e: retiradasFull.empresaId }).from(retiradasFull).where(eq(retiradasFull.id, retirada.id));
    expect(r.e).toBe(unica.id);
    const vinculos = await db.select().from(usuariosEmpresas).where(eq(usuariosEmpresas.usuarioId, operador.id));
    expect(vinculos.map((v) => v.empresaId)).toEqual([unica.id]);
    const relatorio = async () => (await db.select().from(empresasBackfillRelatorio)).filter((l) => l.chave === 'balde_para_empresa_unica');
    expect((await relatorio())[0]).toMatchObject({ quantidade: 3, detalhe: { empresaId: unica.id, devolucoes: 2, retiradas: 1 } });

    await rodarBackfill();
    expect(await empresaDe(semConta.id)).toBe(unica.id);
    expect(await db.select().from(usuariosEmpresas)).toHaveLength(1);
    expect((await relatorio()).map((l) => l.quantidade).sort()).toEqual([0, 3]);
  });

  it('vincula só Operadores ativos às empresas ativas (sem o balde), com um evento por vínculo', async () => {
    const c = await cenario();
    await rodarBackfill();
    const ativas = (await db.select().from(empresas)).filter((e) => e.ativa && !e.aClassificar);
    const vinculos = await db.select().from(usuariosEmpresas);
    const doOperador = vinculos.filter((v) => v.usuarioId === operador.id).map((v) => v.empresaId).sort();
    expect(doOperador).toEqual(ativas.map((e) => e.id).sort());
    expect(vinculos.some((v) => v.usuarioId === c.inativo.id)).toBe(false);
    expect(vinculos.some((v) => v.usuarioId === c.gestor.id)).toBe(false);
    const eventos = await db.select().from(eventosHistorico).where(eq(eventosHistorico.acao, 'usuario_empresas_alteradas'));
    expect(eventos).toHaveLength(vinculos.length);
    expect(eventos.every((e) => e.entidade === 'usuario')).toBe(true);
  });

  it('é idempotente: rodar de novo não muda empresas, atribuições, vínculos nem eventos', async () => {
    const c = await cenario();
    await rodarBackfill();
    const foto = async () => ({
      empresas: (await db.select().from(empresas)).map((e) => `${e.nome}|${e.contaBitbrain}|${e.ativa}`).sort(),
      devolucoes: (await db.select({ id: devolucoes.id, e: devolucoes.empresaId }).from(devolucoes)).map((d) => `${d.id}|${d.e}`).sort(),
      vinculos: (await db.select().from(usuariosEmpresas)).length,
      eventos: (await db.select().from(eventosHistorico).where(eq(eventosHistorico.acao, 'usuario_empresas_alteradas'))).length,
    });
    const antes = await foto();
    await rodarBackfill();
    expect(await foto()).toEqual(antes);
    expect(c.d1.id).toBeTruthy();
  });

  it('não sobrescreve empresa já definida', async () => {
    const c = await cenario();
    const outra = await criarEmpresaTeste(db, { nome: 'Escolhida pelo Operador' });
    await db.update(devolucoes).set({ empresaId: outra }).where(eq(devolucoes.id, c.d1.id));
    await rodarBackfill();
    expect(await empresaDe(c.d1.id)).toBe(outra);
  });
});

describe('0025: fluxo, checks e índices', () => {
  it('as novas nascem no fluxo 2 (o default foi trocado depois do ADD COLUMN com default 1)', async () => {
    const [{ column_default: padrao }] = await sql<{ column_default: string }[]>`
      select column_default from information_schema.columns where table_name = 'devolucoes' and column_name = 'fluxo_versao'`;
    expect(padrao).toBe('2');
    const d = await criarDevolucaoTeste(db, operador);
    await db.update(devolucoes).set({ fluxoVersao: 2 }).where(eq(devolucoes.id, d.id));
    expect((await db.select({ f: devolucoes.fluxoVersao }).from(devolucoes).where(eq(devolucoes.id, d.id)))[0].f).toBe(2);
  });

  it('o código grava o fluxo do interruptor FLUXO_DAS_NOVAS nas devoluções novas (1 até a Frente A entregar a tela nova)', async () => {
    const [{ f }] = await db
      .select({ f: devolucoes.fluxoVersao })
      .from(devolucoes)
      .where(eq(devolucoes.id, (await (await import('@/modules/devolucoes/criar')).criarDevolucao(db, { canal: 'SHOPEE', pedido: 'PED-INT', reclamacaoId: null, rastreio: null, transportadora: null, motivoCliente: null, postadaEm: null, itens: [{ sku: 'S', quantidade: 1 }] }, { origem: 'MANUAL', usuario: operador, empresaId: await criarEmpresaTeste(db) })).id));
    expect(f).toBe((await import('@/modules/devolucoes/dominio')).FLUXO_DAS_NOVAS);
  });

  it('os status novos só existem no fluxo 2, e "guardar" exige decisão', async () => {
    const d = await criarDevolucaoTeste(db, operador); // fábrica antiga: fluxo 1
    const agora = new Date();
    expect(await codigoDoErro(db.update(devolucoes).set({ status: 'AGUARDANDO_ANALISE', enviadaAnaliseEm: agora }).where(eq(devolucoes.id, d.id)))).toBe('23514');
    await db.update(devolucoes).set({ fluxoVersao: 2 }).where(eq(devolucoes.id, d.id));
    expect(await codigoDoErro(db.update(devolucoes).set({ status: 'AGUARDANDO_ANALISE' }).where(eq(devolucoes.id, d.id)))).toBe('23514');
    expect(await codigoDoErro(db.update(devolucoes).set({ status: 'AGUARDANDO_GUARDAR', enviadaAnaliseEm: agora }).where(eq(devolucoes.id, d.id)))).toBe('23514');
    await db.update(devolucoes).set({ status: 'AGUARDANDO_GUARDAR', enviadaAnaliseEm: agora, analisadaEm: agora }).where(eq(devolucoes.id, d.id));
  });

  it('versões não podem ser negativas', async () => {
    const d = await criarDevolucaoTeste(db, operador);
    expect(await codigoDoErro(db.update(devolucoes).set({ dadosVersao: -1 }).where(eq(devolucoes.id, d.id)))).toBe('23514');
  });

  it('evidências: várias fotos de CHAT por devolução, uma por tipo do pacote; origem_chat só com tipo CHAT', async () => {
    const d = await criarDevolucaoTeste(db, operador);
    const base = { devolucaoId: d.id, tipoConteudo: 'image/jpeg', tamanhoOriginal: 10, sha256Original: 'a'.repeat(64) };
    const nova = (extra: Partial<typeof evidencias.$inferInsert>) => db.insert(evidencias).values({ ...base, idCliente: randomUUID(), tipo: 'CHAT', ...extra });
    await nova({ origemChat: true });
    await nova({ origemChat: true });
    await nova({ tipo: 'PROD_FRENTE' });
    expect(await codigoDoErro(nova({ tipo: 'PROD_FRENTE' }))).toBe('23505');
    await nova({ tipo: 'GUARDADO' });
    expect(await codigoDoErro(nova({ tipo: 'GUARDADO' }))).toBe('23505');
    expect(await codigoDoErro(nova({ tipo: 'PROD_VERSO', origemChat: true }))).toBe('23514');
  });
});

describe('0025: histórico imutável (gatilho)', () => {
  async function evento() {
    const [e] = await db.insert(eventosHistorico).values({ entidade: 'devolucao', entidadeId: randomUUID(), acao: 'criada' }).returning();
    return e;
  }

  it('UPDATE e DELETE são recusados', async () => {
    const e = await evento();
    expect(await codigoDoErro(db.update(eventosHistorico).set({ acao: 'outra' }).where(eq(eventosHistorico.id, e.id)))).toBe('P0001');
    expect(await codigoDoErro(db.delete(eventosHistorico).where(eq(eventosHistorico.id, e.id)))).toBe('P0001');
  });

  it('só o expurgo (app.expurgo ligado na transação) apaga', async () => {
    const e = await evento();
    await sql.begin(async (tx) => {
      await tx`select set_config('app.expurgo', 'on', true)`;
      await tx`delete from eventos_historico where id = ${e.id}`;
    });
    expect(await db.select().from(eventosHistorico).where(eq(eventosHistorico.id, e.id))).toHaveLength(0);
  });
});
