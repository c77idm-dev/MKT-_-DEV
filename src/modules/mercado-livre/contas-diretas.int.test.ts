import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { contasBitbrain, contasMarketplace } from '@/db/schema';
import { decifrar } from '@/lib/cifra';
import { listarEventos } from '@/modules/historico/eventos';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { configMLTeste, tokensTeste } from '../../../tests/helpers/fabricas-ml';
import { chaveCriptografia } from './config';
import { ErroContaML } from './contas';
import { conectarContaDireta, contaDiretaDe, contasComVendedorRepetido, ErroContaDireta, listarContasDiretas, voltarAoBitbrain } from './contas-diretas';

const { db, sql } = criarDbTeste();
const config = configMLTeste();
const chave = chaveCriptografia(config);
const AGORA = new Date('2026-12-08T15:00:00Z');

beforeEach(async () => {
  await limparTabelas(sql);
  await db.insert(contasBitbrain).values([
    { empresa: 'loja-a', nome: 'Loja A', sellerId: '111' },
    { empresa: 'loja-b', nome: 'Loja B', sellerId: '222' },
  ]);
});
afterAll(async () => {
  await sql.end();
});

const tokensDe = (userId: number) => tokensTeste({ userId });
const eventos = (conta: string) => listarEventos(db, 'conta_bitbrain', conta);

