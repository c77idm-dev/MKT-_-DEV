import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { ProdutoDoAnuncioML } from '@/conectores/marketplace/mercadolivre/tipos';
import { devolucoes, eventosHistorico, itensDevolucao, produtos } from '@/db/schema';
import { obterConferencia } from '@/modules/conferencia/leitura';
import { listarEventos } from '@/modules/historico/eventos';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarDevolucaoTeste, criarFornecedorTeste, criarProdutoTeste, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { dadosDevolucaoMLTeste, devolucaoExternaTeste } from '../../../tests/helpers/fabricas-ml';
import { cadastrarProdutosDosAnuncios, eanSemZerosIgual } from './produtos-anuncio';
import { aplicarReclamacao, type ResultadoAplicacao } from './sincronizar';

/** Produtos do ML (extra, emenda E22): a sincronização cadastra o SKU que falta e completa só os campos vazios. */
const { db, sql } = criarDbTeste();
const AGORA = new Date('2026-11-19T15:00:00Z');
const FOTO = 'https://http2.mlstatic.com/D_611111-MLB70000000001_072026-O.jpg';
const OUTRA_FOTO = 'https://http2.mlstatic.com/D_622222-MLB70000000002_072026-O.jpg';
const EAN = '7891234567895';

beforeEach(async () => {
  await limparTabelas(sql);
});
afterAll(async () => {
  await sql.end();
});

function anuncio(m: Partial<ProdutoDoAnuncioML> = {}): ProdutoDoAnuncioML {
  return { sku: 'fone-01', mlItemId: 'MLB3456789012', descricao: 'Fone de Ouvido Bluetooth', ean: EAN, fotoUrl: FOTO, ...m };
}

/** Devolução do ML com um item por SKU (quantidade 1) e os produtos dos anúncios. */
function reclamacaoCom(skus: string[], produtosDosAnuncios: ProdutoDoAnuncioML[], m: Parameters<typeof devolucaoExternaTeste>[0] = {}) {
  const d = devolucaoExternaTeste({ itens: skus.map((sku) => ({ pedido: 'P1', sku, ean: null, quantidade: 1 })), ...m });
  return { d, dados: dadosDevolucaoMLTeste(d, { produtos: produtosDosAnuncios }) };
}

function idDa(r: ResultadoAplicacao): string {
  if (!('devolucaoId' in r)) throw new Error(`esperava uma devolução, veio ${r.acao}`);
  return r.devolucaoId;
}

async function produtoDoSku(sku: string) {
  const [p] = await db.select().from(produtos).where(eq(produtos.sku, sku));
  return p;
}

async function ligacoes(devolucaoId: string) {
  return (await db.select().from(itensDevolucao).where(eq(itensDevolucao.devolucaoId, devolucaoId)).orderBy(asc(itensDevolucao.unidade))).map(
    (i) => [i.sku, i.produtoEsperadoId],
  );
}

