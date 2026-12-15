/**
 * Mapeamento puro sobre o JSON do ML. Os exemplos vêm de tests/fixtures/ml/doc (montados a partir da documentação).
 * Na "Ligação das contas reais", acrescente aqui um describe com as respostas reais de tests/fixtures/ml/real.
 */
import { describe, expect, it } from 'vitest';
import anuncio from '../../../../tests/fixtures/ml/doc/anuncio.json';
import devolucao from '../../../../tests/fixtures/ml/doc/devolucao.json';
import envio from '../../../../tests/fixtures/ml/doc/envio.json';
import pedido from '../../../../tests/fixtures/ml/doc/pedido.json';
import motivoReclamacao from '../../../../tests/fixtures/ml/doc/motivo-reclamacao.json';
import reclamacao from '../../../../tests/fixtures/ml/doc/reclamacao.json';
import { semDadosPessoais } from '../bitbrain/falso';
import { esquemaAnuncio, esquemaDevolucao, esquemaReclamacao } from './esquemas';
import {
  ErroFormatoML,
  EXTRAS_VAZIOS,
  extrasDaReclamacao,
  gtinDoAnuncio,
  idEnvioDaVenda,
  mapearReclamacao, pedidoDaReclamacao, prazoDaReclamacao, produtoDoAnuncio, quantidadeML, temDevolucao, textoMotivoReclamacao } from './mapeamento';

const COMPLETA = { reclamacao, devolucao, pedidos: [pedido], anuncios: [anuncio], envio };

