import { describe, expect, it } from 'vitest';
import { esquemaConversa, esquemaErro, esquemaListaPedidos, ROTULO_SITUACAO, ROTULO_TIPO } from './contrato';

const PEDIDO = {
  id: 123,
  tipo: 'melhoria',
  titulo: 'Botão de filtrar',
  status: 'andamento',
  referencia: 'DEV-000874',
  tela: 'fluxo',
  nao_lidas: 1,
  atualizada_em: '2026-12-15T18:30:42Z',
};

describe('contrato do suporte com o Bitbrain (extra, E39)', () => {
  it('a lista aceita as três situações do Bitbrain e recusa outra', () => {
    expect(esquemaListaPedidos.parse({ pedidos: [PEDIDO] }).pedidos[0].status).toBe('andamento');
    expect(esquemaListaPedidos.safeParse({ pedidos: [{ ...PEDIDO, status: 'fechado' }] }).success).toBe(false);
  });

  it('referência e tela podem vir nulas', () => {
    expect(esquemaListaPedidos.safeParse({ pedidos: [{ ...PEDIDO, referencia: null, tela: null }] }).success).toBe(true);
  });

  it('o erro só aceita os motivos combinados', () => {
    expect(esquemaErro.parse({ erro: 'x', motivo: 'limite_token' }).motivo).toBe('limite_token');
    expect(esquemaErro.safeParse({ erro: 'x', motivo: 'outro' }).success).toBe(false);
  });

  it('a conversa aceita mensagem sem anexos e recusa autor desconhecido', () => {
    const msg = { id: 1, autor: 'suporte', texto: 'oi', criada_em: '2026-12-15T18:30:42Z', anexos: [] };
    expect(esquemaConversa.safeParse({ pedido: PEDIDO, mensagens: [msg] }).success).toBe(true);
    expect(esquemaConversa.safeParse({ pedido: PEDIDO, mensagens: [{ ...msg, autor: 'robo' }] }).success).toBe(false);
  });

  it('o id do anexo é texto com 32 caracteres hex (Bitbrain baf663f), não número', () => {
    const anexo = { nome: 'a.pdf', tipo: 'application/pdf', tamanho: 10 };
    const msg = (id: unknown) => ({ id: 1, autor: 'suporte', texto: '', criada_em: '2026-12-15T18:30:42Z', anexos: [{ id, ...anexo }] });
    const pedido = { id: 1, tipo: 'duvida', titulo: 't', status: 'aberta', referencia: null, tela: null, nao_lidas: 0, atualizada_em: '2026-12-15T18:30:42Z' };
    expect(esquemaConversa.safeParse({ pedido, mensagens: [msg('3f2a9c0e5b1d4e7f8a6b2c9d0e1f3a4b')] }).success).toBe(true);
    expect(esquemaConversa.safeParse({ pedido, mensagens: [msg(3)] }).success).toBe(false);
  });

  it('rótulos da tela', () => {
    expect(ROTULO_SITUACAO).toEqual({ aberta: 'Aberto', andamento: 'Em andamento', resolvida: 'Resolvido' });
    expect(ROTULO_TIPO).toEqual({ problema: 'Problema', melhoria: 'Melhoria', duvida: 'Dúvida' });
  });
});
