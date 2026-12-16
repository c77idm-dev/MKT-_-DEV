// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ usePathname: () => '/fluxo' }));

import { AppShell } from './AppShell';

describe('AppShell', () => {
  it('mostra o usuário, o perfil, só as abas do perfil e o botão Sair', () => {
    render(
      <AppShell
        usuario={{ id: '1', nome: 'Maria da Silva', email: 'maria@empresa.com', perfil: 'FISCAL' }}
        acaoSair={async () => {}}
      >
        <p>conteúdo da página</p>
      </AppShell>,
    );

    expect(screen.getByText('Maria da Silva')).toBeTruthy();
    expect(screen.getByText('Fiscal')).toBeTruthy();
    const nav = screen.getByRole('navigation', { name: 'Seções' });
    expect(within(nav).getAllByRole('link').map((a) => a.textContent)).toEqual([
      'Fluxo',
      'Lotes e Remessas',
      'Produtos e Fornecedores',
    ]);
    expect(screen.getByRole('button', { name: 'Sair' })).toBeTruthy();
    expect(screen.getByText('conteúdo da página')).toBeTruthy();
  });

  it('(E34) mostra a pílula da empresa ativa quando vier do layout, e nenhuma sem empresa ativa', () => {
    const props = { usuario: { id: '1', nome: 'Maria da Silva', email: 'maria@empresa.com', perfil: 'GESTOR' as const }, acaoSair: async () => {} };
    const empresa = (id: string, nome: string) => ({ id, nome, contaBitbrain: null, aClassificar: false, ativa: true });
    const { unmount } = render(
      <AppShell {...props} ativa={null}>
        <p>x</p>
      </AppShell>,
    );
    expect(screen.queryByRole('group', { name: /Empresa:/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Trocar de empresa/ })).toBeNull();
    unmount();
    render(
      <AppShell {...props} ativa={empresa('a', 'Biociclo')} empresas={[empresa('a', 'Biociclo'), empresa('b', 'Megadino')]} trocarEmpresa={async () => {}}>
        <p>x</p>
      </AppShell>,
    );
    expect(screen.getByRole('button', { name: /Biociclo/ })).toBeTruthy();
  });

  it('(E34) no celular o título não quebra e o nome longo da empresa é truncado (sem rolagem lateral)', () => {
    const nome = 'Comercial de Utilidades Domésticas';
    const empresa = { id: 'a', nome, contaBitbrain: null, aClassificar: false, ativa: true };
    render(
      <AppShell usuario={{ id: '1', nome: 'Maria', email: 'm@e.com', perfil: 'GESTOR' }} acaoSair={async () => {}} ativa={empresa} empresas={[empresa]}>
        <p>x</p>
      </AppShell>,
    );
    expect(screen.getByText('Devoluções').className).toMatch(/whitespace-nowrap/);
    const rotulo = screen.getByText(nome);
    expect(rotulo.className).toMatch(/truncate/);
    expect(rotulo.className).toMatch(/max-w-24/);
    expect(rotulo.className).toMatch(/min-w-0/);
  });

  it('(extra) mostra o link Bitbrain só quando o layout passa o endereço', () => {
    const props = { usuario: { id: '1', nome: 'Maria', email: 'm@e.com', perfil: 'GESTOR' as const }, acaoSair: async () => {} };
    const { unmount } = render(
      <AppShell {...props}>
        <p>x</p>
      </AppShell>,
    );
    expect(screen.queryByRole('link', { name: 'Bitbrain' })).toBeNull();
    unmount();
    render(
      <AppShell {...props} urlBitbrain="https://app.bitbrain.com.br">
        <p>x</p>
      </AppShell>,
    );
    const link = screen.getByRole('link', { name: 'Bitbrain' });
    expect(link.getAttribute('href')).toBe('https://app.bitbrain.com.br');
    // Escondido no celular (cabeçalho apertado), visível de sm para cima.
    expect(link.className).toMatch(/(^|\s)hidden(\s|$)/);
    expect(link.className).toMatch(/sm:inline-flex/);
  });

  it('(extra, item 3) o botão "Alertas" aparece só quando o layout passa os alertas (perfil que os vê)', () => {
    const props = { usuario: { id: '1', nome: 'Maria', email: 'm@e.com', perfil: 'GESTOR' as const }, acaoSair: async () => {} };
    const { unmount } = render(
      <AppShell {...props}>
        <p>x</p>
      </AppShell>,
    );
    expect(screen.queryByRole('button', { name: /^Alertas/ })).toBeNull();
    unmount();
    render(
      <AppShell {...props} alertas={[{ id: 'falhas', titulo: 'Tarefas em Falhas', quantidade: 2, detalhe: null, tom: 'erro', href: '/configuracoes/falhas' }]}>
        <p>x</p>
      </AppShell>,
    );
    expect(screen.getByRole('button', { name: 'Alertas: 2, 2 urgentes' })).toBeTruthy();
  });

  it('(extra, E39) o botão "Suporte" aparece só com a chave ligada (prop `suporte`)', () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ naoLidas: 0 }), { status: 200 })));
    const props = { usuario: { id: '1', nome: 'Maria', email: 'm@e.com', perfil: 'OPERADOR' as const }, acaoSair: async () => {} };
    const { unmount } = render(
      <AppShell {...props}>
        <p>x</p>
      </AppShell>,
    );
    expect(screen.queryByRole('link', { name: /^Suporte/ })).toBeNull();
    unmount();
    render(
      <AppShell {...props} suporte>
        <p>x</p>
      </AppShell>,
    );
    expect(screen.getByRole('link', { name: 'Suporte' }).getAttribute('href')).toBe('/suporte?de=%2Ffluxo');
    vi.unstubAllGlobals();
  });
});
