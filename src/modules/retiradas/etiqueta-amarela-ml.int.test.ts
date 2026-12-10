import { and, asc, eq, sql as sqlDrizzle } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErroML } from '@/conectores/marketplace/mercadolivre/cliente';
import { idsFalsos } from '@/conectores/marketplace/mercadolivre/falso';
import type { VendaML } from '@/conectores/marketplace/mercadolivre/tipos';
import { definirConectorParaTestes } from '@/conectores/marketplace/registro';
import { devolucoes, itensDevolucao, retiradasFull } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { FLUXO_DAS_NOVAS } from '@/modules/devolucoes/dominio';
import { definirFilaParaTestes, FilaMemoria } from '@/modules/fila/fila';
import { listarEventos } from '@/modules/historico/eventos';
import { aplicarReclamacao } from '@/modules/mercado-livre/sincronizar';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarDevolucaoTeste, criarEmpresaTeste, criarUsuarioDaEmpresa, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { contaDiretaTeste, contasFalsasTeste } from '../../../tests/helpers/fabricas-bitbrain';
import { ConectorMLMemoria, dadosDevolucaoMLTeste, devolucaoExternaTeste } from '../../../tests/helpers/fabricas-ml';
import { usarMLDireto, usarModoBitbrain } from '../../../tests/helpers/modo-bitbrain';
import { obterRetirada } from './consultas';
import { ErroRetirada } from './erros';
import { criarPeloPedidoMLEDarChegada, criarRetirada, procurarPelaEtiquetaAmarela } from './retiradas';

/**
 * (extra, 08/12) Etiqueta amarela pelo pedido do ML: a devolução que ainda não está no sistema (a reclamação veio antes da
 * integração ou já foi encerrada no ML) é lida no ML pela conta da empresa da retirada, e o Operador a cria com a chegada.
 */
const { db, sql } = criarDbTeste();
const PEDIDO = '2000018490532372';
const NA_ETIQUETA = PEDIDO.slice(1); // a etiqueta corta o 2 do começo

let operador: UsuarioSessao;
let empresaId: string;
let conector: ConectorMLMemoria;

function venda(m: Partial<VendaML> = {}): VendaML {
  return {
    pedidoId: PEDIDO,
    vendidaEm: new Date('2026-09-16T13:20:00Z'),
    situacao: 'paid',
    situacaoEnvio: null,
    itens: [{ anuncioId: 'MLB111', titulo: 'Brinquedo dinossauro', sku: ' 104824 ', variacaoId: null, quantidade: 1, valorUnitario: 99.9 }],
    ...m,
  };
}

async function devolucoesDoPedido(pedido = PEDIDO) {
  return db
    .select()
    .from(devolucoes)
    .where(sqlDrizzle`${devolucoes.pedidosExternos} && ARRAY[${pedido}]::text[]`)
    .orderBy(asc(devolucoes.numero));
}

async function retiradaAberta(etiqueta = `FULL-AMARELA-ML-${Date.now().toString(36)}`) {
  return criarRetirada(db, etiqueta, operador, empresaId);
}

beforeEach(async () => {
  await limparTabelas(sql);
  definirFilaParaTestes(new FilaMemoria());
  await contasFalsasTeste(db);
  empresaId = await criarEmpresaTeste(db, { nome: 'Megadino 2', contaBitbrain: 'loja-falsa-1' });
  operador = await criarUsuarioDaEmpresa(db, 'OPERADOR', empresaId);
  conector = new ConectorMLMemoria();
  definirConectorParaTestes('MERCADO_LIVRE', conector);
});
afterEach(() => {
  definirConectorParaTestes('MERCADO_LIVRE', null);
  vi.unstubAllEnvs();
});
afterAll(async () => {
  await sql.end();
});

