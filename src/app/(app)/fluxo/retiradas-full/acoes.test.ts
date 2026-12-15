import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ErroRetirada } from '@/modules/retiradas/erros';

const ordem: string[] = [];
vi.mock('next/cache', () => ({ revalidatePath: vi.fn((caminho: string) => ordem.push(`revalidate:${caminho}`)) }));
vi.mock('next/navigation', () => ({
  redirect: vi.fn((url: string) => {
    ordem.push(`redirect:${url}`);
    throw new Error('NEXT_REDIRECT');
  }),
}));
vi.mock('@/modules/empresas/escopo-servidor', () => ({ empresaParaCriar: vi.fn(async () => 'empresa-teste') }));
vi.mock('@/db', () => ({ obterDb: () => ({}) }));
vi.mock('@/modules/auth/servidor', () => ({ exigirPermissao: vi.fn(async () => ({ id: 'u1', perfil: 'OPERADOR' })) }));
const criarRetirada = vi.hoisted(() => vi.fn());
vi.mock('@/modules/retiradas/retiradas', () => ({ criarRetirada }));
const acharEmpresaPeloPedido = vi.hoisted(() => vi.fn());
vi.mock('@/modules/retiradas/empresa-pelo-pedido', () => ({ acharEmpresaPeloPedido }));

import { criarRetiradaAcao, procurarEmpresaPeloPedidoAcao } from './acoes';

beforeEach(() => {
  ordem.length = 0;
  criarRetirada.mockReset();
  acharEmpresaPeloPedido.mockReset();
});

function formulario(codigo: string, empresaId: string | null = 'empresa-teste'): FormData {
  const dados = new FormData();
  dados.set('codigoEtiqueta', codigo);
  if (empresaId) dados.set('empresaId', empresaId);
  return dados;
}

describe('criarRetiradaAcao', () => {
  it('abre a retirada e vai para a tela dela', async () => {
    criarRetirada.mockResolvedValue({ id: 'r1', codigo: 'RF-000001', nova: true });
    await expect(criarRetiradaAcao({ erro: null }, formulario('FULL123'))).rejects.toThrow('NEXT_REDIRECT');
    expect(criarRetirada).toHaveBeenCalledWith({}, 'FULL123', { id: 'u1', perfil: 'OPERADOR' }, 'empresa-teste');
    expect(ordem).toEqual(['revalidate:/fluxo/retiradas-full', 'redirect:/fluxo/retiradas-full/RF-000001']);
  });

  it('erro de regra volta para a tela com a mensagem', async () => {
    criarRetirada.mockRejectedValue(new ErroRetirada('Leia ou digite o código da etiqueta.'));
    expect(await criarRetiradaAcao({ erro: null }, formulario(''))).toEqual({ erro: 'Leia ou digite o código da etiqueta.' });
    expect(ordem).toEqual([]);
  });

  it('(extra, 11/12) sem a empresa escolhida na tela, nada é criado (a empresa ativa do topo não vale)', async () => {
    expect(await criarRetiradaAcao({ erro: null }, formulario('FULL123', null))).toEqual({ erro: 'Escolha a empresa da retirada antes de abrir.' });
    expect(criarRetirada).not.toHaveBeenCalled();
  });
});

describe('procurarEmpresaPeloPedidoAcao (extra, 11/12)', () => {
  it('achada: a empresa vai para a tela; senão, a mensagem', async () => {
    const empresa = { id: 'g', nome: 'GENERAL', codigoSacola: 'IDMS' };
    acharEmpresaPeloPedido.mockResolvedValueOnce({ tipo: 'achada', pedido: '2000019276477104', empresa });
    expect(await procurarEmpresaPeloPedidoAcao('2000019276477104')).toEqual({ tipo: 'achada', pedido: '2000019276477104', empresa });
    acharEmpresaPeloPedido.mockResolvedValueOnce({ tipo: 'nao_e_pedido' });
    expect(await procurarEmpresaPeloPedidoAcao('1000087064940')).toEqual({
      tipo: 'sem_empresa',
      mensagem: 'Esse é o número do triage (o do QR). Digite o ID do pedido, o número que começa com 2000.',
    });
  });
});