describe('mapearReclamacao (spec §7.2 e §7.3)', () => {
  it('monta a DevolucaoExterna a partir da reclamação, devolução, pedido, anúncio e envio', () => {
    expect(mapearReclamacao(COMPLETA)).toEqual({
      reclamacaoId: '5292183123',
      statusReclamacao: 'opened',
      motivoId: 'PDD9949',
      pedidoId: '2000008003035430',
      subtipo: 'return_total',
      statusDevolucao: 'shipped',
      atualizadaEm: new Date('2026-11-09T14:20:00.000-03:00'),
      devolucao: {
        canal: 'MERCADO_LIVRE',
        devolucaoExternaId: '14958493',
        reclamacaoId: '5292183123',
        tipo: 'DEVOLUCAO',
        semEnvioFisico: false,
        pedidos: ['2000008003035430'],
        statusCanal: 'shipped/shipped',
        destinoEnvio: 'VENDEDOR',
        reenvioDaTriagem: false,
        rastreio: 'QB123456789BR',
        transportadora: 'Correios',
        entregueEm: null,
        prazoConferencia: new Date('2026-11-20T23:59:59.000-03:00'),
        atualizadaEm: new Date('2026-11-09T14:20:00.000-03:00'),
        itens: [{ pedido: '2000008003035430', sku: 'fone-01', ean: '7891234567888', quantidade: 1 }],
      },
      extras: { ...EXTRAS_VAZIOS, acaoPendente: 'return_review_ok', urgente: false, dinheiro: 'RETIDO' },
      produtos: [
        {
          sku: 'fone-01',
          mlItemId: 'MLB3456789012',
          descricao: 'Fone de Ouvido Bluetooth — Preto',
          ean: '7891234567888',
          fotoUrl: 'https://http2.mlstatic.com/D_622222-MLB70000000002_072026-O.jpg',
        },
      ],
      vendas: [
        {
          pedidoId: '2000008003035430',
          vendidaEm: new Date('2026-10-28T09:00:00.000-03:00'),
          situacao: 'paid',
          situacaoEnvio: null,
          itens: [
            { anuncioId: 'MLB3456789012', titulo: 'Fone de Ouvido Bluetooth', sku: 'fone-01', variacaoId: '178234567890', quantidade: 1, valorUnitario: 129.9 },
          ],
        },
      ],
    });
  });

  it('produtos (extra): um por item com anúncio lido; sem anúncio ou sem devolução, nenhum', () => {
    expect(mapearReclamacao({ ...COMPLETA, anuncios: [] }).produtos).toEqual([]);
    const semDevolucao = mapearReclamacao({ reclamacao: { ...reclamacao, related_entities: [] }, devolucao: null, pedidos: [], anuncios: [], envio: null });
    expect(semDevolucao.produtos).toEqual([]);
  });

  it('produtos (extra): sem variation_id na devolução, vale o do item do pedido (order_items[].item.variation_id)', () => {
    const semVariacao = { ...devolucao, orders: devolucao.orders.map((o) => ({ ...o, variation_id: null })) };
    expect(mapearReclamacao({ ...COMPLETA, devolucao: semVariacao }).produtos).toEqual([
      expect.objectContaining({ descricao: 'Fone de Ouvido Bluetooth — Preto', fotoUrl: 'https://http2.mlstatic.com/D_622222-MLB70000000002_072026-O.jpg' }),
    ]);
  });

  it('reclamação sem devolução (só mediação): devolucao null', () => {
    const r = mapearReclamacao({ reclamacao: { ...reclamacao, related_entities: [] }, devolucao: null, pedidos: [], anuncios: [], envio: null });
    expect(r).toMatchObject({ reclamacaoId: '5292183123', devolucao: null, subtipo: null, statusDevolucao: null });
  });

  it('lê o reason_id da reclamação (motivoId), também sem devolução; sem reason_id fica null', () => {
    expect(mapearReclamacao(COMPLETA).motivoId).toBe('PDD9949');
    const semDevolucao = mapearReclamacao({ reclamacao: { ...reclamacao, related_entities: [] }, devolucao: null, pedidos: [], anuncios: [], envio: null });
    expect(semDevolucao.motivoId).toBe('PDD9949');
    expect(mapearReclamacao({ ...COMPLETA, reclamacao: { ...reclamacao, reason_id: null } }).motivoId).toBeNull();
  });

  it('reason_id de tipo inesperado não quebra a reclamação: motivoId null', () => {
    const r = mapearReclamacao({ ...COMPLETA, reclamacao: { ...reclamacao, reason_id: {} } });
    expect(r.motivoId).toBeNull();
    expect(r.devolucao?.devolucaoExternaId).toBe('14958493');
  });

  it('low_cost: sem envio físico (D10)', () => {
    const r = mapearReclamacao({ ...COMPLETA, devolucao: { ...devolucao, subtype: 'low_cost', status: 'closed', shipments: [] }, envio: null });
    expect(r.devolucao).toMatchObject({ semEnvioFisico: true, destinoEnvio: null, rastreio: null, statusCanal: 'closed' });
    expect(r.subtipo).toBe('low_cost');
  });

  it('entregue ao vendedor: preenche entregueEm com a data do envio', () => {
    const r = mapearReclamacao({
      ...COMPLETA,
      devolucao: { ...devolucao, status: 'delivered' },
      envio: { ...envio, status: 'delivered', status_history: { date_delivered: '2026-11-10T11:00:00.000-03:00' } },
    });
    expect(r.devolucao).toMatchObject({ statusCanal: 'delivered/delivered', entregueEm: new Date('2026-11-10T11:00:00.000-03:00') });
  });

  it('destino warehouse vira CD do marketplace; o reenvio da triagem ganha do envio de devolução', () => {
    const cd = { ...devolucao.shipments[0], destination: { name: 'warehouse' } };
    expect(mapearReclamacao({ ...COMPLETA, devolucao: { ...devolucao, shipments: [cd] }, envio: null }).devolucao).toMatchObject({
      destinoEnvio: 'CD_MARKETPLACE',
      reenvioDaTriagem: false,
    });
    const triagem = { shipment_id: 41896532999, status: 'shipped', tracking_number: 'QB999999999BR', type: 'return_from_triage', destination: { name: 'seller_address' } };
    expect(mapearReclamacao({ ...COMPLETA, devolucao: { ...devolucao, shipments: [cd, triagem] }, envio: null }).devolucao).toMatchObject({
      destinoEnvio: 'VENDEDOR',
      reenvioDaTriagem: true,
      rastreio: 'QB999999999BR',
    });
  });

  it('dois pedidos, quantidade em texto e SKU de reserva (seller_custom_field, depois o id do anúncio)', () => {
    const doisPedidos = {
      ...devolucao,
      orders: [
        { order_id: 2000008003035430, item_id: 'MLB3456789012', variation_id: null, total_quantity: '2.0', return_quantity: '2.0' },
        { order_id: '20000080030354301234', item_id: 'MLB0000000001', variation_id: null, total_quantity: '1.0', return_quantity: null },
      ],
    };
    const semSku = { ...pedido, order_items: [{ ...pedido.order_items[0], item: { ...pedido.order_items[0].item, seller_sku: null, seller_custom_field: 'CUSTOM-1' } }] };
    const r = mapearReclamacao({ ...COMPLETA, devolucao: doisPedidos, pedidos: [semSku], anuncios: [], envio: null });
    expect(r.devolucao?.pedidos).toEqual(['2000008003035430', '20000080030354301234']);
    expect(r.devolucao?.itens).toEqual([
      { pedido: '2000008003035430', sku: 'CUSTOM-1', ean: null, quantidade: 2 },
      { pedido: '20000080030354301234', sku: 'MLB0000000001', ean: null, quantidade: 1 },
    ]);
  });

  it('troca (type change) vira TROCA', () => {
    expect(mapearReclamacao({ ...COMPLETA, reclamacao: { ...reclamacao, type: 'change' } }).devolucao?.tipo).toBe('TROCA');
  });

  it('resposta fora do formato é ErroFormatoML, dizendo o quê e o campo', () => {
    const semStatus: Record<string, unknown> = { ...devolucao };
    delete semStatus.status;
    expect(() => mapearReclamacao({ ...COMPLETA, devolucao: semStatus })).toThrow(ErroFormatoML);
    expect(() => mapearReclamacao({ ...COMPLETA, devolucao: semStatus })).toThrow(/devolução.*status/);
  });
});

