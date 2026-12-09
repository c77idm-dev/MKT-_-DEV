// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { ContasBitbrain } from './ContasBitbrain';
import type { ContaVista, EstadoContasBitbrain } from './tipos-bitbrain';

const BASE = {
  conexao: { tipo: 'bitbrain' },
  podeConectar: false,
  vendedorRepetido: false,
} as const;
const CONTAS: ContaVista[] = [
  {
    ...BASE,
    empresa: 'loja-1',
    nome: 'Loja 1',
    sellerId: '123',
    recebeDevolucoes: false,
    disponivel: true,
    ultimaSincronizacao: null,
    atrasada: false,
  },
  {
    ...BASE,
    empresa: 'loja-2',
    nome: 'Loja 2',
    sellerId: '223',
    recebeDevolucoes: true,
    disponivel: false,
    ultimaSincronizacao: '18/11/2026 10:00',
    atrasada: false,
  },
  {
    ...BASE,
    empresa: 'loja-3',
    nome: 'Loja 3',
    sellerId: '323',
    recebeDevolucoes: true,
    disponivel: true,
    ultimaSincronizacao: '18/11/2026 08:00',
    atrasada: true,
  },
];
const AVISO_REPETIDO = 'Duas contas da lista têm o mesmo vendedor do ML. Fale com o suporte antes de ligar direto.';
const direta = (situacao: 'ATIVA' | 'RECONECTAR'): ContaVista => ({
  ...CONTAS[0],
  conexao: {
    tipo: 'direta',
    situacao,
    conectadaEm: '08/12/2026 09:30',
    conectadaPorNome: 'Gestora Teste',
  },
});
function mostrar(contas: ContaVista[]) {
  return render(
    <ContasBitbrain contas={contas} acao={vi.fn()} conectarDireto={vi.fn()} voltarAoBitbrain={vi.fn()} avisoVendedorRepetido={AVISO_REPETIDO} />,
  );
}

beforeAll(() => {
  Element.prototype.scrollIntoView = () => undefined;
});

