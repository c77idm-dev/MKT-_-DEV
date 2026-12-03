import { randomUUID } from 'node:crypto';
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { conversas, devolucoes, evidencias, itensDevolucao, mensagensDevolucao, reclamacoesMl } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { definirFilaParaTestes, FilaMemoria } from '@/modules/fila/fila';
import { listarEventos } from '@/modules/historico/eventos';
import { criarDevolucaoV2 } from '../../../tests/apoio-e34e/fabricas-v2';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarDevolucaoTeste, criarEmpresaTeste, criarUsuarioDaEmpresa, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { obterDadosCorrecao } from './correcoes-tela';
import { correcoesPermitidas } from './correcoes-permitidas';
import { desfazerChegada, reabrirConferencia } from './correcoes';
import { encerrarPendente } from './excecoes';
import { AVISOS_CORRECAO } from './avisos-correcao';
import { empresaDaContaML, mudarEmpresaDaDevolucao } from './mudar-empresa';

/** (E34, Frente E) Corrigir (Gestor) nos status novos e "Mudar de empresa". */
const { db, sql } = criarDbTeste();
const AGORA = new Date('2026-12-03T15:00:00Z');
let A: string;
let B: string;
let gestor: UsuarioSessao;
let operadorA: UsuarioSessao;

beforeEach(async () => {
  await limparTabelas(sql);
  definirFilaParaTestes(new FilaMemoria());
  A = await criarEmpresaTeste(db, { nome: 'Empresa A' });
  B = await criarEmpresaTeste(db, { nome: 'Empresa B' });
  gestor = await criarUsuarioTeste(db, 'GESTOR');
  operadorA = await criarUsuarioDaEmpresa(db, 'OPERADOR', A);
});
afterAll(() => sql.end());

async function linha(id: string) {
  const [d] = await db.select().from(devolucoes).where(eq(devolucoes.id, id));
  return d;
}

async function foto(devolucaoId: string, tipo: 'PROD_FRENTE' | 'CHAT') {
  await db.insert(evidencias).values({
    devolucaoId,
    tipo,
    tipoConteudo: 'image/jpeg',
    tamanhoOriginal: 10,
    sha256Original: 'a'.repeat(64),
    idCliente: randomUUID(),
    caminho: `dev/${randomUUID()}.jpg`,
    provedor: 'disco',
    situacaoProcessamento: 'PRONTA',
    ...(tipo === 'CHAT' ? { origemChat: true } : {}),
  });
}

describe('reabrir a conferência nos status novos (contrato §8.5)', () => {
  for (const status of ['AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR'] as const) {
    it(`${status} → Aguardando conferência: zera a análise, solta o destino (v2) e mantém as versões`, async () => {
      const d = await criarDevolucaoV2(db, { status, empresaId: A, criador: gestor, operador: operadorA, gestor, destino: 'PROBLEMA' });
      const antes = await linha(d.id);
      expect(correcoesPermitidas((await obterDadosCorrecao(db, gestor, d.id))!).reabrir).toBe(true);
      await reabrirConferencia(db, d.id, gestor, AGORA);
      const depois = await linha(d.id);
      expect(depois.status).toBe('AGUARDANDO_CONFERENCIA');
      expect(depois.enviadaAnaliseEm).toBeNull();
      expect(depois.enviadaAnalisePor).toBeNull();
      expect(depois.analisadaEm).toBeNull();
      expect(depois.analisadaPor).toBeNull();
      expect(depois.analiseObservacao).toBeNull();
      expect(depois.editadaAposDecisaoEm).toBeNull();
      expect(depois.guardadaEm).toBeNull();
      expect(depois.dadosVersao).toBe(antes.dadosVersao);
      expect(depois.decisaoVersao).toBe(antes.decisaoVersao);
      const itens = await db.select().from(itensDevolucao).where(eq(itensDevolucao.devolucaoId, d.id));
      expect(itens.every((i) => i.destino === null && i.motivo === null && i.status === 'PENDENTE')).toBe(true);
      const [evento] = (await listarEventos(db, 'devolucao', d.id)).filter((e) => e.acao === 'conferencia_reaberta');
      expect(evento.de).toBe(status);
      expect(evento.para).toBe('AGUARDANDO_CONFERENCIA');
      expect((evento.dados as { antes: Record<string, unknown> }).antes.enviadaAnaliseEm).toBeTruthy();
    });
  }

  it('no fluxo novo, a unidade ausente continua ausente ao reabrir', async () => {
    const d = await criarDevolucaoV2(db, { status: 'AGUARDANDO_ANALISE', empresaId: A, criador: gestor, operador: operadorA });
    await db.update(itensDevolucao).set({ motivo: 'AUSENTE' }).where(eq(itensDevolucao.devolucaoId, d.id));
    await reabrirConferencia(db, d.id, gestor, AGORA);
    const [item] = await db.select().from(itensDevolucao).where(eq(itensDevolucao.devolucaoId, d.id));
    expect(item.motivo).toBe('AUSENTE');
    expect(item.destino).toBeNull();
  });

  it('o fluxo antigo (v1) em Aguardando NF continua reabrindo sem mexer no destino', async () => {
    const d = await criarDevolucaoV2(db, { status: 'AGUARDANDO_NF', empresaId: A, criador: gestor, operador: operadorA, gestor });
    await db.update(devolucoes).set({ fluxoVersao: 1 }).where(eq(devolucoes.id, d.id));
    await reabrirConferencia(db, d.id, gestor, AGORA);
    const [item] = await db.select().from(itensDevolucao).where(eq(itensDevolucao.devolucaoId, d.id));
    expect(item.destino).toBe('BOM');
    expect(item.status).toBe('PENDENTE');
  });
});