describe('funções do mapeamento', () => {
  it('temDevolucao aceita "return" e "returns" (spec §7.6, ponto 5)', () => {
    expect(temDevolucao(['return'])).toBe(true);
    expect(temDevolucao(['changes', 'returns'])).toBe(true);
    expect(temDevolucao([])).toBe(false);
  });

  it('prazoDaReclamacao: o menor due_date das ações de revisão do vendedor', () => {
    const r = esquemaReclamacao.parse({
      ...reclamacao,
      players: [
        { role: 'complainant', type: 'buyer', user_id: 1, available_actions: [{ action: 'return_review_ok', due_date: '2026-11-01T00:00:00.000-03:00' }] },
        {
          role: 'respondent',
          type: 'seller',
          user_id: 2,
          available_actions: [
            { action: 'return_review_fail', due_date: '2026-11-21T00:00:00.000-03:00' },
            { action: 'return_review_ok', due_date: '2026-11-20T00:00:00.000-03:00' },
            { action: 'send_message_to_complainant', due_date: '2026-11-02T00:00:00.000-03:00' },
          ],
        },
      ],
    });
    expect(prazoDaReclamacao(r)).toEqual(new Date('2026-11-20T00:00:00.000-03:00'));
  });

  it('gtinDoAnuncio prefere o da variação e recusa tamanho inválido', () => {
    const a = esquemaAnuncio.parse(anuncio);
    expect(gtinDoAnuncio(a, '178234567890')).toBe('7891234567888');
    expect(gtinDoAnuncio(a, null)).toBe('7891234567895');
    expect(gtinDoAnuncio(esquemaAnuncio.parse({ id: 'X', attributes: [{ id: 'GTIN', value_name: '123' }] }), null)).toBeNull();
  });

  it('gtinDoAnuncio (extra): GTIN inválido da variação cai no do anúncio; aceita EAN; dígito verificador errado e lista de códigos', () => {
    const variacaoRuim = esquemaAnuncio.parse({ ...anuncio, variations: [{ id: 178234567890, attributes: [{ id: 'GTIN', value_name: '123' }] }] });
    expect(gtinDoAnuncio(variacaoRuim, '178234567890')).toBe('7891234567895');
    const soEan = esquemaAnuncio.parse({ id: 'X', attributes: [{ id: 'EAN', value_name: '789-1234-567895' }] });
    expect(gtinDoAnuncio(soEan, null)).toBe('7891234567895');
    const digitoErrado = esquemaAnuncio.parse({ id: 'X', attributes: [{ id: 'GTIN', value_name: '7891234567890' }] });
    expect(gtinDoAnuncio(digitoErrado, null)).toBeNull();
    const varios = esquemaAnuncio.parse({ id: 'X', attributes: [{ id: 'GTIN', value_name: '7891234567890, 7891234567888' }] });
    expect(gtinDoAnuncio(varios, null)).toBe('7891234567888');
  });

  it('quantidadeML entende "1.0", "2,0" e recusa zero', () => {
    expect(quantidadeML('1.0')).toBe(1);
    expect(quantidadeML('2,0')).toBe(2);
    expect(quantidadeML('0')).toBeNull();
    expect(quantidadeML(null)).toBeNull();
  });
});

