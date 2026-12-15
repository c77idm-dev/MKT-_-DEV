import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPRESA_FALSA_FORA_DO_AR, pedidoFalsoSoDaConta } from '@/conectores/marketplace/bitbrain/falso';
import { definirConectorParaTestes } from '@/conectores/marketplace/registro';
import { contasBitbrain, empresas, retiradasFull } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { alterarEmpresa, criarEmpresa } from '@/modules/empresas-cadastro/gestao';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarEmpresaTeste, criarUsuarioDaEmpresa, criarUsuarioTeste, vincularUsuarioEmpresa } from '../../../tests/helpers/fabricas';
import { contasFalsasTeste } from '../../../tests/helpers/fabricas-bitbrain';
import { usarModoBitbrain } from '../../../tests/helpers/modo-bitbrain';
import { acharEmpresaPeloPedido, empresasParaAbrirRetirada } from './empresa-pelo-pedido';
import { criarRetirada, procurarPelaEtiquetaAmarela } from './retiradas';

/**
 * (extra, 11/12) A empresa da Retirada do Full pelo ID do pedido da etiqueta amarela. No Bitbrain falso, o pedido de
 * `pedidoFalsoSoDaConta` abre (200) só na conta dona e dá 403 `order_not_belongs_to_caller` nas outras, como no ML.
 */
const { db, sql } = criarDbTeste();

let megadino: string; // loja-falsa-1
let general: string; // loja-falsa-2
let operador: UsuarioSessao;

function seq(): string {
  return String(Date.now() % 100_000_000).padStart(8, '0');
}

beforeEach(async () => {
  await limparTabelas(sql);
  definirConectorParaTestes('MERCADO_LIVRE', null);
  usarModoBitbrain();
  await contasFalsasTeste(db);
  megadino = await criarEmpresaTeste(db, { nome: 'MEGADINO', contaBitbrain: 'loja-falsa-1' });
  general = await criarEmpresaTeste(db, { nome: 'GENERAL', contaBitbrain: 'loja-falsa-2' });
  operador = await criarUsuarioDaEmpresa(db, 'OPERADOR', megadino);
  await vincularUsuarioEmpresa(db, operador.id, general);
});
afterEach(() => {
  vi.unstubAllEnvs();
});
afterAll(async () => {
  await sql.end();
});

describe('acharEmpresaPeloPedido (extra, 11/12)', () => {
  it('200 só na conta dona, 403 na outra: a dona é a empresa (e a retirada nasce nela, com outra empresa "ativa")', async () => {
    const pedido = pedidoFalsoSoDaConta('loja-falsa-2', seq());
    const r = await acharEmpresaPeloPedido(db, operador, pedido);
    expect(r).toEqual({ tipo: 'achada', pedido, empresa: { id: general, nome: 'GENERAL', codigoSacola: null } });
    if (r.tipo !== 'achada') throw new Error('não achou');
    const criada = await criarRetirada(db, 'FULL-AMARELA-1', operador, r.empresa.id);
    const [linha] = await db.select({ empresaId: retiradasFull.empresaId }).from(retiradasFull).where(eq(retiradasFull.id, criada.id));
    expect(linha.empresaId).toBe(general);
  });

  it('o pedido da outra conta acha a outra empresa', async () => {
    expect(await acharEmpresaPeloPedido(db, operador, pedidoFalsoSoDaConta('loja-falsa-1', seq()))).toMatchObject({ tipo: 'achada', empresa: { id: megadino } });
  });

  it('o número do QR (triage) não consulta o ML', async () => {
    expect(await acharEmpresaPeloPedido(db, operador, '1000087064940')).toEqual({ tipo: 'nao_e_pedido' });
  });

  it('Operador sem acesso à empresa dona: "nenhuma" (a conta dela nem é consultada) e criar nela é recusado', async () => {
    const soMegadino = await criarUsuarioDaEmpresa(db, 'OPERADOR', megadino);
    const pedido = pedidoFalsoSoDaConta('loja-falsa-2', seq());
    expect(await acharEmpresaPeloPedido(db, soMegadino, pedido)).toEqual({ tipo: 'nenhuma', pedido });
    await expect(criarRetirada(db, 'FULL-AMARELA-2', soMegadino, general)).rejects.toThrow('Empresa não encontrada.');
  });

  it('uma conta fora do ar e nenhuma dona entre as que responderam: "indisponivel"', async () => {
    await db.insert(contasBitbrain).values({ empresa: EMPRESA_FALSA_FORA_DO_AR, nome: 'Fora', sellerId: '777' });
    const fora = await criarEmpresaTeste(db, { nome: 'FORA', contaBitbrain: EMPRESA_FALSA_FORA_DO_AR });
    await vincularUsuarioEmpresa(db, operador.id, fora);
    const soDaMegadino = pedidoFalsoSoDaConta('loja-falsa-1', seq());
    // A dona respondeu: a conta fora do ar não atrapalha.
    expect(await acharEmpresaPeloPedido(db, operador, soDaMegadino)).toMatchObject({ tipo: 'achada', empresa: { id: megadino } });
    // Sem a dona no acesso, a conta fora do ar impede dizer "nenhuma".
    const semMegadino = await criarUsuarioDaEmpresa(db, 'OPERADOR', fora);
    expect(await acharEmpresaPeloPedido(db, semMegadino, soDaMegadino)).toEqual({ tipo: 'indisponivel', pedido: soDaMegadino, empresas: ['FORA'] });
  });

  it('empresas sem conta do ML: "sem_contas"', async () => {
    const semConta = await criarEmpresaTeste(db, { nome: 'HOW' });
    const deHow = await criarUsuarioDaEmpresa(db, 'OPERADOR', semConta);
    const pedido = pedidoFalsoSoDaConta('loja-falsa-2', seq());
    expect(await acharEmpresaPeloPedido(db, deHow, pedido)).toEqual({ tipo: 'sem_contas', pedido });
  });
});