describe('procurar pela etiqueta amarela: o pedido que não está no sistema é lido no ML (extra, 08/12)', () => {
  it('nada no sistema: lê o pedido inteiro na conta da empresa e mostra a venda, sem criar nada', async () => {
    conector.vendas.set(PEDIDO, venda());
    const r = await retiradaAberta();
    expect(await procurarPelaEtiquetaAmarela(db, r.id, NA_ETIQUETA, operador)).toEqual({ tipo: 'pedido_no_ml', codigoLido: NA_ETIQUETA, venda: venda() });
    expect(conector.consultasVenda).toEqual([PEDIDO]);
    expect(await devolucoesDoPedido()).toEqual([]);
  });

  it('achada no sistema: a busca de sempre, sem ler o ML', async () => {
    conector.vendas.set(PEDIDO, venda());
    const r = await retiradaAberta();
    const d = await criarDevolucaoTeste(db, operador, { canal: 'MERCADO_LIVRE', pedido: PEDIDO }, empresaId);
    expect(await procurarPelaEtiquetaAmarela(db, r.id, PEDIDO, operador)).toMatchObject({ tipo: 'escolher', ids: [d.id] });
    expect(conector.consultasVenda).toEqual([]);
  });

  it('pedido que não é da conta, ou o ML fora do ar: a resposta diz qual, sem criar nada', async () => {
    const r = await retiradaAberta();
    expect(await procurarPelaEtiquetaAmarela(db, r.id, PEDIDO, operador)).toEqual({ tipo: 'pedido_fora_da_conta', pedido: PEDIDO, empresa: 'Megadino 2' });
    conector.falhaNaVenda = new ErroML(429, '{"error":"local_rate_limited"}', `/orders/${PEDIDO}`);
    expect(await procurarPelaEtiquetaAmarela(db, r.id, PEDIDO, operador)).toEqual({ tipo: 'ml_indisponivel', pedido: PEDIDO });
    conector.falhaNaVenda = new TypeError('fetch failed');
    expect(await procurarPelaEtiquetaAmarela(db, r.id, PEDIDO, operador)).toEqual({ tipo: 'ml_indisponivel', pedido: PEDIDO });
    expect(await devolucoesDoPedido()).toEqual([]);
  });

  it('empresa sem conta do ML: "não encontrada", como antes, sem ler o ML', async () => {
    const semConta = await criarEmpresaTeste(db, { nome: 'Sem Conta' });
    const outro = await criarUsuarioDaEmpresa(db, 'OPERADOR', semConta);
    const r = await criarRetirada(db, 'FULL-SEM-CONTA', outro, semConta);
    conector.vendas.set(PEDIDO, venda());
    expect(await procurarPelaEtiquetaAmarela(db, r.id, PEDIDO, outro)).toEqual({ tipo: 'nao_encontrada', rastreio: PEDIDO });
    expect(conector.consultasVenda).toEqual([]);
  });
});

