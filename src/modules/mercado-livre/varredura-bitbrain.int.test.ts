import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPRESA_FALSA_FORA_DO_AR } from '@/conectores/marketplace/bitbrain/falso';
import { ErroML } from '@/conectores/marketplace/mercadolivre/cliente';
import { ConectorML } from '@/conectores/marketplace/mercadolivre/conector';
import * as mlFalso from '@/conectores/marketplace/mercadolivre/falso';
import { contasBitbrain, contasMarketplace, devolucoes, reclamacoesMl } from '@/db/schema';
import { FilaMemoria } from '@/modules/fila/fila';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarEmpresaTeste, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { contaDiretaTeste, contasFalsasTeste } from '../../../tests/helpers/fabricas-bitbrain';
import { contaMLTeste, tokensTeste } from '../../../tests/helpers/fabricas-ml';
import { usarMLDireto, usarModoBitbrain } from '../../../tests/helpers/modo-bitbrain';
import { ErroContaReconectar } from './contas';
import { voltarAoBitbrain } from './contas-diretas';
import { JANELA_INICIAL_MS, pedirSincronizacaoAgora, renovarTokensML, SOBREPOSICAO_MS, sincronizarReclamacao, varrerReclamacoes } from './tarefas';

const { db, sql } = criarDbTeste();
const AGORA = new Date('2026-11-18T15:00:00Z');
let fila: FilaMemoria;

beforeEach(async () => {
  await limparTabelas(sql);
  fila = new FilaMemoria();
  usarModoBitbrain();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
afterAll(() => sql.end());

const conta = async (empresa: string) => (await db.select().from(contasBitbrain).where(eq(contasBitbrain.empresa, empresa)))[0];
const contaForaDoAr = () =>
  db.insert(contasBitbrain).values({ empresa: EMPRESA_FALSA_FORA_DO_AR, nome: 'Loja Fora', sellerId: '323456789', recebeDevolucoes: true });

describe('ml.varredura no modo bitbrain (§4.4, B6)', () => {
  it('varre só as contas marcadas e disponíveis, enfileira com a conta e grava a última sincronização de cada uma', async () => {
    await contasFalsasTeste(db, { recebe: ['loja-falsa-1'] });
    expect(await varrerReclamacoes(db, fila, AGORA)).toMatchObject({ enfileiradas: 1, contas: [{ empresa: 'loja-falsa-1', enfileiradas: 1 }] });
    expect(fila.enviadas.map((e) => [e.nome, e.dados])).toEqual([['ml.sincronizar-reclamacao', { claimId: '5200000001', conta: 'loja-falsa-1' }]]);
    expect((await conta('loja-falsa-1')).ultimaSincronizacaoEm).toEqual(AGORA);
    expect((await conta('loja-falsa-2')).ultimaSincronizacaoEm).toBeNull();
  });

  it('duas contas marcadas: cada uma enfileira as suas', async () => {
    await contasFalsasTeste(db, { recebe: ['loja-falsa-1', 'loja-falsa-2'] });
    await varrerReclamacoes(db, fila, AGORA);
    expect(fila.enviadas.map((e) => e.dados)).toEqual([
      { claimId: '5200000001', conta: 'loja-falsa-1' },
      { claimId: '5500000002', conta: 'loja-falsa-2' },
    ]);
  });

  it('a conta que falha não para a outra (D6); a que falhou não anda a última sincronização', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await contasFalsasTeste(db, { recebe: ['loja-falsa-1'] });
    await contaForaDoAr();
    const r = await varrerReclamacoes(db, fila, AGORA);
    expect(r).toMatchObject({ enfileiradas: 1 });
    expect(r?.contas).toEqual(
      expect.arrayContaining([
        { empresa: 'loja-falsa-1', enfileiradas: 1 },
        expect.objectContaining({ empresa: EMPRESA_FALSA_FORA_DO_AR, erro: expect.any(String) }),
      ]),
    );
    expect((await conta(EMPRESA_FALSA_FORA_DO_AR)).ultimaSincronizacaoEm).toBeNull();
  });

  it('todas as contas falham: a tarefa lança (nova tentativa e depois Falhas)', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await contaForaDoAr();
    await expect(varrerReclamacoes(db, fila, AGORA)).rejects.toBeInstanceOf(ErroML);
  });

  it('empresa que o Bitbrain não tem (404 da rota): fica indisponível e a varredura não lança', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await db.insert(contasBitbrain).values({ empresa: 'loja-sumida', nome: 'Loja Sumida', sellerId: '423456789', recebeDevolucoes: true });
    await expect(varrerReclamacoes(db, fila, AGORA)).resolves.toMatchObject({ enfileiradas: 0 });
    expect((await conta('loja-sumida')).disponivel).toBe(false);
  });

  it('primeira varredura olha 30 dias; depois, desde a última menos 10 min', async () => {
    const espiao = vi.spyOn(ConectorML.prototype, 'reclamacoesAtualizadasDesde');
    await contasFalsasTeste(db, { recebe: ['loja-falsa-1'] });
    await varrerReclamacoes(db, fila, AGORA);
    await varrerReclamacoes(db, fila, new Date(AGORA.getTime() + 15 * 60 * 1000));
    expect(espiao.mock.calls.map(([desde]) => desde)).toEqual([new Date(AGORA.getTime() - JANELA_INICIAL_MS), new Date(AGORA.getTime() - SOBREPOSICAO_MS)]);
  });

  it('sem conta marcada: nada a fazer', async () => {
    await contasFalsasTeste(db);
    expect(await varrerReclamacoes(db, fila, AGORA)).toEqual({ enfileiradas: 0, contas: [] });
  });
});