describe('produtoDoAnuncio (produtos do ML, extra)', () => {
  const FOTO_1 = 'https://http2.mlstatic.com/D_611111-MLB70000000001_072026-O.jpg';
  const FOTO_VARIACAO = 'https://http2.mlstatic.com/D_622222-MLB70000000002_072026-O.jpg';
  const MINIATURA = 'https://http2.mlstatic.com/D_611111-MLB70000000001_072026-I.jpg';
  const ler = (json: unknown, variacao: string | null = null) => produtoDoAnuncio(esquemaAnuncio.parse(json), variacao);

  it('sem variação: título, GTIN do anúncio e a 1ª foto', () => {
    expect(ler(anuncio)).toEqual({ mlItemId: 'MLB3456789012', descricao: 'Fone de Ouvido Bluetooth', ean: '7891234567895', fotoUrl: FOTO_1 });
  });

  it('com variação: GTIN e foto da variação (picture_ids[0] resolvido em pictures)', () => {
    expect(ler(anuncio, '178234567890')).toMatchObject({ ean: '7891234567888', fotoUrl: FOTO_VARIACAO });
  });

  it('com variação: a descrição leva o nome da variação ("<título> — <valores>", attribute_combinations)', () => {
    const camiseta = {
      id: 'MLB1',
      title: 'Camiseta Básica',
      variations: [
        {
          id: 11,
          attribute_combinations: [
            { id: 'COLOR', name: 'Cor', value_name: 'Azul' },
            { id: 'SIZE', name: 'Tamanho', value_name: ' M ' },
            { id: 'X', name: 'Vazio', value_name: null },
          ],
        },
        { id: 12, attribute_combinations: [{ id: 'COLOR', name: 'Cor', value_name: 'Verde' }] },
      ],
    };
    expect(ler(camiseta, '11').descricao).toBe('Camiseta Básica — Azul / M');
    expect(ler(camiseta, '12').descricao).toBe('Camiseta Básica — Verde');
    // Variação que não está no anúncio, ou sem variação: só o título.
    expect(ler(camiseta, '99').descricao).toBe('Camiseta Básica');
    expect(ler(camiseta, null).descricao).toBe('Camiseta Básica');
    // Variação sem attribute_combinations: só o título; sem título não sai descrição só com a variação.
    expect(ler({ ...camiseta, variations: [{ id: 11 }] }, '11').descricao).toBe('Camiseta Básica');
    expect(ler({ ...camiseta, title: null }, '11').descricao).toBeNull();
  });

  it('variação sem `attributes` (o /items sem include_attributes=all): GTIN do anúncio e a foto da variação', () => {
    const json = { ...anuncio, variations: [{ id: 178234567890, picture_ids: ['622222-MLB70000000002_072026'] }] };
    expect(ler(json, '178234567890')).toMatchObject({ ean: '7891234567895', fotoUrl: FOTO_VARIACAO });
  });

  it('a foto da variação que não está em pictures cai na 1ª foto do anúncio', () => {
    const json = { ...anuncio, variations: [{ ...anuncio.variations[0], picture_ids: ['nao-existe'] }] };
    expect(ler(json, '178234567890').fotoUrl).toBe(FOTO_1);
  });

  it('só https: foto sem secure_url cai na secure_thumbnail; nada https → sem foto', () => {
    const soHttp = { ...anuncio, pictures: [{ id: 'P1', url: 'http://http2.mlstatic.com/D_P1-O.jpg' }] };
    expect(ler(soHttp).fotoUrl).toBe(MINIATURA);
    expect(ler({ ...soHttp, secure_thumbnail: 'http://http2.mlstatic.com/D_P1-I.jpg' }).fotoUrl).toBeNull();
    expect(ler({ ...anuncio, pictures: [{ id: 'P1', secure_url: 'javascript:alert(1)' }], secure_thumbnail: null }).fotoUrl).toBeNull();
    expect(ler({ ...anuncio, pictures: [{ id: 'P1', secure_url: 'https://' }], secure_thumbnail: 'data:image/png;base64,AAAA' }).fotoUrl).toBeNull();
  });

  it('título: espaços juntados e no máximo 200 caracteres (o limite da descrição do cadastro)', () => {
    expect(ler({ id: 'MLB1', title: '  Fone   de\nOuvido  ' }).descricao).toBe('Fone de Ouvido');
    expect(ler({ id: 'MLB1', title: 'x'.repeat(250) }).descricao).toHaveLength(200);
  });

  it('sem nada: só o id do anúncio', () => {
    expect(ler({ id: 'MLB1' })).toEqual({ mlItemId: 'MLB1', descricao: null, ean: null, fotoUrl: null });
    expect(ler({ id: 'MLB1', title: '   ', pictures: [], attributes: [], variations: [] })).toEqual({ mlItemId: 'MLB1', descricao: null, ean: null, fotoUrl: null });
  });

  it('campos fora do formato não derrubam o anúncio (a devolução continua sendo lida)', () => {
    expect(ler({ id: 'MLB1', title: 123, pictures: 'x', secure_thumbnail: 5, variations: [{ id: 1, picture_ids: 'y', attributes: [] }] })).toEqual({
      mlItemId: 'MLB1',
      descricao: null,
      ean: null,
      fotoUrl: null,
    });
  });
});