describe('produtos do ML na sincronização (extra)', () => {
  it('SKU fora do cadastro: cadastra o produto pelo anúncio, liga os itens e grava o evento do produto', async () => {
    const { dados } = reclamacaoCom(['fone-01'], [anuncio()]);
    const devolucaoId = idDa(await aplicarReclamacao(db, dados, AGORA));
    const p = await produtoDoSku('FONE-01');
    expect(p).toMatchObject({
      descricao: 'Fone de Ouvido Bluetooth',
      ean: EAN,
      fotoUrl: FOTO,
      mlItemId: 'MLB3456789012',
      fornecedorId: null,
      ncm: null,
      custo: null,
      unidade: null,
    });
    expect(await ligacoes(devolucaoId)).toEqual([['FONE-01', p.id]]);
    const eventos = await listarEventos(db, 'produto', p.id);
    expect(eventos).toHaveLength(1);
    expect(eventos[0]).toMatchObject({ acao: 'ml_produto_criado', usuarioNome: null });
    expect(eventos[0].dados).toMatchObject({ sku: 'FONE-01', mlItemId: 'MLB3456789012', reclamacaoId: dados.reclamacaoId });
  });

  it('produto que já existe: preenche só foto, EAN e anúncio vazios; nunca mexe em descrição, fornecedor, NCM, custo e unidade', async () => {
    const fornecedor = await criarFornecedorTeste(db, { cnpj: '11222333000181' });
    const id = await criarProdutoTeste(db, { sku: 'FONE-01', ean: null, descricao: 'Fone do cadastro', cnpjFornecedor: '11222333000181', ncm: '85183000', custo: '45.90', unidade: 'UN' });
    const { dados } = reclamacaoCom(['fone-01'], [anuncio({ descricao: 'Título do anúncio' })]);
    const devolucaoId = idDa(await aplicarReclamacao(db, dados, AGORA));
    expect(await produtoDoSku('FONE-01')).toMatchObject({
      id,
      descricao: 'Fone do cadastro',
      fornecedorId: fornecedor,
      ncm: '85183000',
      custo: '45.90',
      unidade: 'UN',
      ean: EAN,
      fotoUrl: FOTO,
      mlItemId: 'MLB3456789012',
    });
    expect(await ligacoes(devolucaoId)).toEqual([['FONE-01', id]]);
    const eventos = await listarEventos(db, 'produto', id);
    expect(eventos.map((e) => e.acao)).toEqual(['ml_produto_completado']);
    expect(eventos[0].dados).toMatchObject({ campos: ['foto_url', 'ml_item_id', 'ean'] });
  });

  it('produto com foto, EAN e anúncio já preenchidos: nada muda e nenhum evento', async () => {
    const id = await criarProdutoTeste(db, { sku: 'FONE-01', ean: '7891234567888', descricao: 'Fone do cadastro' });
    await db.update(produtos).set({ fotoUrl: OUTRA_FOTO, mlItemId: 'MLB1' }).where(eq(produtos.id, id));
    await aplicarReclamacao(db, reclamacaoCom(['fone-01'], [anuncio()]).dados, AGORA);
    expect(await produtoDoSku('FONE-01')).toMatchObject({ ean: '7891234567888', fotoUrl: OUTRA_FOTO, mlItemId: 'MLB1', descricao: 'Fone do cadastro' });
    expect(await listarEventos(db, 'produto', id)).toEqual([]);
  });

  it('EAN que já é de outro produto não é copiado (nem no cadastro novo, nem no que existe sem EAN)', async () => {
    await criarProdutoTeste(db, { sku: 'OUTRO-SKU', ean: EAN });
    await aplicarReclamacao(db, reclamacaoCom(['zero-03'], [anuncio({ sku: 'zero-03', mlItemId: 'MLB3', ean: `0${EAN}` })]).dados, AGORA);
    expect(await produtoDoSku('ZERO-03')).toMatchObject({ ean: null });
    const semEan = await criarProdutoTeste(db, { sku: 'CABO-02', ean: null });
    await aplicarReclamacao(db, reclamacaoCom(['fone-01', 'cabo-02'], [anuncio(), anuncio({ sku: 'cabo-02', mlItemId: 'MLB2' })]).dados, AGORA);
    expect(await produtoDoSku('FONE-01')).toMatchObject({ ean: null, fotoUrl: FOTO });
    expect(await produtoDoSku('CABO-02')).toMatchObject({ id: semEan, ean: null, fotoUrl: FOTO, mlItemId: 'MLB2' });
  });

  it('dois anúncios com o mesmo GTIN na mesma devolução: só o 1º SKU (em ordem) fica com o EAN', async () => {
    await aplicarReclamacao(db, reclamacaoCom(['b-02', 'a-01'], [anuncio({ sku: 'b-02', mlItemId: 'MLB2' }), anuncio({ sku: 'a-01', mlItemId: 'MLB1' })]).dados, AGORA);
    expect(await produtoDoSku('A-01')).toMatchObject({ ean: EAN });
    expect(await produtoDoSku('B-02')).toMatchObject({ ean: null });
  });

  it('a nova sincronização de uma devolução antiga (de antes dos produtos do ML) liga os itens ainda sem produto', async () => {
    const { d, dados } = reclamacaoCom(['fone-01', 'cabo-02'], []);
    const devolucaoId = idDa(await aplicarReclamacao(db, dados, AGORA));
    expect(await ligacoes(devolucaoId)).toEqual([
      ['FONE-01', null],
      ['CABO-02', null],
    ]);
    // CABO-02 entrou no cadastro sem ligar os itens (como um produto gravado direto no banco).
    const [cabo] = await db.insert(produtos).values({ sku: 'CABO-02', descricao: 'Cabo' }).returning({ id: produtos.id });
    const r = await aplicarReclamacao(db, dadosDevolucaoMLTeste({ ...d, statusCanal: 'delivered/delivered' }, { produtos: [anuncio()] }), AGORA);
    expect(r).toMatchObject({ acao: 'atualizada', devolucaoId });
    const fone = await produtoDoSku('FONE-01');
    expect(await ligacoes(devolucaoId)).toEqual([
      ['FONE-01', fone.id],
      ['CABO-02', cabo.id],
    ]);
  });

  it('não troca a ligação que já existe', async () => {
    const outro = await criarProdutoTeste(db, { sku: 'OUTRO-SKU' });
    const { d, dados } = reclamacaoCom(['fone-01'], []);
    const devolucaoId = idDa(await aplicarReclamacao(db, dados, AGORA));
    await db.update(itensDevolucao).set({ produtoEsperadoId: outro }).where(eq(itensDevolucao.devolucaoId, devolucaoId));
    await aplicarReclamacao(db, dadosDevolucaoMLTeste(d, { produtos: [anuncio()] }), AGORA);
    expect(await ligacoes(devolucaoId)).toEqual([['FONE-01', outro]]);
  });

  it('devolução manual vinculada ao ML (D9): cadastra o produto e liga os itens dela', async () => {
    const operador = await criarUsuarioTeste(db);
    // O formulário e a planilha gravam o SKU já normalizado (validarNovaDevolucao).
    const manual = await criarDevolucaoTeste(db, operador, { canal: 'MERCADO_LIVRE', pedido: 'P-MANUAL', itens: [{ sku: 'FONE-01', quantidade: 1 }] });
    const { dados } = reclamacaoCom(['fone-01'], [anuncio()], { pedidos: ['P-MANUAL'] });
    expect(await aplicarReclamacao(db, dados, AGORA)).toMatchObject({ acao: 'vinculada', devolucaoId: manual.id });
    expect(await ligacoes(manual.id)).toEqual([['FONE-01', (await produtoDoSku('FONE-01')).id]]);
  });

  it('sem título não cadastra (a descrição é obrigatória), SKU de mais de 60 caracteres também não; a devolução entra igual', async () => {
    const longo = 'S'.repeat(61);
    const { dados } = reclamacaoCom(['fone-01', longo], [anuncio({ descricao: null }), anuncio({ sku: longo, mlItemId: 'MLB2' })]);
    const devolucaoId = idDa(await aplicarReclamacao(db, dados, AGORA));
    expect(await db.select().from(produtos)).toEqual([]);
    expect((await ligacoes(devolucaoId)).map(([, p]) => p)).toEqual([null, null]);
  });

  it('o mesmo SKU em dois itens vira um produto só', async () => {
    await aplicarReclamacao(db, reclamacaoCom(['fone-01', 'FONE-01 '], [anuncio(), anuncio({ sku: 'FONE-01 ', mlItemId: 'MLB2' })]).dados, AGORA);
    expect(await db.select({ sku: produtos.sku, mlItemId: produtos.mlItemId }).from(produtos)).toEqual([{ sku: 'FONE-01', mlItemId: 'MLB3456789012' }]);
  });

  it('reclamação só de consulta (low_cost) não cadastra produto', async () => {
    const { dados } = reclamacaoCom(['fone-01'], [anuncio()], { semEnvioFisico: true });
    expect(await aplicarReclamacao(db, dados, AGORA)).toMatchObject({ acao: 'so_consulta' });
    expect(await db.select().from(produtos)).toEqual([]);
    expect(await db.select().from(devolucoes)).toEqual([]);
  });

  it('sincronizar de novo não cadastra outra vez nem repete o evento', async () => {
    const { d, dados } = reclamacaoCom(['fone-01'], [anuncio()]);
    await aplicarReclamacao(db, dados, AGORA);
    await aplicarReclamacao(db, dadosDevolucaoMLTeste(d, { produtos: [anuncio({ fotoUrl: OUTRA_FOTO })] }), AGORA);
    expect(await db.select().from(produtos)).toHaveLength(1);
    expect((await produtoDoSku('FONE-01')).fotoUrl).toBe(FOTO);
    expect(await db.select({ acao: eventosHistorico.acao }).from(eventosHistorico).where(eq(eventosHistorico.entidade, 'produto'))).toEqual([
      { acao: 'ml_produto_criado' },
    ]);
  });

  it('liga os itens de TODAS as devoluções do mesmo SKU ainda não lidas (manual de outro canal), como criarProduto', async () => {
    const operador = await criarUsuarioTeste(db);
    const outra = await criarDevolucaoTeste(db, operador, { canal: 'SHOPEE', pedido: 'P-SHOPEE', itens: [{ sku: 'FONE-01', quantidade: 1 }] });
    expect(await ligacoes(outra.id)).toEqual([['FONE-01', null]]);
    await aplicarReclamacao(db, reclamacaoCom(['fone-01'], [anuncio()]).dados, AGORA);
    expect(await ligacoes(outra.id)).toEqual([['FONE-01', (await produtoDoSku('FONE-01')).id]]);
  });

  it('item já lido (ean_lido) sem produto continua sem ligação e não vira divergente', async () => {
    const operador = await criarUsuarioTeste(db);
    const outra = await criarDevolucaoTeste(db, operador, { canal: 'SHOPEE', pedido: 'P-SHOPEE', itens: [{ sku: 'FONE-01', quantidade: 1 }] });
    await db.update(itensDevolucao).set({ eanLido: EAN }).where(eq(itensDevolucao.devolucaoId, outra.id));
    await aplicarReclamacao(db, reclamacaoCom(['fone-01'], [anuncio()]).dados, AGORA);
    expect(await ligacoes(outra.id)).toEqual([['FONE-01', null]]);
    const conf = await obterConferencia(db, { id: outra.id });
    expect(conf?.itens[0].divergente).toBe(false);
  });

  it('erro no cadastro do produto não impede a sincronização da reclamação (savepoint)', async () => {
    const { dados } = reclamacaoCom(['fone-01'], [anuncio({ mlItemId: 'MLB\u0000' })]);
    const r = await aplicarReclamacao(db, dados, AGORA);
    expect(r).toMatchObject({ acao: 'criada' });
    expect(await db.select().from(produtos)).toEqual([]);
    expect(await ligacoes(idDa(r))).toEqual([['FONE-01', null]]);
  });
});