describe('desfazer a chegada e cancelar nos status novos', () => {
  it('desfazer em Aguardando guardar: volta a Pendente de chegada, apaga as fotos do pacote e mantém as do chat', async () => {
    const d = await criarDevolucaoV2(db, { status: 'AGUARDANDO_GUARDAR', empresaId: A, criador: gestor, operador: operadorA, gestor });
    await foto(d.id, 'PROD_FRENTE');
    await foto(d.id, 'CHAT');
    await desfazerChegada(db, d.id, gestor, AGORA);
    const depois = await linha(d.id);
    expect(depois.status).toBe('PENDENTE_CHEGADA');
    expect(depois.analisadaEm).toBeNull();
    expect(depois.enviadaAnaliseEm).toBeNull();
    const restantes = await db.select({ tipo: evidencias.tipo }).from(evidencias).where(eq(evidencias.devolucaoId, d.id));
    expect(restantes.map((r) => r.tipo)).toEqual(['CHAT']);
  });

  for (const status of ['AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR'] as const) {
    it(`cancelar em ${status}`, async () => {
      const d = await criarDevolucaoV2(db, { status, empresaId: A, criador: gestor, operador: operadorA, gestor });
      await encerrarPendente(db, d.id, 'CANCELADA', 'Cliente desistiu', gestor, AGORA);
      expect((await linha(d.id)).status).toBe('CANCELADA');
    });
  }

  it('o Operador não acha a devolução de outra empresa para cancelar ("não encontrada")', async () => {
    const operadorB = await criarUsuarioDaEmpresa(db, 'OPERADOR', B);
    const d = await criarDevolucaoV2(db, { status: 'AGUARDANDO_ANALISE', empresaId: A, criador: gestor });
    await expect(encerrarPendente(db, d.id, 'CANCELADA', 'teste', operadorB, AGORA)).rejects.toThrow();
  });
});

