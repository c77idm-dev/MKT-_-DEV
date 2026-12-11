import { describe, expect, it } from 'vitest';
import { montarMotivoDoCliente } from './motivo-cliente';

describe('montarMotivoDoCliente (extra, 11/12: quadro "Motivo do cliente" da conferência)', () => {
  const msg = { texto: 'Não liga.', enviadaEm: '2026-11-17T13:05:00.000Z' };

  it('o motivo do ML; o anotado na devolução só quando diz outra coisa', () => {
    expect(montarMotivoDoCliente({ motivoReclamacao: 'Comprador se arrependeu', motivoCliente: ' comprador  se arrependeu. ', mensagens: null })).toEqual({
      motivoReclamacao: 'Comprador se arrependeu',
      motivoAnotado: null,
      mensagens: [],
    });
    expect(montarMotivoDoCliente({ motivoReclamacao: 'O produto tem defeito', motivoCliente: 'Tela trincada', mensagens: [msg] })).toEqual({
      motivoReclamacao: 'O produto tem defeito',
      motivoAnotado: 'Tela trincada',
      mensagens: [msg],
    });
  });

  it('sem reclamação: só o anotado; sem nada: tudo vazio', () => {
    expect(montarMotivoDoCliente({ motivoReclamacao: null, motivoCliente: 'Veio errado', mensagens: null }).motivoAnotado).toBe('Veio errado');
    expect(montarMotivoDoCliente({ motivoReclamacao: '  ', motivoCliente: '\t', mensagens: [] })).toEqual({ motivoReclamacao: null, motivoAnotado: null, mensagens: [] });
  });

  it('mensagem gravada sem texto não aparece', () => {
    expect(montarMotivoDoCliente({ motivoReclamacao: null, motivoCliente: null, mensagens: [msg, { texto: '  ', enviadaEm: null }] }).mensagens).toEqual([msg]);
  });
});
