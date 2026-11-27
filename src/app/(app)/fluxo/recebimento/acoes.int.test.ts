import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { devolucoes } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { criarDbTeste, limparTabelas } from '../../../../../tests/helpers/db';
import { criarDevolucaoTeste, criarUsuarioTeste } from '../../../../../tests/helpers/fabricas';

const estado = vi.hoisted(() => ({ db: null as unknown, usuario: null as unknown }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/db', () => ({ obterDb: () => estado.db }));
vi.mock('@/modules/auth/servidor', () => ({ exigirPermissao: vi.fn(async () => estado.usuario) }));

const { registrarChegadaAcao } = await import('./acoes');

const { db, sql } = criarDbTeste();
estado.db = db;
const AGORA = new Date('2026-11-27T15:00:00Z');
let operador: UsuarioSessao;
let gestor: UsuarioSessao;

beforeEach(async () => {
  await limparTabelas(sql);
  operador = await criarUsuarioTeste(db, 'OPERADOR');
  gestor = await criarUsuarioTeste(db, 'GESTOR');
  estado.usuario = operador;
});
afterAll(() => sql.end());

function form(campos: Record<string, string>): FormData {
  const dados = new FormData();
  for (const [k, v] of Object.entries(campos)) dados.set(k, v);
  return dados;
}

async function linha(id: string) {
  const [d] = await db.select({ status: devolucoes.status, recebidaEm: devolucoes.recebidaEm, apagadaEm: devolucoes.apagadaEm }).from(devolucoes).where(eq(devolucoes.id, id));
  return d;
}

describe('Bancada: a leitura do rastreio de uma devolução apagada (E29, Apagadas)', () => {
  it('dá "não encontrada", que a Bancada mostra como "De onde veio este pacote?"; a apagada não recebe a chegada', async () => {
    const visivel = await criarDevolucaoTeste(db, operador, { rastreio: 'BRVISIVEL0001' });
    const apagada = await criarDevolucaoTeste(db, operador, { rastreio: 'BRAPAGADA0001' });
    await db.update(devolucoes).set({ apagadaEm: AGORA, apagadaPor: gestor.id }).where(eq(devolucoes.id, apagada.id));

    // A visível chega normalmente (o cartão verde).
    expect(await registrarChegadaAcao({ tipo: 'inicial' }, form({ rastreio: 'BRVISIVEL0001' }))).toMatchObject({ tipo: 'sucesso', codigos: [visivel.codigo] });

    // A apagada: a pergunta "De onde veio este pacote?" (FormularioRecebimento mostra o nao_encontrada assim).
    expect(await registrarChegadaAcao({ tipo: 'inicial' }, form({ rastreio: 'BRAPAGADA0001' }))).toEqual({ tipo: 'nao_encontrada', rastreio: 'BRAPAGADA0001' });
    expect(await linha(apagada.id)).toEqual({ status: 'PENDENTE_CHEGADA', recebidaEm: null, apagadaEm: AGORA });
  });

  it('"De cliente, sem cadastro" cria a não identificada nova; a apagada com o mesmo rastreio fica como estava', async () => {
    const apagada = await criarDevolucaoTeste(db, operador, { rastreio: 'BRAPAGADA0002' });
    await db.update(devolucoes).set({ apagadaEm: AGORA, apagadaPor: gestor.id }).where(eq(devolucoes.id, apagada.id));

    const r = await registrarChegadaAcao(
      { tipo: 'nao_encontrada', rastreio: 'BRAPAGADA0002' },
      form({ rastreio: 'BRAPAGADA0002', intencao: 'criar_nao_identificada' }),
    );
    expect(r).toMatchObject({ tipo: 'sucesso', titulo: 'Pacote não identificado registrado' });
    if (r.tipo !== 'sucesso') throw new Error('esperava o cartão verde');
    expect(r.codigos).not.toContain(apagada.codigo);
    expect(await linha(apagada.id)).toEqual({ status: 'PENDENTE_CHEGADA', recebidaEm: null, apagadaEm: AGORA });
  });
});