describe('produtos do ML pelo catálogo (extra)', () => {
  it('origem do catálogo vai para o evento; SKU novo de anúncio sem título vem em semTitulo', async () => {
    const r = await cadastrarProdutosDosAnuncios(db, [anuncio({ sku: 'cat-1' }), anuncio({ sku: 'cat-2', descricao: null, ean: null })], AGORA, { catalogo: 'megadino' });
    expect(r.criados).toEqual(['CAT-1']);
    expect(r.semTitulo).toEqual(['CAT-2']);
    const p = await produtoDoSku('CAT-1');
    const [e] = await listarEventos(db, 'produto', p.id);
    expect(e.dados).toMatchObject({ catalogo: 'megadino' });
    expect(e.dados).not.toHaveProperty('reclamacaoId');
  });

  it('produtoPorSku traz também o produto que já existia sem mudança', async () => {
    const existente = await criarProdutoTeste(db, { sku: 'JA-1', descricao: 'Já cadastrado', ean: EAN });
    const r = await cadastrarProdutosDosAnuncios(db, [anuncio({ sku: 'ja-1', ean: EAN, fotoUrl: null }), anuncio({ sku: 'novo-1', ean: null })], AGORA, { catalogo: 'x' });
    expect(r.criados).toEqual(['NOVO-1']);
    expect(r.produtoPorSku.get('JA-1')).toBe(existente);
    expect(r.produtoPorSku.get('NOVO-1')).toBe((await produtoDoSku('NOVO-1')).id);
  });

  it('EAN já usado por outro produto: o produto entra sem EAN e conta em eanRepetido', async () => {
    await criarProdutoTeste(db, { sku: 'DONO', descricao: 'Dono do EAN', ean: EAN });
    const r = await cadastrarProdutosDosAnuncios(db, [anuncio({ sku: 'segundo', ean: EAN })], AGORA, { catalogo: 'x' });
    expect(r.criados).toEqual(['SEGUNDO']);
    expect(r.eanRepetido).toEqual([{ sku: 'SEGUNDO', skuDono: 'DONO', ean: EAN, titulo: 'Fone de Ouvido Bluetooth', tituloDono: 'Dono do EAN' }]);
    expect((await produtoDoSku('SEGUNDO')).ean).toBeNull();
  });

  it('a procura do dono do EAN usa o índice de expressão produtos_ean_sem_zeros_idx (a expressão da consulta é a do índice)', async () => {
    const consulta = db.select({ id: produtos.id }).from(produtos).where(eanSemZerosIgual(`0${EAN}`)).toSQL();
    const plano = await sql.begin(async (t) => {
      // Tabela de teste vazia: sem isto o planejador prefere ler a tabela inteira mesmo com o índice certo.
      await t.unsafe('set local enable_seqscan = off');
      return t.unsafe(`explain ${consulta.sql}`, consulta.params as string[]);
    });
    expect(plano.map((l) => l['QUERY PLAN']).join('\n')).toContain('produtos_ean_sem_zeros_idx');
  });

  it('dois SKUs com o mesmo GTIN em transações ao mesmo tempo: a segunda espera a trava do EAN e só a primeira fica com o código', async () => {
    let soltar = () => {};
    const segurar = new Promise<void>((ok) => (soltar = ok));
    let avisar = () => {};
    const primeiraGravou = new Promise<void>((ok) => (avisar = ok));
    const primeira = db.transaction(async (tx) => {
      const r = await cadastrarProdutosDosAnuncios(tx, [anuncio({ sku: 'kit-a' })], AGORA, { catalogo: 'conta-a' });
      avisar();
      await segurar; // a transação fica aberta, com o KIT-A gravado e ainda sem commit
      return r;
    });
    await primeiraGravou;
    let segundaTerminou = false;
    // O mesmo GTIN com um zero à esquerda: a trava é pelo EAN sem zeros, como a comparação.
    const segunda = db
      .transaction((tx) => cadastrarProdutosDosAnuncios(tx, [anuncio({ sku: 'kit-b', ean: `0${EAN}` })], AGORA, { catalogo: 'conta-b' }))
      .finally(() => (segundaTerminou = true));
    await new Promise((ok) => setTimeout(ok, 400));
    const esperou = !segundaTerminou;
    soltar();
    const [a, b] = await Promise.all([primeira, segunda]);
    expect(esperou).toBe(true);
    expect(a.eanRepetido).toEqual([]);
    expect(b.eanRepetido).toMatchObject([{ sku: 'KIT-B', skuDono: 'KIT-A', ean: `0${EAN}` }]);
    expect((await produtoDoSku('KIT-A')).ean).toBe(EAN);
    expect((await produtoDoSku('KIT-B')).ean).toBeNull();
  });

  it('lote com vários EANs: pede as travas em ordem estável (ordenadas, sem repetir), antes de procurar o dono', async () => {
    const pedidos: string[] = [];
    await db.transaction(async (tx) => {
      const executar = tx.execute.bind(tx);
      tx.execute = ((consulta: Parameters<typeof executar>[0]) => {
        const lida = db.select({ x: consulta as never }).from(produtos).toSQL();
        if (lida.sql.includes('pg_advisory_xact_lock')) pedidos.push(String(lida.params[0]));
        return executar(consulta);
      }) as typeof tx.execute;
      await cadastrarProdutosDosAnuncios(
        tx,
        [anuncio({ sku: 'z-1', ean: '7891234567895' }), anuncio({ sku: 'a-1', ean: '0007891000100103' }), anuncio({ sku: 'm-1', ean: '07891234567895' }), anuncio({ sku: 's-1', ean: null })],
        AGORA,
        { catalogo: 'x' },
      );
    });
    expect(pedidos).toEqual(['produtos.ean:7891000100103', 'produtos.ean:7891234567895']);
  });
});
