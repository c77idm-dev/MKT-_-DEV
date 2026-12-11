import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EMPRESA_FALSA_SEM_CATALOGO, SELLER_FALSO_SEM_CATALOGO } from '@/conectores/marketplace/bitbrain/falso';
import { ErroML, type ClienteML } from '@/conectores/marketplace/mercadolivre/cliente';
import { ConectorML } from '@/conectores/marketplace/mercadolivre/conector';
import { esquemaAnuncio } from '@/conectores/marketplace/mercadolivre/esquemas';
import { contasBitbrain, eanRepetidoCatalogo, empresas, importacoesCatalogoMl, produtoAnuncio, produtos } from '@/db/schema';
import { empresaDaConta } from '@/modules/empresas/contas';
import { FilaMemoria } from '@/modules/fila/fila';
import { listarEventos } from '@/modules/historico/eventos';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarProdutoTeste, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { contaDiretaTeste, contasFalsasTeste } from '../../../tests/helpers/fabricas-bitbrain';
import { ConectorMLMemoria, contaMLTeste, tokensTeste } from '../../../tests/helpers/fabricas-ml';
import { usarMLDireto, usarModoBitbrain } from '../../../tests/helpers/modo-bitbrain';
import { importarCatalogoDaConta, listarImportacoesCatalogo, pedirImportacaoCatalogo, reimportarCatalogos } from './catalogo';
import { NA_FILA_PARADA_APOS_MS, PARADA_APOS_MS } from './catalogo-dominio';

/** Catálogo do ML por empresa (extra): pedir, importar, semanal. Contra o Bitbrain falso, sem espera entre as chamadas. */
const { db, sql } = criarDbTeste();
const T0 = new Date('2026-12-11T10:00:00Z');
const T1 = new Date('2026-12-11T11:00:00Z');
let fila: FilaMemoria;

