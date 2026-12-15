import { describe, expect, it } from 'vitest';
import { empresaDoFiltro } from './anuncios-empresa';

/** (extra, catálogo do ML por empresa) O filtro "Empresa" valida a empresa pedida na lista que a página já carregou. */
describe('empresaDoFiltro', () => {
  const doFiltro = [
    { id: 'e1', nome: 'Loja 1' },
    { id: 'e2', nome: 'Loja 2' },
  ];

  it('aceita a empresa que está na lista do filtro', () => {
    expect(empresaDoFiltro(doFiltro, 'e2')).toBe('e2');
  });

  it('empresa fora da lista (que o usuário não vê ou sem anúncio), vazia ou ausente volta a "Todas"', () => {
    expect(empresaDoFiltro(doFiltro, 'e9')).toBeNull();
    expect(empresaDoFiltro(doFiltro, '')).toBeNull();
    expect(empresaDoFiltro(doFiltro, undefined)).toBeNull();
    expect(empresaDoFiltro([], 'e1')).toBeNull();
  });

  it('não consulta o banco: recebe a lista pronta e responde na hora (uma busca só por visita)', () => {
    const resposta: unknown = empresaDoFiltro(doFiltro, 'e1');
    expect(resposta).not.toBeInstanceOf(Promise);
  });
});