describe('textoMotivoReclamacao (suposição A15: GET /post-purchase/v1/claims/reasons/{id})', () => {
  it('usa detail; senão description; senão name que não é código; o resto vira null', () => {
    expect(textoMotivoReclamacao(motivoReclamacao)).toBe('Comprador se arrependeu');
    expect(textoMotivoReclamacao({ id: 'X', description: ' Produto com defeito ' })).toBe('Produto com defeito');
    expect(textoMotivoReclamacao({ id: 'X', name: 'Produto com defeito' })).toBe('Produto com defeito');
    expect(textoMotivoReclamacao({ id: 'X', name: 'repentant_buyer' })).toBeNull();
    expect(textoMotivoReclamacao({ id: 'X', detail: '   ' })).toBeNull();
    for (const ruim of [null, [], 'x', 42, { detail: 7 }]) expect(textoMotivoReclamacao(ruim)).toBeNull();
  });

  it('(extra, 14/12) junta detalhe, descrição e nome quando dizem coisas diferentes, sem repetir', () => {
    expect(textoMotivoReclamacao({ id: 'PDD9949', detail: 'Chegou bem', description: 'Mas o produto não funciona' })).toBe(
      'Chegou bem — Mas o produto não funciona',
    );
    expect(textoMotivoReclamacao({ id: 'X', detail: 'Chegou bem', name: 'Chegou bem, mas não funciona' })).toBe('Chegou bem, mas não funciona');
    expect(textoMotivoReclamacao({ id: 'X', detail: 'Produto com defeito', description: 'produto  com DEFEITO' })).toBe('Produto com defeito');
    expect(textoMotivoReclamacao({ id: 'X', detail: 'Chegou bem', description: 'Não funciona', name: 'product_not_working' })).toBe(
      'Chegou bem — Não funciona',
    );
    expect(textoMotivoReclamacao({ id: 'X', detail: 'a'.repeat(400), description: 'b'.repeat(400) })).toHaveLength(500);
  });

  it('corta o texto em 500 caracteres (o mesmo limite do motivo manual e da planilha)', () => {
    expect(textoMotivoReclamacao({ detail: `  ${'a'.repeat(600)}  ` })).toBe('a'.repeat(500));
  });
});

