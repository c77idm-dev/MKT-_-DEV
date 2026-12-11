import { describe, expect, it, vi } from 'vitest';
import { ErroML, type ClienteML } from './cliente';
import { ConectorML, ErroBuscaSemFim } from './conector';
import { ErroFormatoML } from './mapeamento';

/** Catálogo do ML (extra): as leituras da busca scan e do lote, com um ClienteML de mentira que guarda os caminhos. */
function clienteCom(responder: (caminho: string, n: number) => unknown): { cliente: ClienteML; caminhos: string[] } {
  const caminhos: string[] = [];
  const cliente = {
    get: vi.fn(async (caminho: string) => {
      caminhos.push(caminho);
      const r = responder(caminho, caminhos.length);
      if (r instanceof Error) throw r;
      return r;
    }),
    getTexto: vi.fn(),
    post: vi.fn(),
    postArquivo: vi.fn(),
  } as unknown as ClienteML;
  return { cliente, caminhos };
}
const conectorDe = (cliente: ClienteML) => new ConectorML({ sellerId: '123456789', cliente });
const ids = (de: number, n: number) => Array.from({ length: n }, (_, i) => `MLB${de + i}`);

describe('ConectorML.buscarAnunciosDaConta (busca scan)', () => {
  it('1ª página com search_type, limit=100 e status; as seguintes com search_type, status e o último scroll_id codificado, sem limit', async () => {
    const { cliente, caminhos } = clienteCom((_c, n) =>
      n === 1 ? { results: ids(1, 2), paging: { total: 3 }, scroll_id: 'AB=:c+d' } : n === 2 ? { results: ids(3, 1), paging: { total: 3 }, scroll_id: 'EF==:g' } : { results: [], paging: { total: 3 }, scroll_id: 'EF==:g' },
    );
    await conectorDe(cliente).buscarAnunciosDaConta('paused');
    expect(caminhos[0]).toBe('/users/123456789/items/search?search_type=scan&limit=100&status=paused');
    expect(caminhos[1]).toBe(`/users/123456789/items/search?search_type=scan&status=paused&scroll_id=${encodeURIComponent('AB=:c+d')}`);
    expect(caminhos[2]).toBe(`/users/123456789/items/search?search_type=scan&status=paused&scroll_id=${encodeURIComponent('EF==:g')}`);
    expect(caminhos.slice(1).every((c) => !c.includes('limit'))).toBe(true);
  });

  it('total=300, 100 na 1ª página e 50 nas seguintes, traz os 300 ids', async () => {
    const paginas = [ids(0, 100), ids(100, 50), ids(150, 50), ids(200, 50), ids(250, 50), []];
    const { cliente } = clienteCom((_c, n) => ({ results: paginas[n - 1], paging: { total: 300 }, scroll_id: 'S' }));
    const r = await conectorDe(cliente).buscarAnunciosDaConta('active');
    expect(r.ids).toHaveLength(300);
    expect(r.total).toBe(300);
  });

  it('termina no results vazio ou no scroll_id nulo, e não para quando a soma chega ao total', async () => {
    const a = clienteCom((_c, n) => (n === 1 ? { results: ids(0, 2), paging: { total: 2 }, scroll_id: 'S' } : { results: [], paging: { total: 2 }, scroll_id: 'S' }));
    await conectorDe(a.cliente).buscarAnunciosDaConta('active');
    expect(a.caminhos).toHaveLength(2);
    const b = clienteCom((_c, n) => (n === 1 ? { results: ids(0, 2), paging: { total: 9 }, scroll_id: 'S' } : { results: ids(2, 1), paging: { total: 9 }, scroll_id: null }));
    const r = await conectorDe(b.cliente).buscarAnunciosDaConta('active');
    expect(b.caminhos).toHaveLength(2);
    expect(r.ids).toHaveLength(3);
  });

  it('busca sem fim para na trava de ceil(total/50)+2 páginas e lança ErroBuscaSemFim', async () => {
    const { cliente, caminhos } = clienteCom((_c, n) => ({ results: ids(n * 10, 10), paging: { total: 100 }, scroll_id: 'S' }));
    await expect(conectorDe(cliente).buscarAnunciosDaConta('active')).rejects.toBeInstanceOf(ErroBuscaSemFim);
    expect(caminhos).toHaveLength(4);
  });

  it('devolve os ids sem repetir', async () => {
    const { cliente } = clienteCom((_c, n) => (n === 1 ? { results: ['MLB1', 'MLB2'], paging: { total: 3 }, scroll_id: 'S' } : n === 2 ? { results: ['MLB2', 'MLB3'], paging: { total: 3 }, scroll_id: 'S' } : { results: [], paging: { total: 3 }, scroll_id: null }));
    expect((await conectorDe(cliente).buscarAnunciosDaConta('active')).ids).toEqual(['MLB1', 'MLB2', 'MLB3']);
  });

  it('chama aoChamar antes de cada página (o ritmo é de quem chama)', async () => {
    const ordem: string[] = [];
    const { cliente } = clienteCom((_c, n) => {
      ordem.push(`pagina${n}`);
      return n === 1 ? { results: ids(0, 2), paging: { total: 2 }, scroll_id: 'S' } : { results: [], paging: { total: 2 }, scroll_id: 'S' };
    });
    await conectorDe(cliente).buscarAnunciosDaConta('active', { aoChamar: async () => void ordem.push('antes') });
    expect(ordem).toEqual(['antes', 'pagina1', 'antes', 'pagina2']);
  });

  it('fora do formato lança ErroFormatoML', async () => {
    const { cliente } = clienteCom(() => ({ results: 'x' }));
    await expect(conectorDe(cliente).buscarAnunciosDaConta('active')).rejects.toBeInstanceOf(ErroFormatoML);
  });

  it('erro do cliente direto (caminho com scroll_id): message, caminho e o log não têm a query', async () => {
    const { cliente } = clienteCom((_c, n) => (n === 1 ? { results: ids(0, 2), paging: { total: 9 }, scroll_id: 'SEGREDO=:1' } : new ErroML(503, '{}', '/users/123456789/items/search?search_type=scan&scroll_id=SEGREDO%3D%3A1')));
    const erro = await conectorDe(cliente).buscarAnunciosDaConta('active').catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(ErroML);
    const e = erro as ErroML;
    expect(e.status).toBe(503);
    expect(e.caminho).toBe('/users/123456789/items/search');
    expect(e.message).not.toContain('SEGREDO');
    expect(e.message).not.toContain('?');
  });
});

