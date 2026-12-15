import { describe, expect, it } from 'vitest';
import { criarClienteML } from './cliente';
import { ConectorML } from './conector';
import { fetchFalsoML } from './falso';

/** Catálogo no ML falso (extra): a busca scan anda de 2 em 2 com scroll_id e o lote lê os anúncios. */
const conector = (vendedor: string) => new ConectorML({ sellerId: vendedor, cliente: criarClienteML({ accessToken: 'APP_USR-FALSO-TESTE', fetchFn: fetchFalsoML }) });
const get = async (caminho: string) => (await fetchFalsoML(`https://api.mercadolibre.com${caminho}`, { headers: { authorization: 'Bearer APP_USR-FALSO-TESTE' } })).json();

describe('ML falso: catálogo', () => {
  it('scan anda de 2 em 2 com scroll_id (com = e :) até results vazio', async () => {
    const p1 = (await get('/users/123456789/items/search?search_type=scan&limit=100&status=active')) as { results: string[]; paging: { total: number }; scroll_id: string };
    expect(p1.results).toHaveLength(2);
    expect(p1.paging.total).toBe(4);
    expect(p1.scroll_id).toMatch(/=/);
    expect(p1.scroll_id).toMatch(/:/);
    const p2 = (await get(`/users/123456789/items/search?search_type=scan&status=active&scroll_id=${encodeURIComponent(p1.scroll_id)}`)) as typeof p1;
    expect(p2.results).toHaveLength(2);
    const p3 = (await get(`/users/123456789/items/search?search_type=scan&status=active&scroll_id=${encodeURIComponent(p2.scroll_id)}`)) as typeof p1;
    expect(p3.results).toEqual([]);
    expect(await conector('123456789').buscarAnunciosDaConta('active')).toMatchObject({ total: 4, ids: expect.arrayContaining(['MLB8000000001']) });
  });

  it('status=paused só traz o pausado', async () => {
    const r = await conector('123456789').buscarAnunciosDaConta('paused');
    expect(r).toEqual({ ids: ['MLB8000000004'], total: 1 });
  });

  it('vendedor sem catálogo: total 0', async () => {
    expect(await conector('999999999').buscarAnunciosDaConta('active')).toEqual({ ids: [], total: 0 });
  });

  it('bulk devolve status_code 200 com body e 404 para o anúncio removido', async () => {
    const r = await conector('123456789').lerAnunciosEmLote(['MLB8000000001', 'MLB8000000005', 'MLB8999999999']);
    expect(r.anuncios.map((a) => a.id)).toEqual(['MLB8000000001']);
    expect(r.falhas).toBe(2);
    expect(r.anuncios[0]).toMatchObject({ status: 'active', title: 'Fone Catalogo Bluetooth' });
  });

  it('/items/{id} aceita include_attributes=all', async () => {
    const r = (await get('/items/MLB90100000001?include_attributes=all')) as { id: string };
    expect(r.id).toBe('MLB90100000001');
  });
});
