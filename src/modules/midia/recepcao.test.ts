import { describe, expect, it, vi } from 'vitest';
import { lerMetadados } from './recepcao';

vi.mock('@/modules/chat/fotos', () => ({ autorizarEnvioChat: vi.fn(async () => undefined) }));

const ID = '11111111-1111-4111-8111-111111111111';
const DEV = '22222222-2222-4222-8222-222222222222';

describe('lerMetadados (o que o celular manda no Upload-Metadata)', () => {
  it('lê os campos e transforma itemId vazio em null', () => {
    expect(lerMetadados({ idCliente: ID, devolucaoId: DEV, tipo: 'FOTO_1_ETIQUETA', tipoConteudo: 'IMAGE/JPEG', nome: 'foto-1.jpg' })).toEqual({
      idCliente: ID,
      devolucaoId: DEV,
      itemId: null,
      tipo: 'FOTO_1_ETIQUETA',
      tipoConteudo: 'image/jpeg',
      nome: 'foto-1.jpg',
    });
  });

  it('foto da retirada do Full (melhoria 3): o dono vem em retiradaId, e a devolução fica vazia', () => {
    expect(lerMetadados({ idCliente: ID, retiradaId: DEV, itemId: ID, tipo: 'FOTO_3_PRODUTO', tipoConteudo: 'image/jpeg', nome: 'item.jpg' })).toEqual({
      idCliente: ID,
      devolucaoId: null,
      retiradaId: DEV,
      itemId: ID,
      tipo: 'FOTO_3_PRODUTO',
      tipoConteudo: 'image/jpeg',
      nome: 'item.jpg',
    });
    expect(lerMetadados({ idCliente: ID, retiradaId: 'x', tipo: 'FOTO_1_ETIQUETA', tipoConteudo: 'image/jpeg' })).toBe('Retirada inválida.');
  });

  it('explica o que está errado', () => {
    expect(lerMetadados(undefined)).toBe('Envio sem identificação.');
    expect(lerMetadados({ idCliente: ID, devolucaoId: 'x', tipo: 'FOTO_1_ETIQUETA', tipoConteudo: 'image/jpeg' })).toBe('Devolução inválida.');
    expect(lerMetadados({ idCliente: ID, devolucaoId: DEV, tipo: 'FOTO_9', tipoConteudo: 'image/jpeg' })).toBe('Tipo de evidência inválido.');
    expect(lerMetadados({ idCliente: ID, devolucaoId: DEV, itemId: 'x', tipo: 'FOTO_3_PRODUTO', tipoConteudo: 'image/jpeg' })).toBe('Unidade inválida.');
    expect(lerMetadados({ idCliente: ID, devolucaoId: DEV, tipo: 'VIDEO_PROVA', tipoConteudo: '' })).toBe('Tipo do arquivo não informado.');
  });
});

describe('(extra, E35) despachante: a foto CHAT com retiradaId cai no autorizador do chat', () => {
  it('chama autorizarEnvioChat com a retirada, sem passar pelas regras da retirada', async () => {
    const { autorizarEnvioChat } = await import('@/modules/chat/fotos');
    const { autorizarEnvio } = await import('./recepcao');
    const meta = { idCliente: ID, devolucaoId: null, retiradaId: DEV, itemId: null, tipo: 'CHAT' as const, tipoConteudo: 'image/jpeg', nome: 'chat.jpg' };
    const usuario = { id: ID, nome: 'Op', email: 'op@x', perfil: 'OPERADOR' as const };
    await autorizarEnvio({} as never, meta, 1000, usuario as never);
    expect(autorizarEnvioChat).toHaveBeenCalledWith({}, meta, 1000, usuario);
  });
});