describe('ContasBitbrain (§4.3)', () => {
  it('um cartão por conta, com os selos e o botão certo', () => {
    render(
      <ContasBitbrain contas={CONTAS} acao={vi.fn()} conectarDireto={vi.fn()} voltarAoBitbrain={vi.fn()} avisoVendedorRepetido={AVISO_REPETIDO} />,
    );
    const loja1 = screen.getByRole('article', { name: 'Loja 1' });
    expect(loja1.textContent).toContain('Não recebe');
    expect(screen.getByRole('button', { name: 'Receber devoluções' })).toBeTruthy();
    const loja2 = screen.getByRole('article', { name: 'Loja 2' });
    expect(loja2.textContent).toContain('Indisponível no Bitbrain');
    expect(loja2.textContent).toContain('Recebe devoluções');
    expect(screen.getByRole('article', { name: 'Loja 3' }).textContent).toContain('Sincronização parada há mais de 1 hora');
    expect(screen.getAllByRole('button', { name: 'Parar de receber' })).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Sincronizar agora' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Atualizar contas' })).toBeTruthy();
  });

  it('marcar manda operacao, empresa e recebe; a resposta aparece em role=status', async () => {
    const acao = vi.fn(async (): Promise<EstadoContasBitbrain> => ({
      erros: [],
      ok: 'A conta passa a mandar devoluções para a bancada.',
    }));
    render(<ContasBitbrain contas={CONTAS} acao={acao} conectarDireto={vi.fn()} voltarAoBitbrain={vi.fn()} avisoVendedorRepetido={AVISO_REPETIDO} />);
    fireEvent.click(screen.getByRole('button', { name: 'Receber devoluções' }));
    expect((await screen.findByRole('status')).textContent).toBe('A conta passa a mandar devoluções para a bancada.');
    const dados = (acao.mock.calls[0] as unknown as [EstadoContasBitbrain, FormData])[1];
    expect([dados.get('operacao'), dados.get('empresa'), dados.get('recebe')]).toEqual(['marcar', 'loja-1', 'sim']);
  });

  it('erro aparece em role=alert e recebe o foco', async () => {
    const acao = vi.fn(async (): Promise<EstadoContasBitbrain> => ({
      erros: ['Bitbrain recusou: confira o BITBRAIN_TOKEN (HTTP 401).'],
      ok: null,
    }));
    render(<ContasBitbrain contas={[]} acao={acao} conectarDireto={vi.fn()} voltarAoBitbrain={vi.fn()} avisoVendedorRepetido={AVISO_REPETIDO} />);
    expect(screen.getByText('Nenhuma conta do Bitbrain ainda. Toque em "Atualizar contas".')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Atualizar contas' }));
    const alerta = await screen.findByRole('alert');
    expect(alerta.textContent).toContain('BITBRAIN_TOKEN');
    await waitFor(() => expect(document.activeElement).toBe(alerta));
  });

  describe('conexão direta com o ML (extra)', () => {
    it('conta do Bitbrain: mostra "Conexão: Bitbrain" e "Conectar direto no ML" só com podeConectar', () => {
      mostrar([
        { ...CONTAS[0], podeConectar: true },
        { ...CONTAS[2], podeConectar: false },
      ]);
      const loja1 = screen.getByRole('article', { name: 'Loja 1' });
      expect(loja1.textContent).toContain('Conexão: Bitbrain');
      expect(within(loja1).getByRole('button', { name: 'Conectar direto no ML' })).toBeTruthy();
      expect(within(screen.getByRole('article', { name: 'Loja 3' })).queryByRole('button', { name: 'Conectar direto no ML' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Voltar ao Bitbrain' })).toBeNull();
    });

    it('direta ATIVA: mostra a conexão, "Voltar ao Bitbrain" e nenhum botão de conectar; sem o selo de indisponível', () => {
      mostrar([{ ...direta('ATIVA'), podeConectar: true, disponivel: false }]);
      const cartao = screen.getByRole('article', { name: 'Loja 1' });
      expect(cartao.textContent).toContain('Conexão: Direta no ML · conectada em 08/12/2026 09:30 por Gestora Teste');
      expect(within(cartao).getByRole('button', { name: 'Voltar ao Bitbrain' })).toBeTruthy();
      expect(within(cartao).queryByRole('button', { name: 'Conectar direto no ML' })).toBeNull();
      expect(within(cartao).queryByRole('button', { name: 'Reconectar' })).toBeNull();
      expect(cartao.textContent).not.toContain('Precisa reconectar');
      expect(cartao.textContent).not.toContain('Indisponível no Bitbrain');
    });

    it('direta em RECONECTAR: selo, texto e botão "Reconectar"', () => {
      mostrar([direta('RECONECTAR')]);
      const cartao = screen.getByRole('article', { name: 'Loja 1' });
      expect(cartao.textContent).toContain('Precisa reconectar');
      expect(cartao.textContent).toContain('O Mercado Livre recusou o acesso. Conecte de novo.');
      expect(within(cartao).getByRole('button', { name: 'Reconectar' })).toBeTruthy();
      expect(within(cartao).getByRole('button', { name: 'Voltar ao Bitbrain' })).toBeTruthy();
    });

    it('vendedor repetido: mostra o aviso e nenhum botão de conectar', () => {
      mostrar([{ ...CONTAS[0], podeConectar: true, vendedorRepetido: true }]);
      const cartao = screen.getByRole('article', { name: 'Loja 1' });
      expect(cartao.textContent).toContain(AVISO_REPETIDO);
      expect(within(cartao).queryByRole('button', { name: 'Conectar direto no ML' })).toBeNull();
    });

    it('direta em RECONECTAR com vendedor repetido: mostra o aviso, sem "Reconectar", e mantém "Voltar ao Bitbrain"', () => {
      mostrar([{ ...direta('RECONECTAR'), podeConectar: true, vendedorRepetido: true }]);
      const cartao = screen.getByRole('article', { name: 'Loja 1' });
      expect(cartao.textContent).toContain(AVISO_REPETIDO);
      expect(within(cartao).queryByRole('button', { name: 'Reconectar' })).toBeNull();
      expect(within(cartao).getByRole('button', { name: 'Voltar ao Bitbrain' })).toBeTruthy();
    });

    it('"Voltar ao Bitbrain" pede um segundo toque e então manda a empresa', async () => {
      const voltar = vi.fn(async () => ({ erros: [] }));
      render(
        <ContasBitbrain
          contas={[direta('ATIVA')]}
          acao={vi.fn()}
          conectarDireto={vi.fn()}
          voltarAoBitbrain={voltar}
          avisoVendedorRepetido={AVISO_REPETIDO}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Voltar ao Bitbrain' }));
      expect(voltar).not.toHaveBeenCalled();
      fireEvent.click(
        screen.getByRole('button', {
          name: 'Toque de novo para voltar ao Bitbrain',
        }),
      );
      await waitFor(() => expect(voltar).toHaveBeenCalledTimes(1));
      expect((voltar.mock.calls[0] as unknown as [FormData])[0].get('empresa')).toBe('loja-1');
    });

    it('"Conectar direto no ML" manda a empresa e mostra o erro devolvido', async () => {
      const conectar = vi.fn(async () => ({
        erros: ['Faltam no servidor: ML_CLIENT_ID.'],
      }));
      render(
        <ContasBitbrain
          contas={[{ ...CONTAS[0], podeConectar: true }]}
          acao={vi.fn()}
          conectarDireto={conectar}
          voltarAoBitbrain={vi.fn()}
          avisoVendedorRepetido={AVISO_REPETIDO}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: 'Conectar direto no ML' }));
      expect((await screen.findByRole('alert')).textContent).toContain('Faltam no servidor: ML_CLIENT_ID.');
      expect((conectar.mock.calls[0] as unknown as [FormData])[0].get('empresa')).toBe('loja-1');
    });
  });
});