beforeEach(async () => {
  await limparTabelas(sql);
  fila = new FilaMemoria();
  usarModoBitbrain();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
afterAll(() => sql.end());

const linha = async (conta: string) => (await db.select().from(importacoesCatalogoMl).where(eq(importacoesCatalogoMl.conta, conta)))[0];
const empresaDe = async (conta: string) => (await db.select().from(empresas).where(eq(empresas.contaBitbrain, conta)))[0];
const produto = async (sku: string) => (await db.select().from(produtos).where(eq(produtos.sku, sku)))[0];

/** Pede (como o Gestor) e roda a tarefa da conta. */
async function importar(conta: string, agora = T0, extra: Partial<Parameters<typeof importarCatalogoDaConta>[2]> = {}) {
  const gestor = await criarUsuarioTeste(db, 'GESTOR');
  await db
    .insert(importacoesCatalogoMl)
    .values({ conta, situacao: 'NA_FILA', pedidaEm: agora, pedidaPor: gestor.id })
    .onConflictDoUpdate({ target: importacoesCatalogoMl.conta, set: { situacao: 'NA_FILA', pedidaEm: agora, total: null, lidos: 0, criados: 0, completados: 0, semSku: 0, erros: 0, vinculos: 0, ausentes: 0, semEanRepetido: 0, mensagem: null } });
  await importarCatalogoDaConta(db, conta, { pedidaEm: agora.toISOString(), agora, ultimaTentativa: false, intervaloMs: 0, ...extra });
}

describe('importarCatalogoDaConta', () => {
  it('importa a Loja Falsa 1: cria os produtos com foto, EAN e anúncio; liga à empresa; conta sem SKU e erro; CONCLUIDA', async () => {
    await contasFalsasTeste(db, { recebe: ['loja-falsa-1'] });
    await importar('loja-falsa-1');
    const l = await linha('loja-falsa-1');
    expect(l).toMatchObject({ situacao: 'CONCLUIDA', total: 5, lidos: 5, criados: 4, completados: 0, semSku: 1, erros: 1, vinculos: 4, ausentes: 0 });
    const fone = await produto('CAT-FONE-01');
    expect(fone).toMatchObject({ descricao: 'Fone Catalogo Bluetooth', ean: '7895555000116', mlItemId: 'MLB8000000001' });
    expect(fone.fotoUrl).toMatch(/^https:\/\/imagens\.ml-falso\.example\//);
    expect(await produto('CAT-CAM-AZ')).toMatchObject({ descricao: expect.stringContaining('Camiseta Catalogo') });
    expect(await produto('CAT-PAUSA-01')).toBeDefined();
    expect(await produto('CAT-404')).toBeUndefined();
    const emp = await empresaDe('loja-falsa-1');
    const ligacoes = await db.select().from(produtoAnuncio);
    expect(ligacoes).toHaveLength(4);
    expect(ligacoes.every((x) => x.empresaId === emp.id)).toBe(true);
    expect(ligacoes.find((x) => x.mlItemId === 'MLB8000000004')?.statusMl).toBe('paused');
    expect(ligacoes.filter((x) => x.mlItemId === 'MLB8000000002').map((x) => x.variacaoId).sort()).toEqual(['8100000001', '8100000002']);
  });

  it('o mesmo SKU nas duas lojas: um produto, duas ligações, título da primeira importada; o EAN repetido do kit fica registrado', async () => {
    await contasFalsasTeste(db, { recebe: ['loja-falsa-1', 'loja-falsa-2'] });
    await importar('loja-falsa-1');
    await importar('loja-falsa-2');
    const todos = await db.select().from(produtos).where(eq(produtos.sku, 'CAT-FONE-01'));
    expect(todos).toHaveLength(1);
    expect(todos[0].descricao).toBe('Fone Catalogo Bluetooth');
    const ligadas = await db.select().from(produtoAnuncio).where(eq(produtoAnuncio.produtoId, todos[0].id));
    expect(ligadas.map((x) => x.mlItemId).sort()).toEqual(['MLB8000000001', 'MLB8000000011']);
    expect(await linha('loja-falsa-2')).toMatchObject({ situacao: 'CONCLUIDA', criados: 2, semEanRepetido: 1 });
    // CAT-KIT-2 repete o GTIN do CAT-FONE-01 (dono): entra sem EAN e o par fica registrado, com a empresa
    expect((await produto('CAT-KIT-2')).ean).toBeNull();
    const pares = await db.select().from(eanRepetidoCatalogo);
    expect(pares).toEqual([
      expect.objectContaining({ sku: 'CAT-KIT-2', skuDono: 'CAT-FONE-01', ean: '7895555000116', titulo: 'Kit com o mesmo GTIN', tituloDono: 'Fone Catalogo Bluetooth', empresaId: (await empresaDe('loja-falsa-2')).id }),
    ]);
  });

  it('reimportar não duplica o par do EAN repetido nem os produtos, e renova as ligações', async () => {
    await contasFalsasTeste(db, { recebe: ['loja-falsa-1', 'loja-falsa-2'] });
    await importar('loja-falsa-1');
    await importar('loja-falsa-2');
    await importar('loja-falsa-1', T1);
    await importar('loja-falsa-2', T1);
    expect(await db.select().from(eanRepetidoCatalogo)).toHaveLength(1);
    expect(await linha('loja-falsa-2')).toMatchObject({ criados: 0, completados: 0, semEanRepetido: 1 });
    expect(await db.select().from(produtoAnuncio)).toHaveLength(7);
    const [par] = await db.select().from(eanRepetidoCatalogo);
    expect(par.vistoEm).toEqual(T1);
  });

  it('produto já cadastrado: só completa foto, EAN e anúncio vazios; descrição, fornecedor, NCM, custo e unidade ficam iguais; a ligação nasce mesmo assim', async () => {
    await contasFalsasTeste(db, { recebe: ['loja-falsa-1'] });
    const id = await criarProdutoTeste(db, { sku: 'CAT-FONE-01', descricao: 'Nome que o Gestor deu', ncm: '85183000', custo: '12.50', unidade: 'CX' });
    await importar('loja-falsa-1');
    const p = await produto('CAT-FONE-01');
    expect(p).toMatchObject({ id, descricao: 'Nome que o Gestor deu', ncm: '85183000', custo: '12.50', unidade: 'CX', ean: '7895555000116', mlItemId: 'MLB8000000001' });
    expect(p.fotoUrl).not.toBeNull();
    expect((await linha('loja-falsa-1')).completados).toBe(1);
    expect((await db.select().from(produtoAnuncio).where(eq(produtoAnuncio.produtoId, id))).length).toBe(1);
  });

  it('anúncio que sumiu: leitura completa marca ausente_desde; leitura incompleta não marca', async () => {
    await contasFalsasTeste(db, { recebe: ['loja-falsa-1'] });
    const emp = await importar('loja-falsa-1').then(() => empresaDe('loja-falsa-1'));
    const p = await criarProdutoTeste(db, { sku: 'ANTIGO-1' });
    await db.insert(produtoAnuncio).values({ produtoId: p, empresaId: emp.id, mlItemId: 'MLB8999999999', statusMl: 'active', lidoEm: new Date('2026-12-01T00:00:00Z') });
    await importar('loja-falsa-1', T1);
    // a leitura tem 1 falha de lote (o anúncio 404): incompleta, nada marcado
    expect((await linha('loja-falsa-1')).ausentes).toBe(0);
    expect((await db.select().from(produtoAnuncio).where(eq(produtoAnuncio.mlItemId, 'MLB8999999999')))[0].ausenteDesde).toBeNull();
    expect((await linha('loja-falsa-1')).mensagem).toMatch(/incompleta/i);
  });

  it('lote que responde menos anúncios que o pedido: leitura incompleta, o anúncio omitido não é marcado como sumido', async () => {
    await contasFalsasTeste(db, { recebe: ['loja-falsa-1'] });
    const empresaId = await empresaDaConta(db, 'loja-falsa-1');
    const p = await criarProdutoTeste(db, { sku: 'OMITIDO-1' });
    await db.insert(produtoAnuncio).values({ produtoId: p, empresaId, mlItemId: 'MLB7000000002', statusMl: 'active', lidoEm: new Date('2026-12-01T00:00:00Z') });
    // O conector de verdade sobre um cliente de mentira: a busca traz 2 ids e o /items/bulk só devolve o primeiro.
    const cliente = {
      get: async (caminho: string) => {
        if (caminho.includes('/items/search')) return caminho.includes('status=active') ? { results: ['MLB7000000001', 'MLB7000000002'], paging: { total: 2 }, scroll_id: null } : { results: [], paging: { total: 0 }, scroll_id: null };
        return [{ id: 'MLB7000000001', status_code: 200, body: { id: 'MLB7000000001', title: 'Veio', status: 'active', attributes: [{ id: 'SELLER_SKU', value_name: 'VEIO-1' }], variations: [] } }];
      },
    } as unknown as ClienteML;
    await importar('loja-falsa-1', T1, { conector: new ConectorML({ sellerId: '123456789', cliente }) });
    expect(await linha('loja-falsa-1')).toMatchObject({ situacao: 'CONCLUIDA', total: 2, lidos: 2, erros: 1, ausentes: 0, mensagem: expect.stringMatching(/incompleta/i) });
    expect((await db.select().from(produtoAnuncio).where(eq(produtoAnuncio.mlItemId, 'MLB7000000002')))[0].ausenteDesde).toBeNull();
    expect(await produto('VEIO-1')).toBeDefined();
  });

  it('o mesmo SKU sem EAN (código repetido) em dois lotes conta uma vez só na execução', async () => {
    await contasFalsasTeste(db, { recebe: ['loja-falsa-1'] });
    await criarProdutoTeste(db, { sku: 'DONO-EAN', ean: '7891234567895' });
    const ids = Array.from({ length: 21 }, (_, i) => `MLB70000001${String(i).padStart(2, '0')}`);
    const repetido = (id: string) =>
      esquemaAnuncio.parse({ id, title: 'Kit repetido', status: 'active', attributes: [{ id: 'SELLER_SKU', value_name: 'REP-1' }, { id: 'GTIN', value_name: '7891234567895' }], variations: [] });
    const c = new ConectorMLMemoria();
    c.buscarAnunciosDaConta = async (status) => (status === 'active' ? { ids, total: ids.length } : { ids: [], total: 0 });
    // O 1º lote (20 ids) e o 2º (1 id) trazem, cada um, um anúncio do mesmo SKU.
    c.lerAnunciosEmLote = async (lote) => ({ anuncios: [repetido(lote[0])], falhas: 0 });
    await importar('loja-falsa-1', T0, { conector: c });
    expect(await linha('loja-falsa-1')).toMatchObject({ situacao: 'CONCLUIDA', lidos: 21, criados: 1, semEanRepetido: 1 });
    expect((await produto('REP-1')).ean).toBeNull();
  });

  it('leitura completa (loja 2, sem falhas): o anúncio que não veio mais ganha ausente_desde, e volta a nulo se reaparecer', async () => {
    await contasFalsasTeste(db, { recebe: ['loja-falsa-2'] });
    await importar('loja-falsa-2');
    const emp = await empresaDe('loja-falsa-2');
    const p = await criarProdutoTeste(db, { sku: 'ANTIGO-2' });
    await db.insert(produtoAnuncio).values({ produtoId: p, empresaId: emp.id, mlItemId: 'MLB8999999998', statusMl: 'active', lidoEm: new Date('2026-12-01T00:00:00Z') });
    await importar('loja-falsa-2', T1);
    expect((await linha('loja-falsa-2')).ausentes).toBe(1);
    const antigo = () => db.select().from(produtoAnuncio).where(eq(produtoAnuncio.mlItemId, 'MLB8999999998')).then((r) => r[0]);
    expect((await antigo()).ausenteDesde).toEqual(T1);
    const vistos = await db.select().from(produtoAnuncio).where(and(eq(produtoAnuncio.empresaId, emp.id)));
    expect(vistos.filter((x) => x.ausenteDesde === null)).toHaveLength(3);
  });

  it('a empresa sem catálogo (403 da rota): ERRO com a mensagem da rota, sem lançar', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await db.insert(contasBitbrain).values({ empresa: EMPRESA_FALSA_SEM_CATALOGO, nome: 'Sem Catálogo', sellerId: SELLER_FALSO_SEM_CATALOGO, recebeDevolucoes: true });
    await importar(EMPRESA_FALSA_SEM_CATALOGO);
    expect(await linha(EMPRESA_FALSA_SEM_CATALOGO)).toMatchObject({ situacao: 'ERRO', mensagem: 'A rota do Bitbrain recusou a leitura do catálogo (adendo não publicado ou pedido fora do contrato).' });
  });

  it('empresa sem conta no Bitbrain (404): ERRO e conta indisponível', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await db.insert(contasBitbrain).values({ empresa: 'sumiu', nome: 'Sumiu', sellerId: '555', recebeDevolucoes: true });
    await importar('sumiu');
    expect((await linha('sumiu')).situacao).toBe('ERRO');
    expect((await db.select().from(contasBitbrain).where(eq(contasBitbrain.empresa, 'sumiu')))[0].disponivel).toBe(false);
  });

  it('5xx: lança; na última tentativa grava ERRO e lança', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const conector = new ConectorMLMemoria();
    conector.buscarAnunciosDaConta = async () => {
      throw new ErroML(503, '{}', '/users/1/items/search');
    };
    await contasFalsasTeste(db, { recebe: ['loja-falsa-1'] });
    await expect(importar('loja-falsa-1', T0, { conector })).rejects.toBeInstanceOf(ErroML);
    expect((await linha('loja-falsa-1')).situacao).toBe('RODANDO');
    await expect(importar('loja-falsa-1', T0, { conector, ultimaTentativa: true })).rejects.toBeInstanceOf(ErroML);
    expect(await linha('loja-falsa-1')).toMatchObject({ situacao: 'ERRO', mensagem: 'O Mercado Livre não respondeu. Tente de novo mais tarde.' });
  });

  it('busca sem fim: ERRO, sem lançar e nunca CONCLUIDA; ids repetidos entre ativos e pausados são lidos uma vez e o scroll termina antes do 1º lote', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { ErroBuscaSemFim } = await import('@/conectores/marketplace/mercadolivre/conector');
    const semFim = new ConectorMLMemoria();
    semFim.buscarAnunciosDaConta = async () => {
      throw new ErroBuscaSemFim();
    };
    await contasFalsasTeste(db, { recebe: ['loja-falsa-1'] });
    await importar('loja-falsa-1', T0, { conector: semFim });
    expect(await linha('loja-falsa-1')).toMatchObject({ situacao: 'ERRO', mensagem: 'A lista de anúncios do ML não terminou.' });

    const ordem: string[] = [];
    const c = new ConectorMLMemoria();
    c.buscarAnunciosDaConta = async (status) => {
      ordem.push(`busca-${status}`);
      return { ids: ['MLB8000000001', 'MLB8000000002'], total: 2 };
    };
    c.lerAnunciosEmLote = async (ids) => {
      ordem.push(`lote-${ids.length}`);
      return { anuncios: [], falhas: 0 };
    };
    await importar('loja-falsa-1', T1, { conector: c });
    expect(ordem).toEqual(['busca-active', 'busca-paused', 'lote-2']);
    // total = 4 (2+2), ids distintos = 2: a diferença vira erro e a leitura é incompleta
    expect(await linha('loja-falsa-1')).toMatchObject({ situacao: 'CONCLUIDA', total: 4, erros: 2 });
  });

  it('nenhum scroll_id nem id de anúncio vai para o log', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const aviso = vi.spyOn(console, 'log').mockImplementation(() => {});
    await contasFalsasTeste(db, { recebe: ['loja-falsa-1'] });
    await importar('loja-falsa-1');
    const saida = JSON.stringify([...log.mock.calls, ...aviso.mock.calls]);
    expect(saida).not.toMatch(/scroll_id|MLB8\d+/);
  });

  it('nova tentativa: total, lidos, sem_sku e erros recomeçam; criados e completados continuam', async () => {
    await contasFalsasTeste(db, { recebe: ['loja-falsa-1'] });
    await importar('loja-falsa-1');
    await db.update(importacoesCatalogoMl).set({ situacao: 'RODANDO', criados: 4, erros: 9, semSku: 9, lidos: 9 });
    await importarCatalogoDaConta(db, 'loja-falsa-1', { pedidaEm: T0.toISOString(), agora: T1, ultimaTentativa: false, intervaloMs: 0 });
    expect(await linha('loja-falsa-1')).toMatchObject({ criados: 4, erros: 1, semSku: 1, lidos: 5, situacao: 'CONCLUIDA' });
  });

  it('tarefa antiga (pedidaEm de outro pedido) termina sem mexer na linha', async () => {
    await contasFalsasTeste(db, { recebe: ['loja-falsa-1'] });
    await db.insert(importacoesCatalogoMl).values({ conta: 'loja-falsa-1', situacao: 'NA_FILA', pedidaEm: T1 });
    await importarCatalogoDaConta(db, 'loja-falsa-1', { pedidaEm: T0.toISOString(), agora: T1, ultimaTentativa: false, intervaloMs: 0 });
    expect(await linha('loja-falsa-1')).toMatchObject({ situacao: 'NA_FILA', lidos: 0 });
    expect(await db.select().from(produtos)).toHaveLength(0);
  });

  it('conta com conexão direta é lida pela fábrica, pelo transporte do ML', async () => {
    usarMLDireto();
    await contaDiretaTeste(db, { conta: 'loja-direta', sellerId: '123456789', recebe: true });
    await importar('loja-direta');
    expect(await linha('loja-direta')).toMatchObject({ situacao: 'CONCLUIDA', criados: 4 });
    expect(await produto('CAT-FONE-01')).toBeDefined();
  });

  it('modo api: importa pela conta ATIVA e liga ao balde "A classificar"', async () => {
    vi.stubEnv('ML_CONECTOR', 'falso');
    usarMLDireto();
    await contaMLTeste(db, { tokens: tokensTeste({ userId: 123456789 }) });
    await importar('api');
    expect(await linha('api')).toMatchObject({ situacao: 'CONCLUIDA', criados: 4 });
    const baldes = await db.select().from(empresas).where(eq(empresas.aClassificar, true));
    expect(baldes).toHaveLength(1);
    expect((await db.select().from(produtoAnuncio))[0].empresaId).toBe(baldes[0].id);
  });
});

