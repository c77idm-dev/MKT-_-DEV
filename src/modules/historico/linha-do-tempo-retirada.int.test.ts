import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { retiradasFull } from '@/db/schema';
import { decidirAnaliseRetirada } from '@/modules/analise/retiradas';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarEmpresaTeste, criarUsuarioDaEmpresa, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { criarRetiradaV2 } from '../../../tests/helpers/fabricas-retiradas';
import { registrarEvento } from './eventos';
import { linhaDoTempoRetirada } from './linha-do-tempo-retirada';

const { db, sql } = criarDbTeste();
const AGORA = new Date('2026-12-03T15:00:00Z');
let A: string;
let B: string;
let gestor: UsuarioSessao;
let fiscal: UsuarioSessao;
let opA: UsuarioSessao;
let outroOpA: UsuarioSessao;
let opB: UsuarioSessao;

beforeEach(async () => {
  await limparTabelas(sql);
  A = await criarEmpresaTeste(db, { nome: 'Empresa A' });
  B = await criarEmpresaTeste(db, { nome: 'Empresa B' });
  gestor = await criarUsuarioTeste(db, 'GESTOR');
  fiscal = await criarUsuarioTeste(db, 'FISCAL');
  opA = await criarUsuarioDaEmpresa(db, 'OPERADOR', A);
  outroOpA = await criarUsuarioDaEmpresa(db, 'OPERADOR', A);
  opB = await criarUsuarioDaEmpresa(db, 'OPERADOR', B);
});
afterAll(async () => {
  await sql.end();
});

/** Uma retirada da empresa A, recebida e enviada pelo opA, decidida pelo Gestor (mista), com eventos que o Operador não vê. */
async function decidida() {
  const r = await criarRetiradaV2(db, opA, { situacao: 'AGUARDANDO_ANALISE', empresaId: A, operador: opA });
  const ev = (acao: string, usuarioId: string | null, dados: Record<string, unknown> | undefined = undefined, minutos = 0, de: string | null = null, para: string | null = null) =>
    registrarEvento(db, { entidade: 'retirada_full', entidadeId: r.id, acao, usuarioId, dados, de, para, em: new Date(AGORA.getTime() - 60_000 * (10 - minutos)) });
  await ev('retirada_full_criada', opA.id, undefined, 0);
  await ev('evidencia_enviada', opA.id, { tipo: 'ETIQ_1', itemId: r.itens[0] }, 1);
  await ev('retirada_full_enviada_para_analise', opA.id, { itens: 2, unidades: 3, fotos: 25 }, 2, 'ABERTA', 'AGUARDANDO_ANALISE');
  await ev('empresa_alterada', gestor.id, { de: 'B', para: 'A' }, 3);
  const [v] = await db.select({ dadosVersao: retiradasFull.dadosVersao }).from(retiradasFull).where(eq(retiradasFull.id, r.id));
  await decidirAnaliseRetirada(
    db,
    {
      retiradaId: r.id,
      dadosVersao: v.dadosVersao,
      geral: { destino: 'BOM', motivo: null },
      porItem: [{ itemId: r.itens[1], destino: 'PROBLEMA', motivo: 'AVARIADO' }],
      observacao: 'Caixa rasgada',
    },
    gestor,
    AGORA,
  );
  return r;
}