describe('mudarEmpresaDaDevolucao', () => {
  it('muda a empresa, leva a conversa e as mensagens junto (on update cascade) e grava o evento com o motivo', async () => {
    const d = await criarDevolucaoTeste(db, gestor, {}, A);
    await db.insert(conversas).values({ devolucaoId: d.id, empresaId: A, situacao: 'AGUARDANDO_GESTOR', ultimaMensagemEm: AGORA, ultimaDoPerfil: 'OPERADOR' });
    await db.insert(mensagensDevolucao).values({ devolucaoId: d.id, empresaId: A, autorId: operadorA.id, autorPerfil: 'OPERADOR', texto: 'oi' });
    const r = await mudarEmpresaDaDevolucao(db, { devolucaoId: d.id, empresaId: B, motivo: 'Era da outra conta' }, gestor, AGORA);
    expect(r.aviso).toBeNull();
    expect((await linha(d.id)).empresaId).toBe(B);
    expect((await db.select().from(conversas))[0].empresaId).toBe(B);
    expect((await db.select().from(mensagensDevolucao))[0].empresaId).toBe(B);
    const [evento] = (await listarEventos(db, 'devolucao', d.id)).filter((e) => e.acao === 'empresa_alterada');
    expect(evento.dados).toMatchObject({ antes: { empresaId: A, nome: 'Empresa A' }, depois: { empresaId: B, nome: 'Empresa B' }, motivo: 'Era da outra conta' });
  });

  it('a devolução do ML cuja conta é de outra empresa muda também, com aviso', async () => {
    await sql`insert into contas_bitbrain (empresa, nome, seller_id) values ('conta-a', 'Conta A', '1')`;
    const contaA = await criarEmpresaTeste(db, { nome: 'Conta A', contaBitbrain: 'conta-a' });
    const d = await criarDevolucaoTeste(db, gestor, { canal: 'MERCADO_LIVRE', reclamacaoId: '555' }, contaA);
    await db.insert(reclamacoesMl).values({ claimId: '555', devolucaoId: d.id, conta: 'conta-a', sincronizadaEm: AGORA });
    const r = await mudarEmpresaDaDevolucao(db, { devolucaoId: d.id, empresaId: B, motivo: 'Correção' }, gestor, AGORA);
    expect(r.aviso).toBe(AVISOS_CORRECAO.conta_ml_outra_empresa);
    const [evento] = (await listarEventos(db, 'devolucao', d.id)).filter((e) => e.acao === 'empresa_alterada');
    expect(evento.dados).toMatchObject({ contaMLDeOutraEmpresa: 'Conta A' });
    expect(await empresaDaContaML(db, d.id)).toEqual({ id: contaA, nome: 'Conta A' });
    expect((await linha(d.id)).empresaId).toBe(B);
  });

  it('recusa: só o Gestor, motivo curto, a mesma empresa, empresa inativa, o balde, a apagada e a unidade em lote', async () => {
    const d = await criarDevolucaoTeste(db, gestor, {}, A);
    const inativa = await criarEmpresaTeste(db, { nome: 'Antiga', ativa: false });
    const balde = await criarEmpresaTeste(db, { nome: 'A classificar', aClassificar: true });
    await expect(mudarEmpresaDaDevolucao(db, { devolucaoId: d.id, empresaId: B, motivo: 'Correção' }, operadorA, AGORA)).rejects.toThrow('Só o Gestor');
    await expect(mudarEmpresaDaDevolucao(db, { devolucaoId: d.id, empresaId: B, motivo: 'x' }, gestor, AGORA)).rejects.toThrow('motivo');
    await expect(mudarEmpresaDaDevolucao(db, { devolucaoId: d.id, empresaId: A, motivo: 'Correção' }, gestor, AGORA)).rejects.toThrow('já é');
    await expect(mudarEmpresaDaDevolucao(db, { devolucaoId: d.id, empresaId: inativa, motivo: 'Correção' }, gestor, AGORA)).rejects.toThrow('não recebe');
    // O balde vazio nem aparece para o Gestor ("não encontrada"); com registro, "não recebe registros novos".
    await expect(mudarEmpresaDaDevolucao(db, { devolucaoId: d.id, empresaId: balde, motivo: 'Correção' }, gestor, AGORA)).rejects.toThrow();
    await db.update(devolucoes).set({ apagadaEm: AGORA, apagadaPor: gestor.id }).where(eq(devolucoes.id, d.id));
    await expect(mudarEmpresaDaDevolucao(db, { devolucaoId: d.id, empresaId: B, motivo: 'Correção' }, gestor, AGORA)).rejects.toThrow('apagada');
    expect((await linha(d.id)).empresaId).toBe(A);
  });

  it('a devolução sem empresa (balde) ganha empresa', async () => {
    const d = await criarDevolucaoTeste(db, gestor, {}, A);
    await criarEmpresaTeste(db, { nome: 'A classificar', aClassificar: true });
    await db.update(devolucoes).set({ empresaId: null }).where(eq(devolucoes.id, d.id));
    await mudarEmpresaDaDevolucao(db, { devolucaoId: d.id, empresaId: B, motivo: 'Classificada' }, gestor, AGORA);
    expect((await linha(d.id)).empresaId).toBe(B);
    const eventos = await listarEventos(db, 'devolucao', d.id);
    expect(eventos.map((e) => e.acao)).toContain('empresa_alterada');
    expect(await db.select().from(itensDevolucao).orderBy(asc(itensDevolucao.unidade))).toHaveLength(1);
  });
});