describe('ConectorML.lerAnunciosEmLote (/items/bulk)', () => {
  const corpo = (id: string) => ({ id, title: `Anúncio ${id}`, status: 'active', pictures: [], attributes: [], variations: [] });

  it('tira os ids repetidos antes de chamar; mais de 20 ids distintos lança', async () => {
    const { cliente, caminhos } = clienteCom(() => [{ id: 'MLB1', status_code: 200, body: corpo('MLB1') }]);
    await conectorDe(cliente).lerAnunciosEmLote(['MLB1', 'MLB1']);
    expect(caminhos[0]).toContain('ids=MLB1&');
    await expect(conectorDe(cliente).lerAnunciosEmLote(ids(1, 21))).rejects.toThrow();
  });

  it('ids separados por vírgula e include_attributes=all, SEM attributes (no bulk ele corta o body)', async () => {
    const { cliente, caminhos } = clienteCom(() => []);
    await conectorDe(cliente).lerAnunciosEmLote(['MLB1', 'MLB2']);
    const url = new URL(`https://x${caminhos[0]}`);
    expect(url.pathname).toBe('/items/bulk');
    expect(url.searchParams.get('ids')).toBe('MLB1,MLB2');
    expect(url.searchParams.get('include_attributes')).toBe('all');
    expect(url.searchParams.has('attributes')).toBe(false);
  });

  it('posição sem body (só { id }) ou vazia ({}) conta como falha', async () => {
    const { cliente } = clienteCom(() => [{ id: 'MLB1' }, {}]);
    expect(await conectorDe(cliente).lerAnunciosEmLote(['MLB1', 'MLB2'])).toEqual({ anuncios: [], falhas: 2 });
  });

  it('posição só com o body (sem status_code nem code) vale pelo anúncio do corpo', async () => {
    const { cliente } = clienteCom(() => [{ body: corpo('MLB1') }]);
    const lido = await conectorDe(cliente).lerAnunciosEmLote(['MLB1', 'MLB2']);
    expect(lido.anuncios.map((a) => a.id)).toEqual(['MLB1']);
    expect(lido.falhas).toBe(1);
  });

  it('status_code diferente de 200 conta em falhas; aceita code (formato antigo)', async () => {
    const { cliente } = clienteCom(() => [
      { id: 'MLB1', status_code: 200, body: corpo('MLB1') },
      { id: 'MLB2', status_code: 404, body: { message: 'x' } },
      { id: 'MLB3', code: 200, body: corpo('MLB3') },
      { id: 'MLB4', code: 403, body: {} },
    ]);
    const r = await conectorDe(cliente).lerAnunciosEmLote(['MLB1', 'MLB2', 'MLB3', 'MLB4']);
    expect(r.anuncios.map((a) => a.id)).toEqual(['MLB1', 'MLB3']);
    expect(r.falhas).toBe(2);
  });

  it('resposta com menos elementos que o pedido: o id que não voltou conta em falhas', async () => {
    const { cliente } = clienteCom(() => [
      { id: 'MLB1', status_code: 200, body: corpo('MLB1') },
      { id: 'MLB3', status_code: 404, body: { message: 'x' } },
    ]);
    const r = await conectorDe(cliente).lerAnunciosEmLote(['MLB1', 'MLB2', 'MLB3', 'MLB4']);
    expect(r.anuncios.map((a) => a.id)).toEqual(['MLB1']);
    expect(r.falhas).toBe(3);
    const vazio = clienteCom(() => []);
    expect(await conectorDe(vazio.cliente).lerAnunciosEmLote(['MLB1', 'MLB2'])).toEqual({ anuncios: [], falhas: 2 });
  });

  it('compara pelo id do corpo: anúncio repetido ou que não foi pedido não tira a falha do que faltou', async () => {
    const { cliente } = clienteCom(() => [
      { id: 'MLB1', status_code: 200, body: corpo('MLB1') },
      { id: 'MLB2', status_code: 200, body: corpo('MLB1') },
      { id: 'MLB9', status_code: 200, body: corpo('MLB9') },
    ]);
    const r = await conectorDe(cliente).lerAnunciosEmLote(['MLB1', 'MLB2', 'MLB3']);
    expect(r.anuncios.map((a) => a.id)).toEqual(['MLB1']);
    expect(r.falhas).toBe(2);
  });

  it('erro do cliente direto (caminho com ids): sem a query', async () => {
    const { cliente } = clienteCom(() => new ErroML(500, '{}', '/items/bulk?ids=MLB1,MLB2&include_attributes=all'));
    const e = (await conectorDe(cliente).lerAnunciosEmLote(['MLB1', 'MLB2']).catch((x: unknown) => x)) as ErroML;
    expect(e.caminho).toBe('/items/bulk');
    expect(e.message).not.toContain('MLB1');
  });
});