describe('linhaDoTempoRetirada (E35)', () => {
  it('Gestor: tudo, da mais nova para a mais antiga, com quem, o rótulo da foto e o nome do item', async () => {
    const r = await decidida();
    const itens = await linhaDoTempoRetirada(db, gestor, r.id, 'GESTOR');
    expect(itens.map((i) => i.acao)).toEqual([
      'retirada_full_analise_decidida',
      'empresa_alterada',
      'retirada_full_enviada_para_analise',
      'evidencia_enviada',
      'retirada_full_criada',
    ]);
    expect(itens[0].detalhe).toBe('Mista: 1 Bom, 1 Problema · Aguardando análise do Gestor → Aguardando guardar · Obs.: "Caixa rasgada"');
    expect(itens[0].quem).toBe(gestor.nome);
    expect(itens[0].perfil).toBe('GESTOR');
    expect(itens[3]).toMatchObject({ rotulo: 'Foto enviada', detalhe: '"Etiq. 1 (Item 1 da retirada)"', doUsuario: false });
    expect(itens[2].detalhe).toBe('2 itens · 25 fotos · Aberta → Aguardando análise do Gestor');
  });

  it('(extra, 11/12) o Vídeo de Prova do item aparece como vídeo, com o nome do item', async () => {
    const r = await criarRetiradaV2(db, opA, { empresaId: A, operador: opA });
    await registrarEvento(db, { entidade: 'retirada_full', entidadeId: r.id, acao: 'evidencia_enviada', usuarioId: opA.id, dados: { tipo: 'VIDEO_PROVA', itemId: r.itens[1] } });
    const [item] = await linhaDoTempoRetirada(db, gestor, r.id, 'GESTOR');
    expect(item).toMatchObject({ rotulo: 'Vídeo enviado', detalhe: '"Vídeo de Prova (Item 2 da retirada)"' });
  });

  it('Fiscal pede a visão do Gestor e vê tudo', async () => {
    const r = await decidida();
    expect((await linhaDoTempoRetirada(db, fiscal, r.id, 'GESTOR')).some((i) => i.acao === 'empresa_alterada')).toBe(true);
  });

  it('Operador que participou: só a lista branca (sem mudar de empresa), com "você" nos dele, mesmo pedindo a visão do Gestor', async () => {
    const r = await decidida();
    const itens = await linhaDoTempoRetirada(db, opA, r.id, 'GESTOR');
    expect(itens.map((i) => i.acao)).toEqual(['retirada_full_analise_decidida', 'retirada_full_enviada_para_analise', 'evidencia_enviada', 'retirada_full_criada']);
    expect(itens.find((i) => i.acao === 'retirada_full_criada')?.doUsuario).toBe(true);
    expect(itens.find((i) => i.acao === 'retirada_full_analise_decidida')?.doUsuario).toBe(false);
  });

  it('Operador da mesma empresa que não participou: vazio; o que só fez um evento passa a ver', async () => {
    const r = await decidida();
    expect(await linhaDoTempoRetirada(db, outroOpA, r.id, 'OPERADOR')).toEqual([]);
    await registrarEvento(db, { entidade: 'retirada_full', entidadeId: r.id, acao: 'evidencia_refeita', usuarioId: outroOpA.id, dados: { tipo: 'ETIQ_1', itemId: r.itens[0] } });
    const itens = await linhaDoTempoRetirada(db, outroOpA, r.id, 'OPERADOR');
    expect(itens[0]).toMatchObject({ acao: 'evidencia_refeita', rotulo: 'Foto refeita', doUsuario: true });
  });

  it('o chat resolvido e reaberto (Frente C, entidade retirada_full) entra nas duas visões', async () => {
    const r = await decidida();
    await registrarEvento(db, { entidade: 'retirada_full', entidadeId: r.id, acao: 'conversa_resolvida', usuarioId: gestor.id });
    await registrarEvento(db, { entidade: 'retirada_full', entidadeId: r.id, acao: 'conversa_reaberta', usuarioId: opA.id });
    for (const quem of [gestor, opA]) {
      const acoes = (await linhaDoTempoRetirada(db, quem, r.id, 'OPERADOR')).map((i) => i.acao);
      expect(acoes.slice(0, 2)).toEqual(['conversa_reaberta', 'conversa_resolvida']);
    }
    const [reaberta] = await linhaDoTempoRetirada(db, opA, r.id, 'OPERADOR');
    expect(reaberta.rotulo).not.toBe('conversa_reaberta');
  });

  it('Operador de outra empresa: "Retirada não encontrada."', async () => {
    const r = await decidida();
    await expect(linhaDoTempoRetirada(db, opB, r.id, 'OPERADOR')).rejects.toThrow('Retirada não encontrada.');
    await expect(linhaDoTempoRetirada(db, gestor, 'nao-e-uuid', 'GESTOR')).rejects.toThrow('Retirada não encontrada.');
  });

  it('apagada: o Gestor vê (com o evento de apagar), o Operador não', async () => {
    const r = await decidida();
    await db.update(retiradasFull).set({ apagadaEm: AGORA, apagadaPor: gestor.id }).where(eq(retiradasFull.id, r.id));
    await registrarEvento(db, { entidade: 'retirada_full', entidadeId: r.id, acao: 'retirada_apagada', usuarioId: gestor.id, dados: { motivo: 'Duplicada' } });
    const doGestor = await linhaDoTempoRetirada(db, gestor, r.id, 'GESTOR');
    expect(doGestor[0]).toMatchObject({ acao: 'retirada_apagada', detalhe: 'Motivo: Duplicada' });
    expect(await linhaDoTempoRetirada(db, opA, r.id, 'OPERADOR')).toEqual([]);
  });
});
