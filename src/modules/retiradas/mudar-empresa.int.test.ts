import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { conversasRetirada, evidencias, itensRetiradaFull, mensagensRetirada, retiradasFull } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { listarEventos } from '@/modules/historico/eventos';
import { linhaDoTempoRetirada } from '@/modules/historico/linha-do-tempo-retirada';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarEmpresaTeste, criarUsuarioDaEmpresa, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { criarRetiradaTeste, criarRetiradaV2 } from '../../../tests/helpers/fabricas-retiradas';
import { mudarEmpresaDaRetirada } from './mudar-empresa';

/** (extra, 11/12) "Mudar de empresa" da Retirada do Full (pedido do Nathan: a RF-000013 foi aberta na empresa errada). */

const { db, sql } = criarDbTeste();
const AGORA = new Date('2026-12-11T15:00:00Z');
let A: string;
let B: string;
let gestor: UsuarioSessao;
let operadorA: UsuarioSessao;

beforeEach(async () => {
  await limparTabelas(sql);
  A = await criarEmpresaTeste(db, { nome: 'Empresa A' });
  B = await criarEmpresaTeste(db, { nome: 'Empresa B' });
  gestor = await criarUsuarioTeste(db, 'GESTOR');
  operadorA = await criarUsuarioDaEmpresa(db, 'OPERADOR', A);
});
afterAll(() => sql.end());

async function linha(id: string) {
  const [r] = await db.select().from(retiradasFull).where(eq(retiradasFull.id, id));
  return r;
}

async function eventosDaEmpresa(id: string) {
  return (await listarEventos(db, 'retirada_full', id)).filter((e) => e.acao === 'empresa_alterada');
}