describe('"Criar a devolução e dar chegada" (extra, 08/12)', () => {
  it('cria a devolução do ML pelo pedido relido no ML e registra a chegada pela retirada', async () => {
    conector.vendas.set(
      PEDIDO,
      venda({
        itens: [
          { anuncioId: 'MLB111', titulo: 'Brinquedo dinossauro', sku: ' 104824 ', variacaoId: null, quantidade: 2, valorUnitario: 99.9 },
          { anuncioId: 'MLB222', titulo: 'Sem SKU', sku: null, variacaoId: null, quantidade: 1, valorUnitario: 10 },
          { anuncioId: 'MLB333', titulo: 'Cabo', sku: 'cabo-02', variacaoId: null, quantidade: 1, valorUnitario: 10 },
        ],
      }),
    );
    const r = await retiradaAberta();
    const agora = new Date('2026-12-08T14:00:00Z');
    const resultado = await criarPeloPedidoMLEDarChegada(db, r.id, NA_ETIQUETA, operador, agora);
    const [d] = await devolucoesDoPedido();
    expect(resultado).toEqual({ tipo: 'recebidas', codigos: [d.codigo], em: agora, achadaPor: 'PEDIDO_ML' });
    expect(conector.consultasVenda).toEqual([PEDIDO]);
    expect(d).toMatchObject({
      canal: 'MERCADO_LIVRE',
      origem: 'MANUAL',
      status: 'AGUARDANDO_CONFERENCIA',
      empresaId,
      pedidosExternos: [PEDIDO],
      fluxoVersao: FLUXO_DAS_NOVAS,
      devolucaoExternaId: null,
      recebidaEm: agora,
      recebidaPor: operador.id,
      criadoPor: operador.id,
    });
    const itens = await db.select().from(itensDevolucao).where(eq(itensDevolucao.devolucaoId, d.id)).orderBy(asc(itensDevolucao.unidade));
    expect(itens.map((i) => i.sku)).toEqual(['104824', '104824', 'CABO-02']);
    const eventos = await listarEventos(db, 'devolucao', d.id);
    expect(eventos.map((e) => e.acao)).toEqual(['criada', 'recebida']);
    expect(eventos[0]).toMatchObject({
      para: 'PENDENTE_CHEGADA',
      usuarioNome: operador.nome,
      em: agora,
      dados: { origem: 'MANUAL', unidades: 3, pedidoML: { pedido: PEDIDO, retiradaFull: r.codigo, situacao: 'paid' } },
    });
    expect(eventos[1]).toMatchObject({
      de: 'PENDENTE_CHEGADA',
      para: 'AGUARDANDO_CONFERENCIA',
      dados: { codigoLido: NA_ETIQUETA, achadaPor: 'PEDIDO_ML', retiradaFull: r.codigo },
    });
    // Conta como chegada pela etiqueta amarela da retirada (a retirada só com etiquetas amarelas também conclui).
    expect((await obterRetirada(db, r.codigo))?.chegadasEtiquetaAmarela).toBe(1);
  });

  it('a devolução apareceu no sistema entre a busca e o toque: volta à busca de sempre e não cria outra', async () => {
    conector.vendas.set(PEDIDO, venda());
    const r = await retiradaAberta();
    const d = await criarDevolucaoTeste(db, operador, { canal: 'MERCADO_LIVRE', pedido: PEDIDO }, empresaId);
    expect(await criarPeloPedidoMLEDarChegada(db, r.id, PEDIDO, operador)).toMatchObject({ tipo: 'escolher', ids: [d.id], codigoLido: PEDIDO });
    expect((await devolucoesDoPedido()).map((x) => x.id)).toEqual([d.id]);
    expect((await devolucoesDoPedido())[0].status).toBe('PENDENTE_CHEGADA');
  });

  it('retirada que não está Aberta, ou o perfil Fiscal: recusa, sem ler o ML e sem criar nada', async () => {
    conector.vendas.set(PEDIDO, venda());
    const r = await retiradaAberta();
    await db.update(retiradasFull).set({ situacao: 'CONFERIDA', concluidaEm: new Date() }).where(eq(retiradasFull.id, r.id));
    await expect(criarPeloPedidoMLEDarChegada(db, r.id, PEDIDO, operador)).rejects.toThrow(new ErroRetirada('Esta retirada já foi conferida.'));
    const aberta = await retiradaAberta('FULL-AMARELA-FISCAL');
    await expect(criarPeloPedidoMLEDarChegada(db, aberta.id, PEDIDO, await criarUsuarioTeste(db, 'FISCAL'))).rejects.toThrow(
      new ErroRetirada('Seu perfil não pode registrar retiradas do Full.'),
    );
    expect(conector.consultasVenda).toEqual([]);
    expect(await devolucoesDoPedido()).toEqual([]);
  });

  it('pedido que não é da conta da empresa: recusa, sem criar nada', async () => {
    const r = await retiradaAberta();
    expect(await criarPeloPedidoMLEDarChegada(db, r.id, PEDIDO, operador)).toEqual({ tipo: 'pedido_fora_da_conta', pedido: PEDIDO, empresa: 'Megadino 2' });
    expect(await devolucoesDoPedido()).toEqual([]);
  });

  it('o ML fora do ar: nada é criado', async () => {
    conector.falhaNaVenda = new ErroML(503, '{"message":"internal"}', `/orders/${PEDIDO}`);
    const r = await retiradaAberta();
    expect(await criarPeloPedidoMLEDarChegada(db, r.id, PEDIDO, operador)).toEqual({ tipo: 'ml_indisponivel', pedido: PEDIDO });
    expect(await devolucoesDoPedido()).toEqual([]);
  });

  it('nenhum item do pedido tem SKU: recusa com a mensagem, sem criar nada', async () => {
    conector.vendas.set(PEDIDO, venda({ itens: [{ anuncioId: 'MLB111', titulo: 'Sem SKU', sku: null, variacaoId: null, quantidade: 1, valorUnitario: 10 }] }));
    const r = await retiradaAberta();
    await expect(criarPeloPedidoMLEDarChegada(db, r.id, PEDIDO, operador)).rejects.toThrow(
      new ErroRetirada(`O pedido ${PEDIDO} no Mercado Livre não tem o SKU dos itens: não dá para criar a devolução por aqui. Separe o pacote e avise o Gestor.`),
    );
    expect(await devolucoesDoPedido()).toEqual([]);
  });

  it('a sincronização do ML liga a reclamação que chega depois a esta devolução, sem criar outra', async () => {
    conector.vendas.set(PEDIDO, venda());
    const r = await retiradaAberta();
    await criarPeloPedidoMLEDarChegada(db, r.id, PEDIDO, operador);
    const [criada] = await devolucoesDoPedido();
    const externa = devolucaoExternaTeste({ pedidos: [PEDIDO], itens: [{ pedido: PEDIDO, sku: '104824', ean: null, quantidade: 1 }] });
    const aplicado = await aplicarReclamacao(db, dadosDevolucaoMLTeste(externa), new Date(), undefined, 'loja-falsa-1');
    expect(aplicado).toMatchObject({ acao: 'vinculada', devolucaoId: criada.id, status: 'AGUARDANDO_CONFERENCIA' });
    const depois = await devolucoesDoPedido();
    expect(depois.map((x) => x.id)).toEqual([criada.id]);
    expect(depois[0]).toMatchObject({ devolucaoExternaId: externa.devolucaoExternaId, reclamacaoId: externa.reclamacaoId });
  });

  it('pelo Bitbrain (falso), só na conta da empresa da retirada: o pedido do cenário vira a devolução com o SKU do ML', async () => {
    definirConectorParaTestes('MERCADO_LIVRE', null);
    usarModoBitbrain();
    const pedido = idsFalsos(1, '00080812').pedidos[0];
    const r = await retiradaAberta();
    const achado = await procurarPelaEtiquetaAmarela(db, r.id, pedido, operador);
    expect(achado).toMatchObject({ tipo: 'pedido_no_ml', venda: { pedidoId: pedido, situacao: 'paid', itens: [{ sku: 'MLF-FONE-01', quantidade: 1 }] } });
    expect(await criarPeloPedidoMLEDarChegada(db, r.id, pedido, operador)).toMatchObject({ tipo: 'recebidas' });
    const [d] = await devolucoesDoPedido(pedido);
    expect(d).toMatchObject({ status: 'AGUARDANDO_CONFERENCIA', empresaId });
    const itens = await db.select({ sku: itensDevolucao.sku }).from(itensDevolucao).where(and(eq(itensDevolucao.devolucaoId, d.id)));
    expect(itens).toEqual([{ sku: 'MLF-FONE-01' }]);
  });

  it('empresa com conta direta: o pedido é lido pelo ML falso, não pelo Bitbrain (extra)', async () => {
    definirConectorParaTestes('MERCADO_LIVRE', null);
    usarModoBitbrain();
    usarMLDireto();
    // A conta do Bitbrain da empresa passa a ser direta; o Bitbrain falso não a conhece mais (a leitura só funciona pelo ML).
    await contaDiretaTeste(db, { conta: 'loja-direta', sellerId: '999', recebe: true });
    const direta = await criarEmpresaTeste(db, { nome: 'Loja Direta', contaBitbrain: 'loja-direta' });
    const doDireto = await criarUsuarioDaEmpresa(db, 'OPERADOR', direta);
    const pedido = idsFalsos(1, '00080813').pedidos[0];
    const r = await criarRetirada(db, 'FULL-DIRETA', doDireto, direta);
    expect(await procurarPelaEtiquetaAmarela(db, r.id, pedido, doDireto)).toMatchObject({
      tipo: 'pedido_no_ml',
      venda: { pedidoId: pedido, situacao: 'paid', itens: [{ sku: 'MLF-FONE-01', quantidade: 1 }] },
    });
  });
});
