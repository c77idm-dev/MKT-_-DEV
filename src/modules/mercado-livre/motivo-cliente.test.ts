import { describe, expect, it } from 'vitest';
import { montarMotivoDoCliente } from './motivo-cliente';

describe('montarMotivoDoCliente (extra, 11/12: quadro "Motivo do cliente" da conferência)', () => {
  const msg = { texto: 'Não liga.', enviadaEm: '2026-11-17T13:05:00.000Z' };
  /** A linha gravada antes de 14/12 não tem papel: conta como do comprador. */
  const doCliente = { ...msg, papel: 'comprador' as const };

  it('o motivo do ML; o anotado na devolução só quando diz outra coisa', () => {
    expect(montarMotivoDoCliente({ motivoReclamacao: 'Comprador se arrependeu', motivoCliente: ' comprador  se arrependeu. ', mensagens: null })).toEqual({
      motivoReclamacao: 'Comprador se arrependeu',
      motivoAnotado: null,
      mensagens: [],
      chatPosVenda: [],
    });
    expect(montarMotivoDoCliente({ motivoReclamacao: 'O produto tem defeito', motivoCliente: 'Tela trincada', mensagens: [msg] })).toEqual({
      motivoReclamacao: 'O produto tem defeito',
      motivoAnotado: 'Tela trincada',
      mensagens: [doCliente],
      chatPosVenda: [],
    });
  });

  it('sem reclamação: só o anotado; sem nada: tudo vazio', () => {
    expect(montarMotivoDoCliente({ motivoReclamacao: null, motivoCliente: 'Veio errado', mensagens: null }).motivoAnotado).toBe('Veio errado');
    expect(montarMotivoDoCliente({ motivoReclamacao: '  ', motivoCliente: '\t', mensagens: [] })).toEqual({ motivoReclamacao: null, motivoAnotado: null, mensagens: [], chatPosVenda: [] });
  });

  it('mensagem gravada sem texto não aparece', () => {
    expect(montarMotivoDoCliente({ motivoReclamacao: null, motivoCliente: null, mensagens: [msg, { texto: '  ', enviadaEm: null }] }).mensagens).toEqual([doCliente]);
  });

  it('(extra, 14/12) a mediação do ML fica com o papel; o chat do pós-venda vem à parte, sempre do cliente', () => {
    const mediacao = { texto: 'O comprador diz que a máquina não funciona.', enviadaEm: null, papel: 'mediador' as const };
    const m = montarMotivoDoCliente({ motivoReclamacao: 'Chegou bem', motivoCliente: null, mensagens: [mediacao], chatPosVenda: [msg, { texto: ' ', enviadaEm: null }] });
    expect(m.mensagens).toEqual([mediacao]);
    expect(m.chatPosVenda).toEqual([doCliente]);
  });

  it('(extra, 15/12) caso real: da mediação fica só a 1ª mensagem, até o "Número da reclamação"; o comprador não muda', () => {
    const primeira =
      'Olá! Sou o assistente virtual do Mercado Livre.\n\nRecebi uma reclamação sobre o **Kit Wahl 220V**. O comprador informou que a máquina do kit não funciona.\n\n' +
      '**Número da reclamação:** 5605034619\n\nAnalisamos o caso.\n\nPara resolver o problema, você pode oferecer:\n1. **Orientação**';
    const mensagens = [
      { texto: primeira, enviadaEm: '2026-11-03T12:00:00.000Z', papel: 'mediador' as const },
      { texto: 'Essa opção exige orientações simples.', enviadaEm: '2026-11-03T13:00:00.000Z', papel: 'mediador' as const },
      doCliente,
      { texto: 'Entendido. Vamos oferecer a devolução.', enviadaEm: '2026-11-04T12:00:00.000Z', papel: 'mediador' as const },
    ];
    expect(montarMotivoDoCliente({ motivoReclamacao: null, motivoCliente: null, mensagens }).mensagens).toEqual([
      {
        texto:
          'Olá! Sou o assistente virtual do Mercado Livre.\n\nRecebi uma reclamação sobre o **Kit Wahl 220V**. O comprador informou que a máquina do kit não funciona.\n\n' +
          '**Número da reclamação:** 5605034619',
        enviadaEm: '2026-11-03T12:00:00.000Z',
        papel: 'mediador',
      },
      doCliente,
    ]);
  });

  it('(extra, 15/12) 1ª mensagem da mediação sem "Número da reclamação": fica inteira', () => {
    const mediacao = { texto: 'Número da reclamação sem os dígitos. O comprador diz que não liga.', enviadaEm: null, papel: 'mediador' as const };
    expect(montarMotivoDoCliente({ motivoReclamacao: null, motivoCliente: null, mensagens: [mediacao, { ...mediacao, texto: 'Outra.' }] }).mensagens).toEqual([mediacao]);
  });
});