describe('mudarEmpresaDaRetirada', () => {
  it('Aguardando guardar (fluxo 2): muda a empresa, leva a conversa e as mensagens, mantém itens e fotos e grava o evento legível', async () => {
    const r = await criarRetiradaV2(db, operadorA, { situacao: 'AGUARDANDO_GUARDAR', empresaId: A, operador: operadorA, gestor });
    await db
      .insert(conversasRetirada)
      .values({ retiradaId: r.id, empresaId: A, situacao: 'AGUARDANDO_GESTOR', ultimaMensagemEm: AGORA, ultimaDoPerfil: 'OPERADOR' });
    await db.insert(mensagensRetirada).values({ retiradaId: r.id, empresaId: A, autorId: operadorA.id, autorPerfil: 'OPERADOR', texto: 'oi' });
    const fotosAntes = (await db.select().from(evidencias).where(eq(evidencias.retiradaId, r.id))).length;

    expect(await mudarEmpresaDaRetirada(db, { retiradaId: r.id, empresaId: B, motivo: '  Era da outra empresa  ' }, gestor, AGORA)).toEqual({ empresa: 'Empresa B' });

    const depois = await linha(r.id);
    expect(depois.empresaId).toBe(B);
    expect(depois.situacao).toBe('AGUARDANDO_GUARDAR');
    expect((await db.select().from(conversasRetirada))[0].empresaId).toBe(B);
    expect((await db.select().from(mensagensRetirada))[0].empresaId).toBe(B);
    expect(await db.select().from(itensRetiradaFull).where(eq(itensRetiradaFull.retiradaId, r.id))).toHaveLength(2);
    expect(await db.select().from(evidencias).where(eq(evidencias.retiradaId, r.id))).toHaveLength(fotosAntes);

    const [evento] = await eventosDaEmpresa(r.id);
    expect(evento).toMatchObject({
      usuarioNome: gestor.nome,
      dados: { antes: { empresaId: A, nome: 'Empresa A' }, depois: { empresaId: B, nome: 'Empresa B' }, motivo: 'Era da outra empresa', situacao: 'AGUARDANDO_GUARDAR' },
    });
    const [noTempo] = (await linhaDoTempoRetirada(db, gestor, r.id, 'GESTOR')).filter((i) => i.acao === 'empresa_alterada');
    expect(noTempo).toMatchObject({ rotulo: 'Empresa da retirada alterada (Gestor)', detalhe: 'Empresa mudada de Empresa A para Empresa B — Era da outra empresa' });
  });

  it.each(['ABERTA', 'AGUARDANDO_ANALISE', 'CONFERIDA'] as const)('vale também na situação %s (fluxo 2)', async (situacao) => {
    const r = await criarRetiradaV2(db, operadorA, { situacao, empresaId: A, operador: operadorA, gestor });
    await mudarEmpresaDaRetirada(db, { retiradaId: r.id, empresaId: B, motivo: 'Correção' }, gestor, AGORA);
    expect(await linha(r.id)).toMatchObject({ empresaId: B, situacao });
  });

  it('vale no fluxo antigo (Aberta e Conferida)', async () => {
    const aberta = await criarRetiradaTeste(db, operadorA, { itens: [{ eanLido: '789', quantidade: 1 }], empresaId: A });
    const conferida = await criarRetiradaTeste(db, operadorA, { itens: [{ eanLido: '789', quantidade: 1 }], empresaId: A, concluidaEm: AGORA });
    await mudarEmpresaDaRetirada(db, { retiradaId: aberta.id, empresaId: B, motivo: 'Correção' }, gestor, AGORA);
    await mudarEmpresaDaRetirada(db, { retiradaId: conferida.id, empresaId: B, motivo: 'Correção' }, gestor, AGORA);
    expect((await linha(aberta.id)).empresaId).toBe(B);
    expect((await linha(conferida.id)).empresaId).toBe(B);
  });

  it('recusa sem motivo (vazio, curto ou longo demais), sem mudar nada', async () => {
    const r = await criarRetiradaV2(db, operadorA, { situacao: 'AGUARDANDO_GUARDAR', empresaId: A, operador: operadorA, gestor });
    await expect(mudarEmpresaDaRetirada(db, { retiradaId: r.id, empresaId: B, motivo: '' }, gestor, AGORA)).rejects.toThrow('Explique o motivo');
    await expect(mudarEmpresaDaRetirada(db, { retiradaId: r.id, empresaId: B, motivo: ' x ' }, gestor, AGORA)).rejects.toThrow('Explique o motivo');
    await expect(mudarEmpresaDaRetirada(db, { retiradaId: r.id, empresaId: B, motivo: 'a'.repeat(501) }, gestor, AGORA)).rejects.toThrow('no máximo 500');
    expect((await linha(r.id)).empresaId).toBe(A);
    expect(await eventosDaEmpresa(r.id)).toHaveLength(0);
  });

  it('recusa a empresa inativa, o balde "A classificar" e a mesma empresa', async () => {
    const r = await criarRetiradaV2(db, operadorA, { situacao: 'AGUARDANDO_GUARDAR', empresaId: A, operador: operadorA, gestor });
    const inativa = await criarEmpresaTeste(db, { nome: 'Antiga', ativa: false });
    const balde = await criarEmpresaTeste(db, { nome: 'A classificar', aClassificar: true });
    await expect(mudarEmpresaDaRetirada(db, { retiradaId: r.id, empresaId: inativa, motivo: 'Correção' }, gestor, AGORA)).rejects.toThrow('não recebe registros novos');
    // O balde vazio nem aparece para o Gestor ("não encontrada"); com registro, "não recebe registros novos". Recusa nos dois casos.
    await expect(mudarEmpresaDaRetirada(db, { retiradaId: r.id, empresaId: balde, motivo: 'Correção' }, gestor, AGORA)).rejects.toThrow();
    await expect(mudarEmpresaDaRetirada(db, { retiradaId: r.id, empresaId: A, motivo: 'Correção' }, gestor, AGORA)).rejects.toThrow('A retirada já é da empresa Empresa A.');
    expect((await linha(r.id)).empresaId).toBe(A);
    expect(await eventosDaEmpresa(r.id)).toHaveLength(0);
  });

  it('recusa quem não é Gestor (Operador e Fiscal)', async () => {
    const r = await criarRetiradaV2(db, operadorA, { situacao: 'AGUARDANDO_GUARDAR', empresaId: A, operador: operadorA, gestor });
    const operadorAB = await criarUsuarioDaEmpresa(db, 'OPERADOR', A);
    await sql`insert into usuarios_empresas (usuario_id, empresa_id) values (${operadorAB.id}, ${B})`;
    const fiscal = await criarUsuarioTeste(db, 'FISCAL');
    for (const quem of [operadorA, operadorAB, fiscal]) {
      await expect(mudarEmpresaDaRetirada(db, { retiradaId: r.id, empresaId: B, motivo: 'Correção' }, quem, AGORA)).rejects.toThrow(
        'Só o Gestor muda a empresa de uma retirada.',
      );
    }
    expect((await linha(r.id)).empresaId).toBe(A);
  });

  it('recusa quando a empresa destino já tem outra retirada Aberta com a mesma etiqueta (seria reaproveitada)', async () => {
    const etiqueta = 'FULL-SACOLA-13';
    const r = await criarRetiradaV2(db, operadorA, { situacao: 'AGUARDANDO_GUARDAR', empresaId: A, etiqueta, operador: operadorA, gestor });
    const naB = await criarRetiradaV2(db, operadorA, { situacao: 'ABERTA', empresaId: B, etiqueta });
    await expect(mudarEmpresaDaRetirada(db, { retiradaId: r.id, empresaId: B, motivo: 'Correção' }, gestor, AGORA)).rejects.toThrow(
      `A empresa Empresa B já tem a ${naB.codigo} aberta com a mesma etiqueta (${etiqueta}). Continue por ela ou apague uma das duas antes de mudar a empresa.`,
    );
    expect((await linha(r.id)).empresaId).toBe(A);

    // A de B apagada, ou já fora da Aberta, não conta: a mudança passa.
    await db.update(retiradasFull).set({ apagadaEm: AGORA, apagadaPor: gestor.id }).where(eq(retiradasFull.id, naB.id));
    const conferidaNaB = await criarRetiradaV2(db, operadorA, { situacao: 'CONFERIDA', empresaId: B, etiqueta });
    await mudarEmpresaDaRetirada(db, { retiradaId: r.id, empresaId: B, motivo: 'Correção' }, gestor, AGORA);
    expect((await linha(r.id)).empresaId).toBe(B);
    expect((await linha(conferidaNaB.id)).empresaId).toBe(B);
  });

  it('recusa a apagada (restaure antes) e a que não existe', async () => {
    const r = await criarRetiradaV2(db, operadorA, { situacao: 'CONFERIDA', empresaId: A });
    await db.update(retiradasFull).set({ apagadaEm: AGORA, apagadaPor: gestor.id }).where(eq(retiradasFull.id, r.id));
    await expect(mudarEmpresaDaRetirada(db, { retiradaId: r.id, empresaId: B, motivo: 'Correção' }, gestor, AGORA)).rejects.toThrow('apagada');
    await expect(mudarEmpresaDaRetirada(db, { retiradaId: 'nao-e-uuid', empresaId: B, motivo: 'Correção' }, gestor, AGORA)).rejects.toThrow('Retirada não encontrada.');
    expect((await linha(r.id)).empresaId).toBe(A);
  });

  it('a retirada sem empresa (balde) ganha empresa; o histórico diz "A classificar"', async () => {
    await criarEmpresaTeste(db, { nome: 'A classificar', aClassificar: true });
    const r = await criarRetiradaV2(db, operadorA, { situacao: 'ABERTA', empresaId: A });
    await db.update(retiradasFull).set({ empresaId: null }).where(eq(retiradasFull.id, r.id));
    await mudarEmpresaDaRetirada(db, { retiradaId: r.id, empresaId: B, motivo: 'Classificada' }, gestor, AGORA);
    expect((await linha(r.id)).empresaId).toBe(B);
    const [noTempo] = (await linhaDoTempoRetirada(db, gestor, r.id, 'GESTOR')).filter((i) => i.acao === 'empresa_alterada');
    expect(noTempo.detalhe).toBe('Empresa mudada de A classificar para Empresa B — Classificada');
  });
});
