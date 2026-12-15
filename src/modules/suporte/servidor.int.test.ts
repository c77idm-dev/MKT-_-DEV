import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { devolucoes, retiradasFull, usuarios } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarDevolucaoTeste, criarEmpresaTeste, criarUsuarioDaEmpresa, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { criarRetiradaV2 } from '../../../tests/helpers/fabricas-retiradas';
import { bitbrainIdDoUsuario, referenciaPermitida } from './servidor';

/** (extra, E39) O lado das Devoluções do suporte: quem é a pessoa no Bitbrain e que código ela pode mandar. */
const { db, sql } = criarDbTeste();

let A: string;
let B: string;
let gestor: UsuarioSessao;
let fiscal: UsuarioSessao;
let opA: UsuarioSessao;

beforeEach(async () => {
  await limparTabelas(sql);
  A = await criarEmpresaTeste(db, { nome: 'Empresa A' });
  B = await criarEmpresaTeste(db, { nome: 'Empresa B' });
  gestor = await criarUsuarioTeste(db, 'GESTOR');
  fiscal = await criarUsuarioTeste(db, 'FISCAL');
  opA = await criarUsuarioDaEmpresa(db, 'OPERADOR', A);
});
afterAll(async () => {
  await sql.end();
});

describe('bitbrainIdDoUsuario', () => {
  it('nulo para quem entrou com a senha; o número para quem tem conta ligada', async () => {
    expect(await bitbrainIdDoUsuario(db, opA.id)).toBeNull();
    await db.update(usuarios).set({ bitbrainId: '6' }).where(eq(usuarios.id, opA.id));
    expect(await bitbrainIdDoUsuario(db, opA.id)).toBe('6');
  });

  it('valor fora de só dígitos (até 12) vale como sem conta', async () => {
    await db.update(usuarios).set({ bitbrainId: '1234567890123' }).where(eq(usuarios.id, opA.id));
    expect(await bitbrainIdDoUsuario(db, opA.id)).toBeNull();
  });
});

describe('referenciaPermitida', () => {
  it('devolve o código da devolução que a pessoa enxerga', async () => {
    const d = await criarDevolucaoTeste(db, gestor, {}, A);
    expect(await referenciaPermitida(db, opA, d.codigo)).toBe(d.codigo);
    expect(await referenciaPermitida(db, fiscal, d.codigo)).toBe(d.codigo);
  });

  it('outra empresa, apagada, inexistente e formato errado viram nulo, sem erro', async () => {
    const deB = await criarDevolucaoTeste(db, gestor, {}, B);
    expect(await referenciaPermitida(db, opA, deB.codigo)).toBeNull();
    const apagada = await criarDevolucaoTeste(db, gestor, {}, A);
    await db.update(devolucoes).set({ apagadaEm: new Date() }).where(eq(devolucoes.id, apagada.id));
    expect(await referenciaPermitida(db, opA, apagada.codigo)).toBeNull();
    expect(await referenciaPermitida(db, opA, 'DEV-999999')).toBeNull();
    expect(await referenciaPermitida(db, opA, 'XYZ-1')).toBeNull();
    expect(await referenciaPermitida(db, opA, null)).toBeNull();
  });

  it('retirada do Full: a da empresa passa, a de outra e a apagada não', async () => {
    const rA = await criarRetiradaV2(db, gestor, { empresaId: A });
    const rB = await criarRetiradaV2(db, gestor, { empresaId: B });
    expect(await referenciaPermitida(db, opA, rA.codigo)).toBe(rA.codigo);
    expect(await referenciaPermitida(db, opA, rB.codigo)).toBeNull();
    await db.update(retiradasFull).set({ apagadaEm: new Date() }).where(eq(retiradasFull.id, rA.id));
    expect(await referenciaPermitida(db, opA, rA.codigo)).toBeNull();
  });
});