describe('"Sincronizar agora" e ml.renovar-token no modo bitbrain', () => {
  it('pedirSincronizacaoAgora enfileira ml.varredura sem chave única (D12)', async () => {
    await pedirSincronizacaoAgora(fila);
    await pedirSincronizacaoAgora(fila);
    expect(fila.enviadas).toEqual([
      { nome: 'ml.varredura', dados: {} },
      { nome: 'ml.varredura', dados: {} },
    ]);
  });

  it('renovarTokensML sem as variáveis da conexão direta não faz nada (não há token do ML deste lado, §4.2)', async () => {
    await contaMLTeste(db, { tokens: tokensTeste({ expiraEm: new Date(AGORA.getTime() + 60_000).toISOString() }) });
    expect(await renovarTokensML(db, AGORA)).toEqual({ renovadas: 0, reconectar: 0 });
    expect(await db.select().from(contasMarketplace)).toHaveLength(1);
  });
});

/** (extra) Conta direta: lida pelo ML, as outras pelo Bitbrain. O ML falso não acha reclamação na busca: o espião entrega a do cenário 1. */
describe('conexão direta com o ML na varredura (extra)', () => {
  const VENDEDOR_A = '111';
  const RECLAMACAO_DIRETA = mlFalso.idsFalsos(1, '00000001').reclamacaoId;

  /** Chamadas que chegaram ao ML (o fetch do cliente do ML), para provar o transporte. */
  let chamadasAoML: URL[];

  /**
   * A busca de reclamações do vendedor loja-a, feita pelo cliente do ML (não pelo Bitbrain), acha uma reclamação.
   * O resto cai no ML falso de verdade. Se a leitura da conta direta fosse pelo Bitbrain falso, esta busca nunca aconteceria.
   */
  function aBuscaDoMLDaContaAAcha() {
    chamadasAoML = [];
    const original = mlFalso.fetchFalsoML;
    vi.spyOn(mlFalso, 'fetchFalsoML').mockImplementation(async (entrada, init) => {
      const url = new URL(entrada instanceof Request ? entrada.url : String(entrada));
      chamadasAoML.push(url);
      if (url.pathname === '/post-purchase/v1/claims/search' && url.searchParams.get('player_user_id') === VENDEDOR_A) {
        return new Response(JSON.stringify({ paging: { total: 1, offset: 0, limit: 100 }, data: [{ id: RECLAMACAO_DIRETA, last_updated: AGORA.toISOString() }] }), { status: 200 });
      }
      return original(entrada, init);
    });
  }

  beforeEach(() => usarMLDireto());

  it('varredura mista: a direta pelo ML, a outra pelo Bitbrain, a em RECONECTAR avisa sem derrubar nem andar a sincronização', async () => {
    const erroNoLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    aBuscaDoMLDaContaAAcha();
    await contasFalsasTeste(db, { recebe: ['loja-falsa-1'] });
    await contaDiretaTeste(db, { conta: 'loja-a', sellerId: VENDEDOR_A, recebe: true });
    await contaDiretaTeste(db, { conta: 'loja-c', sellerId: '333', recebe: true, situacao: 'RECONECTAR' });
    const r = await varrerReclamacoes(db, fila, AGORA);
    expect(r).toMatchObject({ enfileiradas: 2 });
    expect(r?.contas).toEqual(
      expect.arrayContaining([
        { empresa: 'loja-a', enfileiradas: 1 },
        { empresa: 'loja-falsa-1', enfileiradas: 1 },
        { empresa: 'loja-c', erro: new ErroContaReconectar().message },
      ]),
    );
    expect(fila.enviadas.map((e) => e.dados)).toEqual(
      expect.arrayContaining([
        { claimId: RECLAMACAO_DIRETA, conta: 'loja-a' },
        { claimId: '5200000001', conta: 'loja-falsa-1' },
      ]),
    );
    expect(fila.enviadas).toHaveLength(2);
    expect((await conta('loja-a')).ultimaSincronizacaoEm).toEqual(AGORA);
    expect((await conta('loja-falsa-1')).ultimaSincronizacaoEm).toEqual(AGORA);
    expect((await conta('loja-c')).ultimaSincronizacaoEm).toBeNull();
    // A direta foi lida pelo cliente do ML (busca do vendedor dela); a em RECONECTAR nem chegou à rede e não foi marcada indisponível.
    const buscas = chamadasAoML.filter((u) => u.pathname === '/post-purchase/v1/claims/search').map((u) => u.searchParams.get('player_user_id'));
    expect(buscas.filter((v) => v === VENDEDOR_A)).toHaveLength(1);
    expect(buscas).not.toContain('333');
    expect((await conta('loja-c')).disponivel).toBe(true);
    expect((await conta('loja-a')).disponivel).toBe(true);
    expect(erroNoLog).not.toHaveBeenCalled();
  });

  it('só uma conta, e em RECONECTAR: devolve o erro dela no resultado, sem lançar', async () => {
    const erroNoLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    await contaDiretaTeste(db, { conta: 'loja-c', sellerId: '333', recebe: true, situacao: 'RECONECTAR' });
    expect(await varrerReclamacoes(db, fila, AGORA)).toEqual({ enfileiradas: 0, contas: [{ empresa: 'loja-c', erro: new ErroContaReconectar().message }] });
    expect((await conta('loja-c')).disponivel).toBe(true);
    expect(erroNoLog).not.toHaveBeenCalled();
  });

  it('conta direta que o Bitbrain não lista mais (indisponível): continua sendo lida', async () => {
    aBuscaDoMLDaContaAAcha();
    await contaDiretaTeste(db, { conta: 'loja-a', sellerId: VENDEDOR_A, recebe: true, disponivel: false });
    expect(await varrerReclamacoes(db, fila, AGORA)).toEqual({ enfileiradas: 1, contas: [{ empresa: 'loja-a', enfileiradas: 1 }] });
    expect((await conta('loja-a')).ultimaSincronizacaoEm).toEqual(AGORA);
  });

  it('voltar ao Bitbrain com tarefa na fila: a tarefa lê pelo Bitbrain falso e grava a conta na reclamação', async () => {
    await contasFalsasTeste(db, { recebe: ['loja-falsa-1'] });
    await contaDiretaTeste(db, { conta: 'loja-falsa-1', sellerId: '555', recebe: true });
    const gestor = await criarUsuarioTeste(db, 'GESTOR');
    expect(await voltarAoBitbrain(db, 'loja-falsa-1', gestor, AGORA)).toBe(true);
    expect(await sincronizarReclamacao(db, fila, '5200000001', AGORA, 'loja-falsa-1')).toMatchObject({ acao: 'criada' });
    const [r] = await db.select({ conta: reclamacoesMl.conta }).from(reclamacoesMl).where(eq(reclamacoesMl.claimId, '5200000001'));
    expect(r.conta).toBe('loja-falsa-1');
  });

  it('a devolução da conta direta cai na empresa da conta, não no balde', async () => {
    await contaDiretaTeste(db, { conta: 'loja-a', sellerId: VENDEDOR_A, recebe: true });
    const empresaId = await criarEmpresaTeste(db, { nome: 'Loja A Ltda', contaBitbrain: 'loja-a' });
    expect(await sincronizarReclamacao(db, fila, RECLAMACAO_DIRETA, AGORA, 'loja-a')).toMatchObject({ acao: 'criada' });
    const [r] = await db.select({ conta: reclamacoesMl.conta }).from(reclamacoesMl).where(eq(reclamacoesMl.claimId, RECLAMACAO_DIRETA));
    expect(r.conta).toBe('loja-a');
    const [d] = await db.select({ empresaId: devolucoes.empresaId }).from(devolucoes).where(eq(devolucoes.reclamacaoId, RECLAMACAO_DIRETA));
    expect(d.empresaId).toBe(empresaId);
  });

  it('conta direta em RECONECTAR: a sincronização de uma reclamação dela termina sem erro e sem ler nada', async () => {
    await contaDiretaTeste(db, { conta: 'loja-c', sellerId: '333', recebe: true, situacao: 'RECONECTAR' });
    expect(await sincronizarReclamacao(db, fila, RECLAMACAO_DIRETA, AGORA, 'loja-c')).toBeNull();
  });

  it('erro do ML numa conta direta: o corpo (com dado do comprador) não vai para o log nem para o resultado', async () => {
    const log = [vi.spyOn(console, 'error'), vi.spyOn(console, 'warn'), vi.spyOn(console, 'log')].map((e) => e.mockImplementation(() => {}));
    // Sem o Bitbrain falso liberado, o ML falso também não vale: a conta direta chama o fetch global (que aqui responde 500).
    vi.stubEnv('BITBRAIN_URL', 'https://bitbrain.exemplo.test');
    vi.stubEnv('PERMITIR_FALSOS', '0');
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ buyer: { nickname: 'COMPRADOR-SECRETO' } }), { status: 500 }));
    await contaDiretaTeste(db, { conta: 'loja-a', sellerId: VENDEDOR_A, recebe: true });
    const erro = await varrerReclamacoes(db, fila, AGORA).catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(ErroML);
    const tudo = JSON.stringify([...log.flatMap((e) => e.mock.calls), (erro as Error).message]);
    expect(tudo).not.toContain('COMPRADOR-SECRETO');
    expect(log[0]).toHaveBeenCalled();
  });
});