describe('conexão direta de uma conta do Bitbrain (extra)', () => {
  it('conecta a conta certa: grava conta, vendedor, ATIVA, tokens cifrados e um evento', async () => {
    const gestor = await criarUsuarioTeste(db, 'GESTOR');
    const { contaId } = await conectarContaDireta(db, { tokens: tokensDe(111), conta: 'loja-a', usuario: gestor, config, agora: AGORA });
    const [l] = await db.select().from(contasMarketplace).where(eq(contasMarketplace.id, contaId));
    expect(l).toMatchObject({ canal: 'MERCADO_LIVRE', conta: 'loja-a', sellerId: '111', situacao: 'ATIVA', conectadaPor: gestor.id });
    expect(l.accessToken).not.toBe('APP_USR-FALSO-TESTE');
    expect(decifrar(l.accessToken, chave)).toBe('APP_USR-FALSO-TESTE');
    expect(decifrar(l.refreshToken, chave)).toBe('TG-FALSO-TESTE');
    expect((await eventos('loja-a')).map((e) => e.acao)).toEqual(['ml_conta_direta_conectada']);
    expect(await contaDiretaDe(db, 'loja-a')).toEqual({ id: contaId, sellerId: '111', situacao: 'ATIVA' });
    expect(await contaDiretaDe(db, 'loja-b')).toBeNull();
  });

  it('duas contas diretas ao mesmo tempo', async () => {
    const gestor = await criarUsuarioTeste(db, 'GESTOR');
    await conectarContaDireta(db, { tokens: tokensDe(111), conta: 'loja-a', usuario: gestor, config, agora: AGORA });
    await conectarContaDireta(db, { tokens: tokensDe(222), conta: 'loja-b', usuario: gestor, config, agora: AGORA });
    const lista = await listarContasDiretas(db);
    expect(lista.map((c) => [c.conta, c.sellerId, c.situacao, c.conectadaPorNome])).toEqual([
      ['loja-a', '111', 'ATIVA', gestor.nome],
      ['loja-b', '222', 'ATIVA', gestor.nome],
    ]);
  });

  it('conta errada não grava nada', async () => {
    const gestor = await criarUsuarioTeste(db, 'GESTOR');
    const erro = await conectarContaDireta(db, { tokens: tokensDe(222), conta: 'loja-a', usuario: gestor, config, agora: AGORA }).catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(ErroContaDireta);
    expect(erro).toMatchObject({ motivo: 'conta_errada', vendedor: '222' });
    expect(await db.select().from(contasMarketplace)).toEqual([]);
    expect(await eventos('loja-a')).toEqual([]);
  });

  it('conta desconhecida', async () => {
    const gestor = await criarUsuarioTeste(db, 'GESTOR');
    const erro = await conectarContaDireta(db, { tokens: tokensDe(111), conta: 'nao-existe', usuario: gestor, config, agora: AGORA }).catch((e: unknown) => e);
    expect(erro).toMatchObject({ motivo: 'conta_desconhecida', vendedor: '111' });
    expect(await db.select().from(contasMarketplace)).toEqual([]);
  });

  it('vendedor repetido: recusa a conexão e lista as contas repetidas', async () => {
    await db.insert(contasBitbrain).values({ empresa: 'loja-c', nome: 'Loja C', sellerId: '111' });
    const gestor = await criarUsuarioTeste(db, 'GESTOR');
    const erro = await conectarContaDireta(db, { tokens: tokensDe(111), conta: 'loja-a', usuario: gestor, config, agora: AGORA }).catch((e: unknown) => e);
    expect(erro).toMatchObject({ motivo: 'vendedor_repetido', vendedor: '111' });
    expect(await contasComVendedorRepetido(db)).toEqual(new Set(['loja-a', 'loja-c']));
    expect(await db.select().from(contasMarketplace)).toEqual([]);
  });

  it('reconexão: uma linha só, de volta a ATIVA, com a mesma conta', async () => {
    const gestor = await criarUsuarioTeste(db, 'GESTOR');
    const { contaId } = await conectarContaDireta(db, { tokens: tokensDe(111), conta: 'loja-a', usuario: gestor, config, agora: AGORA });
    await db.update(contasMarketplace).set({ situacao: 'RECONECTAR' }).where(eq(contasMarketplace.id, contaId));
    const outra = await conectarContaDireta(db, { tokens: tokensDe(111), conta: 'loja-a', usuario: gestor, config, agora: AGORA });
    expect(outra.contaId).toBe(contaId);
    const linhas = await db.select().from(contasMarketplace);
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toMatchObject({ situacao: 'ATIVA', conta: 'loja-a' });
  });

  it('Bitbrain trocou o vendedor da conta: reconectar com o vendedor novo deixa uma linha só, do vendedor novo, ATIVA', async () => {
    const gestor = await criarUsuarioTeste(db, 'GESTOR');
    await conectarContaDireta(db, { tokens: tokensDe(111), conta: 'loja-a', usuario: gestor, config, agora: AGORA });
    await db.update(contasBitbrain).set({ sellerId: '999' }).where(eq(contasBitbrain.empresa, 'loja-a'));
    const { contaId } = await conectarContaDireta(db, { tokens: tokensDe(999), conta: 'loja-a', usuario: gestor, config, agora: AGORA });
    const linhas = await db.select().from(contasMarketplace);
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toMatchObject({ id: contaId, conta: 'loja-a', sellerId: '999', situacao: 'ATIVA' });
  });

  it('o vendedor já pertence a OUTRA conta direta: recusa (vendedor_repetido) e não move a linha', async () => {
    const gestor = await criarUsuarioTeste(db, 'GESTOR');
    await conectarContaDireta(db, { tokens: tokensDe(111), conta: 'loja-a', usuario: gestor, config, agora: AGORA });
    // Troca cruzada: o Bitbrain passa a listar o vendedor 111 também na loja-b (que não é repetido na lista, pois loja-a mudou).
    await db.update(contasBitbrain).set({ sellerId: '333' }).where(eq(contasBitbrain.empresa, 'loja-a'));
    await db.update(contasBitbrain).set({ sellerId: '111' }).where(eq(contasBitbrain.empresa, 'loja-b'));
    const erro = await conectarContaDireta(db, { tokens: tokensDe(111), conta: 'loja-b', usuario: gestor, config, agora: AGORA }).catch((e: unknown) => e);
    expect(erro).toMatchObject({ motivo: 'vendedor_repetido', vendedor: '111' });
    const linhas = await db.select().from(contasMarketplace);
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toMatchObject({ conta: 'loja-a', sellerId: '111' });
    expect(await eventos('loja-b')).toEqual([]);
  });

  it('linha antiga do vendedor com conta nula (modo api) continua sendo adotada', async () => {
    const gestor = await criarUsuarioTeste(db, 'GESTOR');
    await db.insert(contasMarketplace).values({ canal: 'MERCADO_LIVRE', sellerId: '111', accessToken: 'x', refreshToken: 'y', expiraEm: AGORA, situacao: 'ATIVA' });
    await conectarContaDireta(db, { tokens: tokensDe(111), conta: 'loja-a', usuario: gestor, config, agora: AGORA });
    const linhas = await db.select().from(contasMarketplace);
    expect(linhas).toHaveLength(1);
    expect(linhas[0]).toMatchObject({ conta: 'loja-a', sellerId: '111' });
  });

  it('voltar ao Bitbrain apaga só a conta pedida; repetir devolve false e não cria evento', async () => {
    const gestor = await criarUsuarioTeste(db, 'GESTOR');
    await conectarContaDireta(db, { tokens: tokensDe(111), conta: 'loja-a', usuario: gestor, config, agora: AGORA });
    await conectarContaDireta(db, { tokens: tokensDe(222), conta: 'loja-b', usuario: gestor, config, agora: AGORA });
    expect(await voltarAoBitbrain(db, 'loja-a', gestor, AGORA)).toBe(true);
    expect((await listarContasDiretas(db)).map((c) => c.conta)).toEqual(['loja-b']);
    expect((await eventos('loja-a')).map((e) => e.acao)).toEqual(['ml_conta_direta_conectada', 'ml_conta_direta_desconectada']);
    expect(await voltarAoBitbrain(db, 'loja-a', gestor, AGORA)).toBe(false);
    expect(await eventos('loja-a')).toHaveLength(2);
  });

  it('Operador não conecta nem volta', async () => {
    const operador = await criarUsuarioTeste(db, 'OPERADOR');
    await expect(conectarContaDireta(db, { tokens: tokensDe(111), conta: 'loja-a', usuario: operador, config, agora: AGORA })).rejects.toBeInstanceOf(ErroContaML);
    await expect(voltarAoBitbrain(db, 'loja-a', operador, AGORA)).rejects.toBeInstanceOf(ErroContaML);
  });
});
