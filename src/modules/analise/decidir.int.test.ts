import { and, asc, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { devolucoes, eventosHistorico, evidencias, itensDevolucao } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { definirEsperaDaLinhaParaTestes, MENSAGEM_LINHA_OCUPADA } from '@/modules/devolucoes/espera-da-linha';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarEmpresaTeste, criarUsuarioDaEmpresa, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { devolucaoV2Teste, fotosV2Teste } from './apoio-testes';
import { confirmarDecisaoAposEdicao, decidirAnalise, pedirCorrecao, type EntradaDecisao } from './decidir';
import { MENSAGEM_DADOS_MUDARAM } from './dominio';

const { db, sql } = criarDbTeste();
const AGORA = new Date('2026-12-03T15:00:00Z');
let empresa: string;
let gestor: UsuarioSessao;
let operador: UsuarioSessao;

beforeEach(async () => {
  await limparTabelas(sql);
  empresa = await criarEmpresaTeste(db, { nome: 'Empresa Análise' });
  gestor = await criarUsuarioTeste(db, 'GESTOR');
  operador = await criarUsuarioDaEmpresa(db, 'OPERADOR', empresa);
});
afterAll(async () => {
  await sql.end();
});

async function emAnalise(o: { unidades?: number; fotos?: false | 'PRONTA' | 'RECEBIDA' } = {}) {
  return devolucaoV2Teste(db, {
    status: 'AGUARDANDO_ANALISE',
    empresaId: empresa,
    criador: operador,
    operador,
    dados: { itens: [{ sku: 'SKU-AN', quantidade: o.unidades ?? 1 }] },
    fotos: o.fotos,
  });
}

async function linha(id: string) {
  const [d] = await db.select().from(devolucoes).where(eq(devolucoes.id, id));
  return d;
}
async function unidades(id: string) {
  return db.select().from(itensDevolucao).where(eq(itensDevolucao.devolucaoId, id)).orderBy(asc(itensDevolucao.unidade));
}
async function eventos(id: string, acao: string) {
  return db
    .select()
    .from(eventosHistorico)
    .where(and(eq(eventosHistorico.entidadeId, id), eq(eventosHistorico.acao, acao)))
    .orderBy(asc(eventosHistorico.id));
}

const bom = (devolucaoId: string, m: Partial<EntradaDecisao> = {}): EntradaDecisao => ({
  devolucaoId,
  dadosVersao: 1,
  geral: { destino: 'BOM', motivo: null },
  porUnidade: [],
  observacao: null,
  ...m,
});

describe('decidirAnalise', () => {
  it('Bom: unidades no Estoque Bom, Aguardando guardar, versão e evento com os hashes das fotos vistas', async () => {
    const d = await emAnalise({ unidades: 2 });
    const r = await decidirAnalise(db, bom(d.id, { observacao: '  Embalagem original.  ' }), gestor, AGORA);
    expect(r).toEqual({ decisaoVersao: 1, alterada: false });
    expect(await linha(d.id)).toMatchObject({
      status: 'AGUARDANDO_GUARDAR',
      decisaoVersao: 1,
      analisadaEm: AGORA,
      analisadaPor: gestor.id,
      analiseObservacao: 'Embalagem original.',
      editadaAposDecisaoEm: null,
    });
    expect((await unidades(d.id)).map((u) => [u.destino, u.motivo, u.status])).toEqual([
      ['BOM', null, 'PENDENTE'],
      ['BOM', null, 'PENDENTE'],
    ]);
    const [ev] = await eventos(d.id, 'analise_decidida');
    expect(ev).toMatchObject({ de: 'AGUARDANDO_ANALISE', para: 'AGUARDANDO_GUARDAR', usuarioId: gestor.id });
    const fotos = (ev.dados as { fotos: Record<string, string> }).fotos;
    expect(Object.keys(fotos)).toHaveLength(12);
    const [frente] = await db.select().from(evidencias).where(eq(evidencias.id, d.fotos.PROD_FRENTE!));
    expect(fotos.PROD_FRENTE).toBe(frente.sha256Final);
  });

  it('Problema exige motivo; com motivo grava o motivo', async () => {
    const d = await emAnalise();
    await expect(decidirAnalise(db, bom(d.id, { geral: { destino: 'PROBLEMA', motivo: null } }), gestor, AGORA)).rejects.toThrow('Escolha o motivo do problema.');
    await decidirAnalise(db, bom(d.id, { geral: { destino: 'PROBLEMA', motivo: 'AVARIADO' } }), gestor, AGORA);
    expect((await unidades(d.id)).map((u) => [u.destino, u.motivo])).toEqual([['PROBLEMA', 'AVARIADO']]);
  });

  it('mista por unidade; a ausente fica sem estoque', async () => {
    const d = await emAnalise({ unidades: 3 });
    const [u1, u2, u3] = await unidades(d.id);
    await db.update(itensDevolucao).set({ motivo: 'AUSENTE' }).where(eq(itensDevolucao.id, u3.id));
    await decidirAnalise(db, bom(d.id, { porUnidade: [{ itemId: u2.id, destino: 'PROBLEMA', motivo: 'USADO' }] }), gestor, AGORA);
    const depois = await unidades(d.id);
    expect(depois.map((u) => [u.id, u.destino, u.motivo])).toEqual([
      [u1.id, 'BOM', null],
      [u2.id, 'PROBLEMA', 'USADO'],
      [u3.id, null, 'AUSENTE'],
    ]);
    // A ausente não aceita destino.
    await expect(
      decidirAnalise(db, bom(d.id, { porUnidade: [{ itemId: u3.id, destino: 'BOM', motivo: null }] }), gestor, AGORA),
    ).rejects.toThrow('Unidade ausente não tem estoque.');
  });

  it('pacote todo ausente: o Gestor só confirma, sem fotos exigidas', async () => {
    const d = await emAnalise({ fotos: false });
    await db.update(itensDevolucao).set({ motivo: 'AUSENTE' }).where(eq(itensDevolucao.devolucaoId, d.id));
    await decidirAnalise(db, bom(d.id, { geral: null }), gestor, AGORA);
    expect(await linha(d.id)).toMatchObject({ status: 'AGUARDANDO_GUARDAR' });
    expect((await unidades(d.id)).map((u) => [u.destino, u.motivo])).toEqual([[null, 'AUSENTE']]);
  });

  it('mudar a decisão em Aguardando guardar: sobe a versão, evento com antes e depois, zera o "editada"', async () => {
    const d = await emAnalise();
    await decidirAnalise(db, bom(d.id), gestor, AGORA);
    await db.update(devolucoes).set({ editadaAposDecisaoEm: AGORA }).where(eq(devolucoes.id, d.id));
    const r = await decidirAnalise(db, bom(d.id, { geral: { destino: 'PROBLEMA', motivo: 'COM_DEFEITO' }, observacao: 'Tela trincada' }), gestor, AGORA);
    expect(r).toEqual({ decisaoVersao: 2, alterada: true });
    expect(await linha(d.id)).toMatchObject({ status: 'AGUARDANDO_GUARDAR', decisaoVersao: 2, editadaAposDecisaoEm: null, analiseObservacao: 'Tela trincada' });
    const [ev] = await eventos(d.id, 'analise_decisao_alterada');
    expect(ev.dados).toMatchObject({
      antes: { unidades: [{ unidade: 1, destino: 'BOM', motivo: null }] },
      depois: { unidades: [{ unidade: 1, destino: 'PROBLEMA', motivo: 'COM_DEFEITO' }], observacao: 'Tela trincada' },
      decisaoVersao: 2,
    });
  });

  it('dadosVersao velha é recusada (o Operador editou)', async () => {
    const d = await emAnalise();
    await expect(decidirAnalise(db, bom(d.id, { dadosVersao: 0 }), gestor, AGORA)).rejects.toThrow(MENSAGEM_DADOS_MUDARAM);
    expect(await linha(d.id)).toMatchObject({ status: 'AGUARDANDO_ANALISE', decisaoVersao: 0 });
  });

  it('recusa foto não pronta e foto que falta', async () => {
    const d = await emAnalise({ fotos: 'RECEBIDA' });
    await expect(decidirAnalise(db, bom(d.id), gestor, AGORA)).rejects.toThrow(/Ainda há fotos que não estão prontas \(Frente/);
    const sem = await emAnalise({ fotos: false });
    await fotosV2Teste(db, sem.id, { tipos: ['PROD_FRENTE'] });
    await expect(decidirAnalise(db, bom(sem.id), gestor, AGORA)).rejects.toThrow(/Verso/);
    // Sem o Defeito (opcional) decide.
    const semDefeito = await emAnalise({ fotos: false });
    await fotosV2Teste(db, semDefeito.id, { tipos: ['PROD_FRENTE', 'PROD_VERSO', 'PROD_LADO_E', 'PROD_LADO_D', 'PROD_TOPO', 'PROD_BASE', 'PROD_EMBALAGEM', 'ETIQ_1', 'ETIQ_2', 'ETIQ_3', 'CODIGO_BARRAS'] });
    await expect(decidirAnalise(db, bom(semDefeito.id), gestor, AGORA)).resolves.toMatchObject({ decisaoVersao: 1 });
  });

  it('recusa unidade de outra devolução e fluxo antigo; só o Gestor decide; fora do status recusa', async () => {
    const d = await emAnalise();
    const outra = await emAnalise();
    const [uOutra] = await unidades(outra.id);
    await expect(
      decidirAnalise(db, bom(d.id, { porUnidade: [{ itemId: uOutra.id, destino: 'BOM', motivo: null }] }), gestor, AGORA),
    ).rejects.toThrow('Unidade não encontrada nesta devolução.');
    expect((await unidades(outra.id))[0].destino).toBeNull();
    await expect(decidirAnalise(db, bom(d.id), operador, AGORA)).rejects.toThrow('Só o Gestor decide a análise.');
    await expect(decidirAnalise(db, bom(d.id), await criarUsuarioTeste(db, 'FISCAL'), AGORA)).rejects.toThrow('Só o Gestor decide a análise.');
    const noNf = await devolucaoV2Teste(db, { status: 'AGUARDANDO_NF', empresaId: empresa, criador: operador, operador, gestor });
    await expect(decidirAnalise(db, bom(noNf.id), gestor, AGORA)).rejects.toThrow(/já guardou/);
  });

  it('a apagada e a inexistente respondem "não encontrada"', async () => {
    const d = await emAnalise();
    await db.update(devolucoes).set({ apagadaEm: AGORA }).where(eq(devolucoes.id, d.id));
    await expect(decidirAnalise(db, bom(d.id), gestor, AGORA)).rejects.toThrow('Devolução não encontrada.');
    await expect(decidirAnalise(db, bom('00000000-0000-4000-8000-000000000000'), gestor, AGORA)).rejects.toThrow('Devolução não encontrada.');
    await expect(decidirAnalise(db, bom('nao-uuid'), gestor, AGORA)).rejects.toThrow('Devolução não encontrada.');
  });
});

describe('concorrência', () => {
  afterEach(() => definirEsperaDaLinhaParaTestes());

  it('corrida decidir × editar: com a edição antes, a decisão é recusada; depois, a edição fica registrada', async () => {
    const d = await emAnalise();
    let soltar!: () => void;
    const segurar = new Promise<void>((ok) => (soltar = ok));
    let travou!: () => void;
    const jaTravou = new Promise<void>((ok) => (travou = ok));
    // A "edição do Operador": trava a linha primeiro e sobe dados_versao (o que aoMudarPacote faz).
    const editar = sql.begin(async (tx) => {
      await tx`select id from devolucoes where id = ${d.id} for update`;
      travou();
      await segurar;
      await tx`update devolucoes set dados_versao = dados_versao + 1 where id = ${d.id}`;
    });
    await jaTravou;
    const decidir = decidirAnalise(db, bom(d.id), gestor, AGORA);
    setTimeout(soltar, 200);
    const [rEditar, rDecidir] = await Promise.allSettled([editar, decidir]);
    expect(rEditar.status).toBe('fulfilled');
    expect(rDecidir.status).toBe('rejected');
    expect((rDecidir as PromiseRejectedResult).reason.message).toBe(MENSAGEM_DADOS_MUDARAM);
    expect(await linha(d.id)).toMatchObject({ status: 'AGUARDANDO_ANALISE', dadosVersao: 2, decisaoVersao: 0 });
  });

  it('linha presa (job do ML): a decisão desiste no lock_timeout com a mensagem, sem mudar nada', async () => {
    definirEsperaDaLinhaParaTestes(300);
    const d = await emAnalise();
    let soltar!: () => void;
    const segurar = new Promise<void>((ok) => (soltar = ok));
    let travou!: () => void;
    const jaTravou = new Promise<void>((ok) => (travou = ok));
    const presa = sql.begin(async (tx) => {
      await tx`select id from devolucoes where id = ${d.id} for update`;
      travou();
      await segurar;
    });
    await jaTravou;
    const inicio = Date.now();
    await expect(decidirAnalise(db, bom(d.id), gestor, AGORA)).rejects.toThrow(MENSAGEM_LINHA_OCUPADA);
    expect(Date.now() - inicio).toBeLessThan(3000);
    soltar();
    await presa;
    expect(await linha(d.id)).toMatchObject({ status: 'AGUARDANDO_ANALISE', decisaoVersao: 0 });
    await expect(decidirAnalise(db, bom(d.id), gestor, AGORA)).resolves.toMatchObject({ decisaoVersao: 1 });
  });

  it('duas decisões ao mesmo tempo: as duas passam em série e a versão sobe duas vezes', async () => {
    const d = await emAnalise();
    const r = await Promise.allSettled([decidirAnalise(db, bom(d.id), gestor, AGORA), decidirAnalise(db, bom(d.id), gestor, AGORA)]);
    expect(r.map((x) => x.status)).toEqual(['fulfilled', 'fulfilled']);
    expect(await linha(d.id)).toMatchObject({ decisaoVersao: 2 });
    expect(await eventos(d.id, 'analise_decidida')).toHaveLength(1);
    expect(await eventos(d.id, 'analise_decisao_alterada')).toHaveLength(1);
  });
});

describe('confirmarDecisaoAposEdicao', () => {
  it('zera o "editada depois da decisão" (libera o Guardei), com evento; repetida não faz nada; versão velha recusa', async () => {
    const d = await emAnalise();
    await decidirAnalise(db, bom(d.id), gestor, AGORA);
    await db.update(devolucoes).set({ editadaAposDecisaoEm: AGORA, dadosVersao: 2 }).where(eq(devolucoes.id, d.id));
    await expect(confirmarDecisaoAposEdicao(db, { devolucaoId: d.id, dadosVersao: 1 }, gestor, AGORA)).rejects.toThrow(MENSAGEM_DADOS_MUDARAM);
    await confirmarDecisaoAposEdicao(db, { devolucaoId: d.id, dadosVersao: 2 }, gestor, AGORA);
    expect(await linha(d.id)).toMatchObject({ editadaAposDecisaoEm: null, decisaoVersao: 1, status: 'AGUARDANDO_GUARDAR' });
    await confirmarDecisaoAposEdicao(db, { devolucaoId: d.id, dadosVersao: 2 }, gestor, AGORA);
    const ev = await eventos(d.id, 'analise_decisao_confirmada');
    expect(ev).toHaveLength(1);
    expect(ev[0].dados).toMatchObject({ dadosVersao: 2 });
    await expect(confirmarDecisaoAposEdicao(db, { devolucaoId: d.id, dadosVersao: 2 }, operador, AGORA)).rejects.toThrow('Só o Gestor');
  });
});

describe('pedirCorrecao', () => {
  it('volta ao Operador (Em conferência, trava livre), remove as fotos recusadas, grava o motivo e o evento', async () => {
    const d = await emAnalise();
    await pedirCorrecao(db, { devolucaoId: d.id, motivo: ' Etiqueta desfocada ', fotosRecusadas: ['ETIQ_2', 'ETIQ_2'] }, gestor, AGORA);
    expect(await linha(d.id)).toMatchObject({
      status: 'EM_CONFERENCIA',
      conferenteId: null,
      correcaoPedidaMotivo: 'Etiqueta desfocada',
      correcaoPedidaEm: AGORA,
      dadosVersao: 2,
    });
    const restantes = await db.select({ tipo: evidencias.tipo }).from(evidencias).where(eq(evidencias.devolucaoId, d.id));
    expect(restantes).toHaveLength(11);
    expect(restantes.map((r) => r.tipo)).not.toContain('ETIQ_2');
    const [ev] = await eventos(d.id, 'correcao_pedida');
    expect(ev).toMatchObject({ de: 'AGUARDANDO_ANALISE', para: 'EM_CONFERENCIA' });
    expect(ev.dados).toEqual({ motivo: 'Etiqueta desfocada', fotosRecusadas: ['ETIQ_2'], dadosVersao: 2 });
    expect(await eventos(d.id, 'evidencia_removida')).toHaveLength(1);
  });

  it('recusa motivo curto, foto que não é do pacote e fora de Aguardando análise', async () => {
    const d = await emAnalise();
    await expect(pedirCorrecao(db, { devolucaoId: d.id, motivo: 'ab', fotosRecusadas: [] }, gestor, AGORA)).rejects.toThrow(/de 3 a 500/);
    await expect(pedirCorrecao(db, { devolucaoId: d.id, motivo: 'x'.repeat(501), fotosRecusadas: [] }, gestor, AGORA)).rejects.toThrow(/de 3 a 500/);
    await expect(pedirCorrecao(db, { devolucaoId: d.id, motivo: 'Refazer', fotosRecusadas: ['FOTO_1_ETIQUETA'] }, gestor, AGORA)).rejects.toThrow('Foto recusada inválida.');
    await expect(pedirCorrecao(db, { devolucaoId: d.id, motivo: 'Refazer', fotosRecusadas: [] }, operador, AGORA)).rejects.toThrow('Só o Gestor');
    await decidirAnalise(db, bom(d.id), gestor, AGORA);
    await expect(pedirCorrecao(db, { devolucaoId: d.id, motivo: 'Refazer', fotosRecusadas: [] }, gestor, AGORA)).rejects.toThrow(/aguardando a análise/);
  });
});
