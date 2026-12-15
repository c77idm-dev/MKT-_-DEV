import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { contasBitbrain, contasMarketplace, contestacoesCanal, devolucoes, eanRepetidoCatalogo, empresas, importacoesCatalogoMl, notificacoesRecebidas, produtoAnuncio, produtos, reclamacoesMl } from '@/db/schema';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarDevolucaoTeste, criarUsuarioTeste } from '../../../tests/helpers/fabricas';

const { db, sql } = criarDbTeste();
beforeEach(async () => {
  await limparTabelas(sql);
});
afterAll(async () => {
  await sql.end();
});

/** O postgres.js põe o nome da restrição no erro; o Drizzle pode embrulhá-lo em `cause`. */
function restricao(erro: unknown): string | undefined {
  const e = erro as { constraint_name?: string; cause?: { constraint_name?: string } };
  return e.constraint_name ?? e.cause?.constraint_name;
}

async function devolucaoML() {
  const operador = await criarUsuarioTeste(db);
  return criarDevolucaoTeste(db, operador, { canal: 'MERCADO_LIVRE' });
}

describe('tabelas do Mercado Livre (contrato §4.2)', () => {
  it('conta: uma por canal e vendedor, ATIVA por padrão, sem sincronização ainda', async () => {
    const valores = { canal: 'MERCADO_LIVRE' as const, sellerId: '123', accessToken: 'a', refreshToken: 'r', expiraEm: new Date() };
    const [conta] = await db.insert(contasMarketplace).values(valores).returning();
    expect(conta).toMatchObject({ situacao: 'ATIVA', ultimaSincronizacaoEm: null, conectadaPor: null });
    const erro = await db.insert(contasMarketplace).values(valores).catch((e: unknown) => e);
    expect(restricao(erro)).toBe('contas_marketplace_canal_seller_uq');
  });

  it('conta (extra): única quando preenchida, várias nulas, e precisa existir em contas_bitbrain', async () => {
    await db.insert(contasBitbrain).values({ empresa: 'megadino', nome: 'IDM Shop', sellerId: '25255785' });
    const base = { canal: 'MERCADO_LIVRE' as const, accessToken: 'a', refreshToken: 'r', expiraEm: new Date() };
    await db.insert(contasMarketplace).values({ ...base, sellerId: '1', conta: 'megadino' });
    const duplicada = await db.insert(contasMarketplace).values({ ...base, sellerId: '2', conta: 'megadino' }).catch((e: unknown) => e);
    expect(restricao(duplicada)).toBe('contas_marketplace_conta_uq');
    await db.insert(contasMarketplace).values({ ...base, sellerId: '3' });
    await db.insert(contasMarketplace).values({ ...base, sellerId: '4' });
    const inexistente = await db.insert(contasMarketplace).values({ ...base, sellerId: '5', conta: 'nao-existe' }).catch((e: unknown) => e);
    expect(restricao(inexistente)).toBe('contas_marketplace_conta_contas_bitbrain_empresa_fk');
  });

  it('conta do Bitbrain: nasce sem receber devoluções e disponível', async () => {
    const [conta] = await db.insert(contasBitbrain).values({ empresa: 'megadino', nome: 'IDM Shop', sellerId: '25255785' }).returning();
    expect(conta).toMatchObject({ recebeDevolucoes: false, disponivel: true, ultimaSincronizacaoEm: null, atualizadaPor: null });
  });

  it('reclamacoes_ml: extras anuláveis; valores fora da lista são recusados pelo banco', async () => {
    await db.insert(reclamacoesMl).values({ claimId: '5000000101', sincronizadaEm: new Date() });
    const [r] = await db.select().from(reclamacoesMl).where(eq(reclamacoesMl.claimId, '5000000101'));
    expect(r).toMatchObject({ conta: null, urgente: null, afetaReputacao: null, ehFull: null, dinheiro: null, respostaPendente: null });
    const casos = [
      ['5000000102', { afetaReputacao: 'X' }, 'reclamacoes_ml_afeta_reputacao'],
      ['5000000103', { triagemCondicao: 'X' }, 'reclamacoes_ml_triagem_condicao'],
      ['5000000104', { dinheiro: 'X' }, 'reclamacoes_ml_dinheiro'],
      ['5000000105', { respostaPendente: 'X' }, 'reclamacoes_ml_resposta_pendente'],
    ] as const;
    for (const [claimId, valores, nome] of casos) {
      const erro = await db
        .insert(reclamacoesMl)
        .values({ claimId, sincronizadaEm: new Date(), ...(valores as unknown as Record<string, never>) })
        .catch((e: unknown) => e);
      expect(restricao(erro)).toBe(nome);
    }
  });

  it('contestação: uma por devolução, nasce AGUARDANDO_GESTOR, motivo só de SRF2 a SRF6', async () => {
    const d = await devolucaoML();
    const [c] = await db.insert(contestacoesCanal).values({ devolucaoId: d.id, motivoCanal: 'SRF2', mensagem: 'm' }).returning();
    expect(c).toMatchObject({ status: 'AGUARDANDO_GESTOR', evidencias: [], erro: null, revisadoPor: null, enviadaEm: null });

    const repetida = await db.insert(contestacoesCanal).values({ devolucaoId: d.id, motivoCanal: 'SRF3', mensagem: 'm' }).catch((e: unknown) => e);
    expect(restricao(repetida)).toBe('contestacoes_canal_devolucao_id_unique');

    const outra = await devolucaoML();
    const invalida = await db.insert(contestacoesCanal).values({ devolucaoId: outra.id, motivoCanal: 'SRF9', mensagem: 'm' }).catch((e: unknown) => e);
    expect(restricao(invalida)).toBe('contestacoes_canal_motivo');
  });

  it('apagar a devolução apaga a contestação e solta a reclamação (set null)', async () => {
    const d = await devolucaoML();
    await db.insert(contestacoesCanal).values({ devolucaoId: d.id, motivoCanal: 'SRF6', mensagem: 'm' });
    await db.insert(reclamacoesMl).values({ claimId: '5000000001', returnId: '6000000001', devolucaoId: d.id, sincronizadaEm: new Date() });
    await db.delete(devolucoes).where(eq(devolucoes.id, d.id));
    expect(await db.select().from(contestacoesCanal)).toEqual([]);
    const [reclamacao] = await db.select().from(reclamacoesMl);
    expect(reclamacao).toMatchObject({ claimId: '5000000001', devolucaoId: null });
  });

  it('aviso recebido guarda a referência externa (o claim_id)', async () => {
    await db.insert(notificacoesRecebidas).values({ canal: 'mercado_livre', payload: {}, referenciaExterna: '5000000001' });
    const [aviso] = await db.select().from(notificacoesRecebidas);
    expect(aviso.referenciaExterna).toBe('5000000001');
  });
});