describe('dentro da retirada: o pedido é de outra empresa (extra, 11/12)', () => {
  it('a retirada da MEGADINO com o pedido da GENERAL: diz de quem é', async () => {
    const r = await criarRetirada(db, 'FULL-ERRADA', operador, megadino);
    const pedido = pedidoFalsoSoDaConta('loja-falsa-2', seq());
    expect(await procurarPelaEtiquetaAmarela(db, r.id, pedido, operador)).toEqual({
      tipo: 'pedido_de_outra_empresa',
      pedido,
      empresa: 'MEGADINO',
      dona: { id: general, nome: 'GENERAL', codigoSacola: null },
    });
  });

  it('sem acesso à dona: a resposta de antes ("não é desta conta")', async () => {
    const soMegadino = await criarUsuarioDaEmpresa(db, 'OPERADOR', megadino);
    const r = await criarRetirada(db, 'FULL-ERRADA-2', soMegadino, megadino);
    const pedido = pedidoFalsoSoDaConta('loja-falsa-2', seq());
    expect(await procurarPelaEtiquetaAmarela(db, r.id, pedido, soMegadino)).toEqual({ tipo: 'pedido_fora_da_conta', pedido, empresa: 'MEGADINO' });
  });

  it('o pedido da própria conta: a venda, como antes', async () => {
    const r = await criarRetirada(db, 'FULL-CERTA', operador, general);
    expect(await procurarPelaEtiquetaAmarela(db, r.id, pedidoFalsoSoDaConta('loja-falsa-2', seq()), operador)).toMatchObject({ tipo: 'pedido_no_ml' });
  });
});

describe('código da sacola (extra, 11/12)', () => {
  it('o Gestor grava em maiúsculas; único entre as empresas; vazio tira; a tela recebe o código', async () => {
    const gestor = await criarUsuarioTeste(db, 'GESTOR');
    expect(await alterarEmpresa(db, general, { nome: 'GENERAL', contaBitbrain: 'loja-falsa-2', codigoSacola: ' idms ' }, gestor)).toEqual({ mudou: true });
    await expect(alterarEmpresa(db, megadino, { nome: 'MEGADINO', contaBitbrain: 'loja-falsa-1', codigoSacola: 'IDMS' }, gestor)).rejects.toThrow(
      'O código da sacola IDMS já é da empresa GENERAL.',
    );
    await expect(criarEmpresa(db, { nome: 'Nova', codigoSacola: 'idms' }, gestor)).rejects.toThrow('O código da sacola IDMS já é da empresa GENERAL.');
    // O banco também recusa (índice único e formato).
    await expect(db.update(empresas).set({ codigoSacola: 'IDMS' }).where(eq(empresas.id, megadino))).rejects.toThrow();
    await expect(db.update(empresas).set({ codigoSacola: 'id ms' }).where(eq(empresas.id, megadino))).rejects.toThrow();
    // Sem o campo, o código fica; vazio, sai.
    expect(await alterarEmpresa(db, general, { nome: 'GENERAL 2', contaBitbrain: 'loja-falsa-2' }, gestor)).toEqual({ mudou: true });
    expect(await empresasParaAbrirRetirada(db, operador)).toEqual(
      expect.arrayContaining([{ id: general, nome: 'GENERAL 2', codigoSacola: 'IDMS' }, { id: megadino, nome: 'MEGADINO', codigoSacola: null }]),
    );
    await alterarEmpresa(db, general, { nome: 'GENERAL 2', contaBitbrain: 'loja-falsa-2', codigoSacola: '' }, gestor);
    const [g] = await db.select({ c: empresas.codigoSacola }).from(empresas).where(eq(empresas.id, general));
    expect(g.c).toBeNull();
  });
});
