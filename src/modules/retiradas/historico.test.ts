import { describe, expect, it } from 'vitest';
import { detalheDoEventoRetirada } from './historico';

const nome = (id: string) => (id === 'i1' ? 'Fone' : null);

describe('detalheDoEventoRetirada (E30)', () => {
  it('a decisão do Operador: o item e o destino, com o motivo no Problema', () => {
    expect(detalheDoEventoRetirada('retirada_full_destino_decidido', { itemId: 'i1', antes: { destino: null, motivo: null }, depois: { destino: 'BOM', motivo: null } }, nome)).toBe('Fone: Estoque Bom');
    expect(detalheDoEventoRetirada('retirada_full_destino_decidido', { itemId: 'i1', antes: { destino: 'BOM', motivo: null }, depois: { destino: 'PROBLEMA', motivo: 'AVARIADO' } }, nome)).toBe(
      'Fone: de Estoque Bom para Estoque Problema (Avariado)',
    );
  });
  it('a troca do Gestor mostra o antes e o depois; item removido fica sem o nome', () => {
    expect(detalheDoEventoRetirada('retirada_destino_trocado', { itemId: 'x', antes: { destino: 'PROBLEMA', motivo: 'USADO' }, depois: { destino: 'BOM', motivo: null } }, nome)).toBe(
      'de Estoque Problema (Usado) para Estoque Bom',
    );
  });
  it('(extra, E30) dividir e juntar dizem as quantidades', () => {
    expect(detalheDoEventoRetirada('retirada_full_item_dividido', { itemId: 'i1', novaLinha: { quantidade: 1, destino: 'PROBLEMA', motivo: 'AVARIADO' } }, nome)).toBe(
      'Fone: dividido: 1 unidade para Estoque Problema (Avariado)',
    );
    expect(detalheDoEventoRetirada('retirada_full_itens_juntados', { itemId: 'i1', depois: { quantidade: 5 } }, nome)).toBe('Fone: linhas juntadas (5 unidades)');
  });
  it('outros eventos não têm detalhe', () => {
    expect(detalheDoEventoRetirada('retirada_full_concluida', null, nome)).toBeNull();
  });
});
