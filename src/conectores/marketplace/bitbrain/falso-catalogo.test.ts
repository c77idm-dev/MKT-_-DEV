import { describe, expect, it } from 'vitest';
import { TOKEN_BITBRAIN_FALSO, URL_BITBRAIN_FALSO } from '@/lib/env';
import { ConectorML } from '../mercadolivre/conector';
import { criarClienteViaBitbrain } from './cliente';
import { caminhoPermitido, EMPRESA_FALSA_SEM_CATALOGO, EMPRESAS_FALSAS, fetchBitbrainFalso } from './falso';

/** Rota do Bitbrain para o catálogo (extra): caminhos 13 e 14, include_attributes=all no 8 e caminho de até 2.000 caracteres. */
const [loja1] = EMPRESAS_FALSAS;
const S = loja1.seller_id;
const ok = (c: string, seller = S) => caminhoPermitido(new URL(c, 'https://api.mercadolibre.com'), seller);
const cliente = (empresa: string) => criarClienteViaBitbrain({ url: URL_BITBRAIN_FALSO, token: TOKEN_BITBRAIN_FALSO, empresa, fetchFn: fetchBitbrainFalso });
const ids = (n: number) => Array.from({ length: n }, (_, i) => `MLB${i + 1}`).join(',');

describe('caminho 13: /users/{seller}/items/search', () => {
  it('aceita scan com limit, status e scroll_id', () => {
    expect(ok(`/users/${S}/items/search?search_type=scan&limit=100&status=active`)).toBe(true);
    expect(ok(`/users/${S}/items/search?search_type=scan&status=paused&scroll_id=${encodeURIComponent('YXBp+/=:Zg==:a.b_c-d')}`)).toBe(true);
  });
  it('recusa: sem search_type, outro tipo, limit fora de 1-100, status estranho, parâmetro a mais, repetido, seller de outro', () => {
    for (const q of ['status=active', 'search_type=scroll', 'search_type=scan&limit=0', 'search_type=scan&limit=101', 'search_type=scan&limit=1e2', 'search_type=scan&status=closed', 'search_type=scan&offset=1', 'search_type=scan&q=x', 'search_type=scan&search_type=scan', 'search_type=scan&scroll_id=a%20b', 'search_type=scan&scroll_id=']) {
      expect(ok(`/users/${S}/items/search?${q}`), q).toBe(false);
    }
    expect(ok(`/users/${S}/items/search?search_type=scan&scroll_id=${'a'.repeat(1501)}`)).toBe(false);
    expect(ok('/users/999/items/search?search_type=scan')).toBe(false);
  });
});

describe('caminho 14: /items/bulk', () => {
  it('aceita de 1 a 20 ids, attributes dos body.* e include_attributes=all', () => {
    expect(ok(`/items/bulk?ids=${ids(20)}&include_attributes=all&attributes=body.id,body.title,body.status`)).toBe(true);
    expect(ok('/items/bulk?ids=MLB1')).toBe(true);
  });
  it('recusa: 21 ids, id repetido, vazio, formato errado, attributes fora da lista, include_attributes diferente, sem ids', () => {
    for (const q of [`ids=${ids(21)}`, 'ids=MLB1,MLB1', 'ids=MLB1,,MLB2', 'ids=ABC1', 'ids=', 'include_attributes=all', 'ids=MLB1&attributes=body.seller_id', 'ids=MLB1&attributes=body.id,', 'ids=MLB1&include_attributes=none', 'ids=MLB1&x=1', 'ids=MLB1&ids=MLB2']) {
      expect(ok(`/items/bulk?${q}`), q).toBe(false);
    }
  });
});

describe('caminho 8: /items/MLB… com include_attributes=all', () => {
  it('aceita só esse parâmetro e só esse valor', () => {
    expect(ok('/items/MLB123?include_attributes=all')).toBe(true);
    expect(ok('/items/MLB123')).toBe(true);
    expect(ok('/items/MLB123?include_attributes=none')).toBe(false);
    expect(ok('/items/MLB123?attributes=body.id')).toBe(false);
    expect(ok('/items/MLB123?include_attributes=all&include_attributes=all')).toBe(false);
  });
});

describe('Bitbrain falso: catálogo', () => {
  it('o ConectorML lê o catálogo da loja 1 pela rota', async () => {
    const c = new ConectorML({ sellerId: S, cliente: cliente(loja1.empresa) });
    const busca = await c.buscarAnunciosDaConta('active');
    expect(busca.total).toBe(4);
    const lote = await c.lerAnunciosEmLote(busca.ids);
    expect(lote.anuncios).toHaveLength(3);
    expect(lote.falhas).toBe(1);
  });
  it('a empresa sem catálogo dá 403 no 13 e no 14, mas lê o resto', async () => {
    const c = cliente(EMPRESA_FALSA_SEM_CATALOGO);
    await expect(c.get('/users/423456789/items/search?search_type=scan')).rejects.toMatchObject({ motivo: 'caminho' });
    await expect(c.get('/items/bulk?ids=MLB1')).rejects.toMatchObject({ motivo: 'caminho' });
    await expect(c.get('/orders/1')).rejects.not.toMatchObject({ motivo: 'caminho' });
  });
  it('caminho de 2.000 caracteres passa; 2.001 não', () => {
    expect(ok(`/orders/${'1'.repeat(2000 - '/orders/'.length)}`)).toBe(true);
    expect(ok(`/orders/${'1'.repeat(2001 - '/orders/'.length)}`)).toBe(false);
  });
});
