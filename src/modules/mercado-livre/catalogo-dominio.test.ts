import { describe, expect, it } from 'vitest';
import { esquemaAnuncio } from '@/conectores/marketplace/mercadolivre/esquemas';
import { criarRitmo, estaParada, NA_FILA_PARADA_APOS_MS, PARADA_APOS_MS, produtosDoAnuncio } from './catalogo-dominio';

/** Catálogo do ML (extra): do anúncio (e das variações) aos produtos, um por SKU. */
function anuncio(m: Record<string, unknown> = {}) {
  return esquemaAnuncio.parse({ id: 'MLB1', title: 'Camiseta', status: 'active', pictures: [], attributes: [], variations: [], ...m });
}
const sku = (v: string) => ({ id: 'SELLER_SKU', value_name: v });
const variacao = (id: number, m: Record<string, unknown> = {}) => ({ id, attributes: [], attribute_combinations: [], picture_ids: [], ...m });

describe('produtosDoAnuncio', () => {
  it('sem variações: SELLER_SKU do anúncio, senão seller_custom_field', () => {
    const a = produtosDoAnuncio(anuncio({ attributes: [sku('fone-01')] }));
    expect(a.itens).toMatchObject([{ sku: 'FONE-01', variacaoId: null, statusMl: 'active' }]);
    expect(a.itens[0].produto.mlItemId).toBe('MLB1');
    const b = produtosDoAnuncio(anuncio({ seller_custom_field: ' cx-9 ', status: 'paused' }));
    expect(b.itens).toMatchObject([{ sku: 'CX-9', statusMl: 'paused' }]);
  });

  it('com variações: um item por variação (SELLER_SKU da variação, senão seller_custom_field dela); o SKU do anúncio é ignorado', () => {
    const r = produtosDoAnuncio(
      anuncio({
        attributes: [sku('DO-ANUNCIO')],
        variations: [variacao(11, { attributes: [sku('az-m')] }), variacao(12, { seller_custom_field: 'az-g' })],
      }),
    );
    expect(r.itens.map((i) => [i.sku, i.variacaoId])).toEqual([
      ['AZ-M', '11'],
      ['AZ-G', '12'],
    ]);
    expect(r.semSku).toBe(0);
  });

  it('variação sem SKU e anúncio sem SKU contam em semSku', () => {
    expect(produtosDoAnuncio(anuncio({ variations: [variacao(11, { attributes: [sku('A')] }), variacao(12)] }))).toMatchObject({ semSku: 1 });
    expect(produtosDoAnuncio(anuncio())).toMatchObject({ itens: [], semSku: 1 });
  });

  it('SKU passa por normalizarSku; acima de 60 caracteres conta em invalidos', () => {
    const r = produtosDoAnuncio(anuncio({ variations: [variacao(1, { attributes: [sku('x'.repeat(61))] }), variacao(2, { attributes: [sku('  ab ')] })] }));
    expect(r.itens.map((i) => i.sku)).toEqual(['AB']);
    expect(r.invalidos).toBe(1);
  });

  it('SKU repetido no mesmo anúncio vira um item só', () => {
    const r = produtosDoAnuncio(anuncio({ variations: [variacao(1, { attributes: [sku('A')] }), variacao(2, { attributes: [sku('a')] })] }));
    expect(r.itens).toHaveLength(1);
  });

  it('status fora de active/paused não gera item', () => {
    const r = produtosDoAnuncio(anuncio({ status: 'closed', attributes: [sku('A')] }));
    expect(r).toMatchObject({ itens: [], forasDeStatus: 1, semSku: 0 });
  });
});

describe('criarRitmo', () => {
  it('duas chamadas nunca com menos do intervalo (relógio e espera falsos)', async () => {
    let agora = 0;
    const esperas: number[] = [];
    const ritmo = criarRitmo(1000, async (ms) => {
      esperas.push(ms);
      agora += ms;
    }, () => agora);
    await ritmo(); // 1ª: sem espera
    agora += 300;
    await ritmo(); // faltam 700
    await ritmo(); // acabou de chamar: espera 1000
    agora += 5000;
    await ritmo(); // já passou: sem espera
    expect(esperas).toEqual([700, 1000]);
  });
});

describe('estaParada', () => {
  const T0 = new Date('2026-12-11T10:00:00Z');
  const depois = (ms: number) => new Date(T0.getTime() + ms);

  it('RODANDO sem atualização há 30 min é parada', () => {
    expect(estaParada('RODANDO', T0, depois(PARADA_APOS_MS - 1))).toBe(false);
    expect(estaParada('RODANDO', T0, depois(PARADA_APOS_MS))).toBe(true);
  });

  it('NA_FILA espera a vez: 40 min não é parada; só além do prazo da fila (6 h)', () => {
    expect(NA_FILA_PARADA_APOS_MS).toBe(6 * 60 * 60 * 1000);
    expect(estaParada('NA_FILA', T0, depois(40 * 60_000))).toBe(false);
    expect(estaParada('NA_FILA', T0, depois(NA_FILA_PARADA_APOS_MS - 1))).toBe(false);
    expect(estaParada('NA_FILA', T0, depois(NA_FILA_PARADA_APOS_MS))).toBe(true);
  });

  it('CONCLUIDA e ERRO nunca são paradas', () => {
    expect(estaParada('CONCLUIDA', T0, depois(10 * NA_FILA_PARADA_APOS_MS))).toBe(false);
    expect(estaParada('ERRO', T0, depois(10 * NA_FILA_PARADA_APOS_MS))).toBe(false);
  });
});
