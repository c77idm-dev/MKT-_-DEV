import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { retiradasFull } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import type { Escopo } from '@/modules/empresas/tipos';
import { escopoTeste } from '../../../tests/apoio-e34e/escopo';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarEmpresaTeste, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { criarRetiradaV2 } from '../../../tests/helpers/fabricas-retiradas';
import { carregarAlertas, detalhesDosAlertas } from './alertas';
import { codigosDasRetiradas, retiradasComAnaliseParada, retiradasDecididasNaoGuardadas } from './alertas-devolucoes';
import { HORAS_ANALISE_PARADA } from './alertas-regras';

const { db, sql } = criarDbTeste();
const AGORA = new Date('2026-11-17T12:00:00Z'); // 09:00 em São Paulo
const horas = (n: number) => new Date(AGORA.getTime() + n * 3600_000);
let gestor: UsuarioSessao;
let A: string;
let B: string;
let escopoA: Escopo;

beforeEach(async () => {
  await limparTabelas(sql);
  gestor = await criarUsuarioTeste(db, 'GESTOR');
  A = await criarEmpresaTeste(db, { nome: 'Empresa A' });
  B = await criarEmpresaTeste(db, { nome: 'Empresa B' });
  escopoA = await escopoTeste(db, A, gestor);
});
afterAll(() => sql.end());

describe('(E35) alertas das retiradas do fluxo 2', () => {
  it(`análise parada há mais de ${HORAS_ANALISE_PARADA} horas: só AGUARDANDO_ANALISE, da mais antiga, da empresa, não apagada`, async () => {
    const mais = await criarRetiradaV2(db, gestor, { situacao: 'AGUARDANDO_ANALISE', empresaId: A, enviadaAnaliseEm: horas(-30) });
    const parada = await criarRetiradaV2(db, gestor, { situacao: 'AGUARDANDO_ANALISE', empresaId: A, enviadaAnaliseEm: horas(-(HORAS_ANALISE_PARADA + 1)) });
    await criarRetiradaV2(db, gestor, { situacao: 'AGUARDANDO_ANALISE', empresaId: A, enviadaAnaliseEm: horas(-1) });
    await criarRetiradaV2(db, gestor, { situacao: 'AGUARDANDO_ANALISE', empresaId: B, enviadaAnaliseEm: horas(-30) });
    await criarRetiradaV2(db, gestor, { situacao: 'AGUARDANDO_GUARDAR', empresaId: A, enviadaAnaliseEm: horas(-30), analisadaEm: horas(-1) });
    const apagada = await criarRetiradaV2(db, gestor, { situacao: 'AGUARDANDO_ANALISE', empresaId: A, enviadaAnaliseEm: horas(-30) });
    await db.update(retiradasFull).set({ apagadaEm: AGORA }).where(eq(retiradasFull.id, apagada.id));
    expect(await retiradasComAnaliseParada(db, escopoA, AGORA)).toEqual([mais.id, parada.id]);
  });

  it('decidida e não guardada no dia: o corte é o fim do dia da decisão em São Paulo', async () => {
    // 16/11 23:30 (SP) = 17/11 02:30Z: venceu; 17/11 00:10 (SP) = 03:10Z: ainda é hoje.
    const ontem = await criarRetiradaV2(db, gestor, { situacao: 'AGUARDANDO_GUARDAR', empresaId: A, analisadaEm: new Date('2026-11-17T02:30:00Z') });
    await criarRetiradaV2(db, gestor, { situacao: 'AGUARDANDO_GUARDAR', empresaId: A, analisadaEm: new Date('2026-11-17T03:10:00Z') });
    await criarRetiradaV2(db, gestor, { situacao: 'AGUARDANDO_GUARDAR', empresaId: B, analisadaEm: new Date('2026-11-10T12:00:00Z') });
    await criarRetiradaV2(db, gestor, { situacao: 'CONFERIDA', empresaId: A, analisadaEm: new Date('2026-11-10T12:00:00Z') });
    expect(await retiradasDecididasNaoGuardadas(db, escopoA, AGORA)).toEqual([ontem.id]);
  });

  it('o painel soma as retiradas e o detalhe dá os links pelo código RF', async () => {
    const parada = await criarRetiradaV2(db, gestor, { situacao: 'AGUARDANDO_ANALISE', empresaId: A, enviadaAnaliseEm: horas(-20) });
    const vencida = await criarRetiradaV2(db, gestor, { situacao: 'AGUARDANDO_GUARDAR', empresaId: A, analisadaEm: horas(-48) });
    const alertas = await carregarAlertas(db, escopoA, AGORA);
    expect(alertas.find((a) => a.id === 'analise_parada')?.quantidade).toBe(1);
    expect(alertas.find((a) => a.id === 'guarda_vencida')?.quantidade).toBe(1);
    const detalhes = await detalhesDosAlertas(db, escopoA, AGORA);
    expect(detalhes.find((d) => d.id === 'analise_parada')).toMatchObject({
      devolucaoIds: [],
      links: [{ texto: parada.codigo, href: `/fluxo/analise?codigo=${parada.codigo}` }],
    });
    expect(detalhes.find((d) => d.id === 'guarda_vencida')).toMatchObject({
      devolucaoIds: [],
      links: [{ texto: vencida.codigo, href: `/fluxo/retiradas-full/${vencida.codigo}` }],
    });
    const escopoB = await escopoTeste(db, B, gestor);
    expect((await carregarAlertas(db, escopoB, AGORA)).map((a) => a.id)).not.toContain('analise_parada');
  });

  it('codigosDasRetiradas: na ordem pedida, sem id de outra empresa', async () => {
    const r1 = await criarRetiradaV2(db, gestor, { situacao: 'AGUARDANDO_ANALISE', empresaId: A });
    const r2 = await criarRetiradaV2(db, gestor, { situacao: 'AGUARDANDO_ANALISE', empresaId: A });
    const deB = await criarRetiradaV2(db, gestor, { situacao: 'AGUARDANDO_ANALISE', empresaId: B });
    expect(await codigosDasRetiradas(db, escopoA, [r2.id, deB.id, r1.id])).toEqual([r2.codigo, r1.codigo]);
    expect(await codigosDasRetiradas(db, escopoA, [])).toEqual([]);
  });
});