describe('extrasDaReclamacao (integração Bitbrain §4.5)', () => {
  const r = esquemaReclamacao.parse(reclamacao);
  const d = esquemaDevolucao.parse(devolucao);
  const f = (m: Partial<Parameters<typeof extrasDaReclamacao>[0]> = {}) =>
    extrasDaReclamacao({ reclamacao: r, devolucao: d, reputacao: null, revisoes: null, envioVenda: null, ...m });

  it('só a reclamação e a devolução: a revisão com prazo, não urgente, e o dinheiro do status_money', () => {
    expect(f()).toEqual({ ...EXTRAS_VAZIOS, acaoPendente: 'return_review_ok', urgente: false, dinheiro: 'RETIDO' });
  });

  it('ação obrigatória (mandatory) da loja → urgente, com a ação de prazo mais curto (A19, D7)', () => {
    const urgente = esquemaReclamacao.parse({
      ...reclamacao,
      players: [
        {
          role: 'respondent',
          type: 'seller',
          user_id: 1,
          available_actions: [
            { action: 'send_message_to_complainant', due_date: '2026-11-22T10:00:00.000-03:00', mandatory: true },
            { action: 'return_review_fail', due_date: '2026-11-19T10:00:00.000-03:00', mandatory: true },
          ],
        },
      ],
    });
    expect(f({ reclamacao: urgente })).toMatchObject({ acaoPendente: 'return_review_fail', urgente: true });
  });

  it('sem a loja entre os players: ação e urgente nulos (o ML não informou)', () => {
    const semLoja = esquemaReclamacao.parse({ ...reclamacao, players: [{ role: 'complainant', type: 'buyer', user_id: 2, available_actions: [] }] });
    expect(f({ reclamacao: semLoja })).toMatchObject({ acaoPendente: null, urgente: null });
  });

  it('reputação: affected/not_affected/not_applies; valor estranho ou resposta ruim → nulo (A17)', () => {
    expect(f({ reputacao: { affects_reputation: 'affected' } }).afetaReputacao).toBe('AFETA');
    expect(f({ reputacao: { affects_reputation: 'not_affected' } }).afetaReputacao).toBe('NAO_AFETA');
    expect(f({ reputacao: { affects_reputation: 'not_applies' } }).afetaReputacao).toBe('NAO_SE_APLICA');
    expect(f({ reputacao: { affects_reputation: 'talvez' } }).afetaReputacao).toBeNull();
    expect(f({ reputacao: 'x' }).afetaReputacao).toBeNull();
  });

  it('Full pelo logistic_type ou pelo logistic.type (A18); outro tipo → false; sem envio → nulo', () => {
    expect(f({ envioVenda: { id: 1, logistic_type: 'fulfillment' } }).ehFull).toBe(true);
    expect(f({ envioVenda: { id: 1, logistic: { mode: 'me2', type: 'fulfillment' } } }).ehFull).toBe(true);
    expect(f({ envioVenda: { id: 1, logistic_type: 'drop_off' } }).ehFull).toBe(false);
    expect(f({ envioVenda: { id: 1 } }).ehFull).toBeNull();
    expect(f({ envioVenda: null }).ehFull).toBeNull();
  });

  it('triagem: a última revisão com product_condition, em { reviews } ou em lista (A16)', () => {
    const revisoes = {
      reviews: [
        { resource_reviews: [{ product_condition: 'saleable', stage: 'pending' }] },
        { resource_reviews: [{ product_condition: null, stage: 'x' }, { product_condition: 'unsaleable', stage: 'closed' }] },
      ],
    };
    expect(f({ revisoes })).toMatchObject({ triagemCondicao: 'NAO_VENDAVEL', triagemEtapa: 'closed' });
    expect(f({ revisoes: revisoes.reviews })).toMatchObject({ triagemCondicao: 'NAO_VENDAVEL', triagemEtapa: 'closed' });
    expect(f({ revisoes: { reviews: [] } })).toMatchObject({ triagemCondicao: null, triagemEtapa: null });
  });

  it('dinheiro: retained/refunded/available; sem devolução → nulo', () => {
    expect(f({ devolucao: esquemaDevolucao.parse({ ...devolucao, status_money: 'refunded' }) }).dinheiro).toBe('DEVOLVIDO');
    expect(f({ devolucao: esquemaDevolucao.parse({ ...devolucao, status_money: 'available' }) }).dinheiro).toBe('LIBERADO');
    expect(f({ devolucao: null }).dinheiro).toBeNull();
  });

  it('idEnvioDaVenda: o shipping.id do 1º pedido que tiver; nenhum → nulo', () => {
    expect(idEnvioDaVenda([pedido])).toBe('41800000001');
    expect(idEnvioDaVenda([{ id: 1, order_items: [] }])).toBeNull();
    expect(idEnvioDaVenda([])).toBeNull();
  });

  it('mapearReclamacao devolve os extras nos dois retornos', () => {
    const semDevolucao = mapearReclamacao({ reclamacao: { ...reclamacao, related_entities: [] }, devolucao: null, pedidos: [], anuncios: [], envio: null });
    expect(semDevolucao.extras).toMatchObject({ acaoPendente: 'return_review_ok', urgente: false, dinheiro: null });
    const comTudo = mapearReclamacao({
      reclamacao,
      devolucao,
      pedidos: [pedido],
      anuncios: [],
      envio: null,
      reputacao: { affects_reputation: 'affected' },
      envioVenda: { id: 41800000001, logistic_type: 'fulfillment' },
    });
    expect(comTudo.extras).toMatchObject({ afetaReputacao: 'AFETA', ehFull: true, dinheiro: 'RETIDO' });
  });
});