describe('tabelas do catálogo do ML por empresa (extra, migração 0032)', () => {
  async function empresaETestes() {
    const [empresa] = await db.insert(empresas).values({ nome: 'Loja do Catálogo' }).returning();
    const [outra] = await db.insert(empresas).values({ nome: 'Outra Loja' }).returning();
    const [produto] = await db.insert(produtos).values({ sku: 'CAT-1', descricao: 'Produto' }).returning();
    return { empresa, outra, produto };
  }
  const agora = new Date('2026-12-11T12:00:00Z');

  it('produto_anuncio: recusa o mesmo (empresa, anúncio, variação), aceita o anúncio em outra empresa e recusa status fora do enum', async () => {
    const { empresa, outra, produto } = await empresaETestes();
    const base = { produtoId: produto.id, empresaId: empresa.id, mlItemId: 'MLB1', statusMl: 'active', lidoEm: agora };
    const [l] = await db.insert(produtoAnuncio).values(base).returning();
    expect(l).toMatchObject({ variacaoId: '', ausenteDesde: null });
    const repetida = await db.insert(produtoAnuncio).values(base).catch((e: unknown) => e);
    expect(restricao(repetida)).toBe('produto_anuncio_uq');
    await db.insert(produtoAnuncio).values({ ...base, variacaoId: '10' });
    await db.insert(produtoAnuncio).values({ ...base, empresaId: outra.id });
    const ruim = await db.insert(produtoAnuncio).values({ ...base, mlItemId: 'MLB2', statusMl: 'closed' }).catch((e: unknown) => e);
    expect(restricao(ruim)).toBe('produto_anuncio_status_ml');
  });

  it('apagar o produto apaga as ligações; empresa com ligação não se apaga', async () => {
    const { empresa, produto } = await empresaETestes();
    await db.insert(produtoAnuncio).values({ produtoId: produto.id, empresaId: empresa.id, mlItemId: 'MLB1', statusMl: 'paused', lidoEm: agora });
    const empresaApagada = await db.delete(empresas).where(eq(empresas.id, empresa.id)).catch((e: unknown) => e);
    expect(empresaApagada).toBeInstanceOf(Error);
    await db.delete(produtos).where(eq(produtos.id, produto.id));
    expect(await db.select().from(produtoAnuncio)).toEqual([]);
  });

  it('ean_repetido_catalogo: único por (empresa, SKU, SKU dono, EAN)', async () => {
    const { empresa } = await empresaETestes();
    const v = { empresaId: empresa.id, sku: 'B', skuDono: 'A', ean: '7891234567895', titulo: 'Kit', tituloDono: 'Unidade', vistoEm: agora };
    await db.insert(eanRepetidoCatalogo).values(v);
    expect(restricao(await db.insert(eanRepetidoCatalogo).values(v).catch((e: unknown) => e))).toBe('ean_repetido_catalogo_uq');
  });

  it('importacoes_catalogo_ml: grava, lê e recusa situação fora do enum', async () => {
    await db.insert(importacoesCatalogoMl).values({ conta: 'megadino', situacao: 'NA_FILA', pedidaEm: agora });
    const [l] = await db.select().from(importacoesCatalogoMl).where(eq(importacoesCatalogoMl.conta, 'megadino'));
    expect(l).toMatchObject({ situacao: 'NA_FILA', total: null, lidos: 0, semEanRepetido: 0, ausentes: 0 });
    const ruim = await db.insert(importacoesCatalogoMl).values({ conta: 'x', situacao: 'NADA' as 'ERRO', pedidaEm: agora }).catch((e: unknown) => e);
    expect(ruim).toBeInstanceOf(Error);
  });
});