describe('pedirImportacaoCatalogo e a semanal', () => {
  it('só o Gestor pede', async () => {
    await contasFalsasTeste(db, { recebe: ['loja-falsa-1'] });
    const fiscal = await criarUsuarioTeste(db, 'FISCAL');
    await expect(pedirImportacaoCatalogo(db, fila, fiscal, T0)).rejects.toThrow(/Gestor/);
  });

  it('pede uma tarefa por conta marcada, grava NA_FILA e o evento; sem conta marcada avisa', async () => {
    const gestor = await criarUsuarioTeste(db, 'GESTOR');
    expect(await pedirImportacaoCatalogo(db, fila, gestor, T0)).toEqual({ pedidas: 0, emAndamento: 0, semContas: true });
    await contasFalsasTeste(db, { recebe: ['loja-falsa-1', 'loja-falsa-2'] });
    expect(await pedirImportacaoCatalogo(db, fila, gestor, T0)).toEqual({ pedidas: 2, emAndamento: 0, semContas: false });
    expect(fila.enviadas.map((e) => [e.nome, e.dados])).toEqual([
      ['ml.catalogo', { conta: 'loja-falsa-1', pedidaEm: T0.toISOString() }],
      ['ml.catalogo', { conta: 'loja-falsa-2', pedidaEm: T0.toISOString() }],
    ]);
    expect(await linha('loja-falsa-1')).toMatchObject({ situacao: 'NA_FILA', pedidaPor: gestor.id });
    expect((await listarEventos(db, 'catalogo_ml', 'loja-falsa-1')).map((e) => e.acao)).toEqual(['ml_catalogo_pedido']);
  });

  it('pedir duas vezes: a segunda não enfileira; NA_FILA há 40 min ainda espera a vez; além do prazo da fila libera', async () => {
    const gestor = await criarUsuarioTeste(db, 'GESTOR');
    await contasFalsasTeste(db, { recebe: ['loja-falsa-1'] });
    await pedirImportacaoCatalogo(db, fila, gestor, T0);
    expect(await pedirImportacaoCatalogo(db, fila, gestor, new Date(T0.getTime() + 60_000))).toEqual({ pedidas: 0, emAndamento: 1, semContas: false });
    expect(await pedirImportacaoCatalogo(db, fila, gestor, new Date(T0.getTime() + 40 * 60_000))).toEqual({ pedidas: 0, emAndamento: 1, semContas: false });
    expect(fila.enviadas).toHaveLength(1);
    expect(await pedirImportacaoCatalogo(db, fila, gestor, new Date(T0.getTime() + NA_FILA_PARADA_APOS_MS + 1))).toEqual({ pedidas: 1, emAndamento: 0, semContas: false });
    expect(fila.enviadas).toHaveLength(2);
  });

  it('RODANDO sem atualização há 30 min libera um novo pedido', async () => {
    const gestor = await criarUsuarioTeste(db, 'GESTOR');
    await contasFalsasTeste(db, { recebe: ['loja-falsa-1'] });
    await db.insert(importacoesCatalogoMl).values({ conta: 'loja-falsa-1', situacao: 'RODANDO', pedidaEm: T0, atualizadaEm: T0 });
    expect(await pedirImportacaoCatalogo(db, fila, gestor, new Date(T0.getTime() + PARADA_APOS_MS - 1000))).toEqual({ pedidas: 0, emAndamento: 1, semContas: false });
    expect(await pedirImportacaoCatalogo(db, fila, gestor, new Date(T0.getTime() + PARADA_APOS_MS + 1))).toEqual({ pedidas: 1, emAndamento: 0, semContas: false });
  });

  it('semanal: só contas já importadas e ainda marcadas; NA_FILA ou RODANDO não ganha outra tarefa', async () => {
    await contasFalsasTeste(db, { recebe: ['loja-falsa-1', 'loja-falsa-2'] });
    await db.insert(importacoesCatalogoMl).values([
      { conta: 'loja-falsa-1', situacao: 'CONCLUIDA', pedidaEm: T0 },
      { conta: 'loja-falsa-2', situacao: 'RODANDO', pedidaEm: T0, atualizadaEm: T1 },
    ]);
    expect(await reimportarCatalogos(db, fila, T1)).toBe(1);
    expect(fila.enviadas.map((e) => e.dados)).toEqual([{ conta: 'loja-falsa-1', pedidaEm: T1.toISOString() }]);
    expect((await linha('loja-falsa-1')).pedidaPor).toBeNull();
    await db.update(contasBitbrain).set({ recebeDevolucoes: false }).where(eq(contasBitbrain.empresa, 'loja-falsa-1'));
    await db.update(importacoesCatalogoMl).set({ situacao: 'CONCLUIDA' });
    expect(await reimportarCatalogos(db, fila, new Date(T1.getTime() + 1000))).toBe(1);
  });

  it('listarImportacoesCatalogo: NA_FILA há 40 min continua na fila (a fila roda uma conta por vez); além do prazo da fila vem como parada', async () => {
    await contasFalsasTeste(db, { recebe: ['loja-falsa-1'] });
    await db.insert(importacoesCatalogoMl).values({ conta: 'loja-falsa-1', situacao: 'NA_FILA', pedidaEm: T0, atualizadaEm: T0 });
    const aos40 = await listarImportacoesCatalogo(db, new Date(T0.getTime() + 40 * 60_000));
    expect(aos40.map((l) => [l.situacao, l.parada, l.mensagem])).toEqual([['NA_FILA', false, null]]);
    const depois = await listarImportacoesCatalogo(db, new Date(T0.getTime() + NA_FILA_PARADA_APOS_MS + 1));
    expect(depois.map((l) => [l.situacao, l.parada, l.mensagem])).toEqual([['NA_FILA', true, 'A importação parou. Toque em Importar de novo.']]);
  });

  it('listarImportacoesCatalogo: conta sem linha vem como nunca importada; RODANDO parada há 30 min vem como parada', async () => {
    await contasFalsasTeste(db, { recebe: ['loja-falsa-1', 'loja-falsa-2'] });
    await db.insert(importacoesCatalogoMl).values({ conta: 'loja-falsa-2', situacao: 'RODANDO', pedidaEm: T0, atualizadaEm: T0 });
    const lista = await listarImportacoesCatalogo(db, new Date(T0.getTime() + PARADA_APOS_MS + 1));
    expect(lista.map((l) => [l.conta, l.nome, l.situacao, l.parada])).toEqual([
      ['loja-falsa-1', 'Loja Falsa 1', null, false],
      ['loja-falsa-2', 'Loja Falsa 2', 'RODANDO', true],
    ]);
  });
});