describe('vendas (ficha da venda, emenda E27, extra)', () => {
  const linha = pedido.order_items[0];
  /** O pedido com um campo trocado (no pedido ou na 1ª linha de order_items). */
  const pedidoCom = (mudancas: Record<string, unknown>, naLinha: Record<string, unknown> = {}, noItem: Record<string, unknown> = {}) => ({
    ...pedido,
    ...mudancas,
    order_items: [{ ...linha, ...naLinha, item: { ...linha.item, ...noItem } }],
  });
  const vendas = (pedidos: unknown[], envioVenda?: unknown) => mapearReclamacao({ ...COMPLETA, pedidos, envioVenda }).vendas;

  it('situação do envio: a do envio da venda lido (pedido.shipping.id); envio de outro id não vale', () => {
    expect(vendas([pedido], { id: 41800000001, status: 'delivered', logistic_type: 'drop_off' })[0].situacaoEnvio).toBe('delivered');
    expect(vendas([pedido], { id: 99, status: 'delivered' })[0].situacaoEnvio).toBeNull();
  });

  it('envio da venda sem id (fora do formato): vale para o pedido de onde ele foi lido (o 1º com shipping.id)', () => {
    const semEnvio = { ...pedido, id: 2000000000000001, shipping: null };
    const r = vendas([semEnvio, pedido], { status: 'shipped' });
    expect(r.map((v) => [v.pedidoId, v.situacaoEnvio])).toEqual([
      ['2000000000000001', null],
      ['2000008003035430', 'shipped'],
    ]);
  });

  it('um por pedido lido; pedido recusado pelo ML (fora da lista) ou reclamação sem devolução: nenhum', () => {
    expect(vendas([])).toEqual([]);
    const semDevolucao = mapearReclamacao({ reclamacao: { ...reclamacao, related_entities: [] }, devolucao: null, pedidos: [], anuncios: [], envio: null });
    expect(semDevolucao.vendas).toEqual([]);
  });

  it('sem dados pessoais: do pedido do modo api só saem os campos da ficha', () => {
    const comComprador = {
      ...pedidoCom({
        buyer: { id: 987654321, nickname: 'COMPRADOR_TESTE', first_name: 'Maria', email: 'maria@exemplo.com.br' },
        payments: [{ id: 1, payer_id: 987654321, total_paid_amount: 129.9 }],
        shipping: { id: 41800000001, receiver_address: { address_line: 'Rua do Comprador 200', zip_code: '22010000' } },
      }),
    };
    const [venda] = vendas([comComprador]);
    expect(Object.keys(venda).sort()).toEqual(['itens', 'pedidoId', 'situacao', 'situacaoEnvio', 'vendidaEm']);
    expect(Object.keys(venda.itens[0]).sort()).toEqual(['anuncioId', 'quantidade', 'sku', 'titulo', 'valorUnitario', 'variacaoId']);
    const texto = JSON.stringify(venda);
    for (const pessoal of ['987654321', 'COMPRADOR_TESTE', 'Maria', 'maria@', 'Rua do Comprador', '22010000']) expect(texto).not.toContain(pessoal);
  });

  it('modo bitbrain: o pedido como a rota manda (sem dados pessoais) dá a mesma venda', () => {
    expect(vendas([semDadosPessoais(`/orders/${pedido.id}`, pedido)])).toEqual(vendas([pedido]));
  });

  it('quantidade e valor em texto; título com espaços juntados e no máximo 200 caracteres; SKU de reserva', () => {
    const [venda] = vendas([pedidoCom({}, { quantity: '2', unit_price: '59.90' }, { title: `  Fone\n de   Ouvido ${'x'.repeat(300)}`, seller_sku: null, seller_custom_field: ' CUSTOM-1 ' })]);
    expect(venda.itens[0]).toMatchObject({ quantidade: 2, valorUnitario: 59.9, sku: 'CUSTOM-1' });
    expect(venda.itens[0].titulo?.startsWith('Fone de Ouvido x')).toBe(true);
    expect(venda.itens[0].titulo).toHaveLength(200);
  });

  it('texto decimal com espaços e com sinal: "  59.90 " vale; "-3" é negativo e vira nulo', () => {
    const [venda] = vendas([pedidoCom({}, { quantity: ' 3 ', unit_price: '  59.90 ' })]);
    expect(venda.itens[0]).toMatchObject({ quantidade: 3, valorUnitario: 59.9 });
    const [negativa] = vendas([pedidoCom({}, { quantity: '-3', unit_price: '-1.5' })]);
    expect(negativa.itens[0]).toMatchObject({ quantidade: null, valorUnitario: null });
  });

  it('quantidade zero ou negativa e valor negativo viram nulos', () => {
    const [venda] = vendas([pedidoCom({}, { quantity: 0, unit_price: -1 })]);
    expect(venda.itens[0]).toMatchObject({ quantidade: null, valorUnitario: null });
  });

  // Um campo novo fora do formato nunca derruba a sincronização nem o SKU, que já funcionava (E27).
  it.each([
    ['status', pedidoCom({ status: { codigo: 'paid' } }), { situacao: null }],
    ['date_created (número)', pedidoCom({ date_created: 1730000000 }), { vendidaEm: null }],
    ['date_created (texto que não é data)', pedidoCom({ date_created: 'ontem' }), { vendidaEm: null }],
    ['quantity', pedidoCom({}, { quantity: { n: 1 } }), { itens: [expect.objectContaining({ quantidade: null, sku: 'fone-01' })] }],
    ['quantity (texto sem número)', pedidoCom({}, { quantity: 'um' }), { itens: [expect.objectContaining({ quantidade: null })] }],
    ['unit_price', pedidoCom({}, { unit_price: [129.9] }), { itens: [expect.objectContaining({ valorUnitario: null, sku: 'fone-01' })] }],
    ['unit_price (texto sem número)', pedidoCom({}, { unit_price: 'R$ 10' }), { itens: [expect.objectContaining({ valorUnitario: null })] }],
    // Só número decimal: Number() leria "0x10" como 16, "0b101" como 5 e "1e3" como 1000.
    ['quantity (hexadecimal)', pedidoCom({}, { quantity: '0x10' }), { itens: [expect.objectContaining({ quantidade: null })] }],
    ['quantity (binário)', pedidoCom({}, { quantity: '0b101' }), { itens: [expect.objectContaining({ quantidade: null })] }],
    ['unit_price (notação científica)', pedidoCom({}, { unit_price: '1e3' }), { itens: [expect.objectContaining({ valorUnitario: null })] }],
    ['unit_price (Infinity)', pedidoCom({}, { unit_price: 'Infinity' }), { itens: [expect.objectContaining({ valorUnitario: null })] }],
    // Finito, mas grande demais: em centavos estouraria (Infinity) e o JSON gravaria null.
    ['unit_price (enorme)', pedidoCom({}, { unit_price: 1e308 }), { itens: [expect.objectContaining({ valorUnitario: null })] }],
    ['quantity (enorme)', pedidoCom({}, { quantity: 1e308 }), { itens: [expect.objectContaining({ quantidade: null })] }],
    ['item.title', pedidoCom({}, {}, { title: { pt: 'Fone' } }), { itens: [expect.objectContaining({ titulo: null, sku: 'fone-01' })] }],
  ])('lixo em %s: a venda sai com o campo vazio e a devolução e o SKU continuam', (_campo, lixo, esperado) => {
    const r = mapearReclamacao({ ...COMPLETA, pedidos: [lixo], envioVenda: { id: 41800000001, status: 'delivered' } });
    expect(r.devolucao?.itens).toEqual([{ pedido: '2000008003035430', sku: 'fone-01', ean: '7891234567888', quantidade: 1 }]);
    expect(r.vendas).toHaveLength(1);
    expect(r.vendas[0]).toMatchObject({ pedidoId: '2000008003035430', ...esperado });
  });

  it('lixo no envio da venda (status e id): a venda sai sem a situação do envio e o Full continua sendo lido', () => {
    const r = mapearReclamacao({ ...COMPLETA, envioVenda: { id: { x: 1 }, status: 42, logistic_type: 'fulfillment' } });
    expect(r.vendas[0].situacaoEnvio).toBeNull();
    expect(r.extras.ehFull).toBe(true);
  });
});

describe('pedidoDaReclamacao (extra, 14/12: o item da Retirada do Full acha a reclamação pelo pedido)', () => {
  const base = esquemaReclamacao.parse(reclamacao);
  it('o resource_id quando o recurso é o pedido', () => {
    expect(pedidoDaReclamacao({ ...base, resource: 'order', resource_id: '2000008003035430' })).toBe('2000008003035430');
  });
  it('null quando o recurso é outro, falta ou o id não é número', () => {
    expect(pedidoDaReclamacao({ ...base, resource: 'shipment', resource_id: '4300000001' })).toBeNull();
    expect(pedidoDaReclamacao({ ...base, resource: null, resource_id: '2000008003035430' })).toBeNull();
    expect(pedidoDaReclamacao({ ...base, resource: 'order', resource_id: null })).toBeNull();
    expect(pedidoDaReclamacao({ ...base, resource: 'order', resource_id: 'abc' })).toBeNull();
  });
  it('o esquema tolera a reclamação sem o campo resource (nunca derruba a sincronização)', () => {
    const { resource: _r, ...semResource } = reclamacao as Record<string, unknown>;
    void _r;
    expect(esquemaReclamacao.parse(semResource).resource).toBeNull();
    expect(esquemaReclamacao.parse({ ...reclamacao, resource: 42 }).resource).toBeNull();
  });
});
