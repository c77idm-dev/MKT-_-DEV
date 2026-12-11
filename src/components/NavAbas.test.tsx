// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ caminho: '/fluxo' }));
vi.mock('next/navigation', () => ({ usePathname: () => mocks.caminho }));

import { NavAbas } from './NavAbas';

const ABAS = [
  { rotulo: 'Fluxo', href: '/fluxo' },
  { rotulo: 'Lotes e Remessas', href: '/lotes' },
];

describe('NavAbas', () => {
  it('marca como atual a aba da página aberta, inclusive em subpáginas', () => {
    mocks.caminho = '/lotes/123';
    render(<NavAbas abas={ABAS} />);
    expect(screen.getByRole('link', { name: 'Lotes e Remessas' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Fluxo' }).getAttribute('aria-current')).toBeNull();
  });
});

describe('NavAbas no celular', () => {
  it('cada aba tem ícone e nome, e a navegação "Seções" é uma barra fixa', () => {
    mocks.caminho = '/fluxo';
    render(<NavAbas abas={ABAS} />);
    const links = screen.getAllByRole('link');
    expect(links.map((l) => l.textContent)).toEqual(['Fluxo', 'Lotes e Remessas']);
    for (const link of links) {
      expect(link.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    }
    expect(screen.getByRole('navigation', { name: 'Seções' }).className).toContain('fixed');
  });
});

describe('NavAbas rótulo curto', () => {
  it('mostra o rótulo curto no celular e mantém o nome acessível completo', () => {
    mocks.caminho = '/fluxo';
    render(<NavAbas abas={[{ rotulo: 'Produtos e Fornecedores', href: '/cadastros' }]} />);
    const link = screen.getByRole('link', { name: 'Produtos e Fornecedores' });
    expect(link.getAttribute('data-curto')).toBe('Cadastros');
    // (a) o texto completo está no DOM, escondido só visualmente no celular
    expect(within(link).getByText('Produtos e Fornecedores').className).toContain('max-md:sr-only');
    // (b) o rótulo curto aparece no celular (::after) e some a partir de md
    expect(link.className).toContain('after:content-[attr(data-curto)]');
    expect(link.className).toContain('md:after:hidden');
    // (c) nome acessível continua o completo
    expect(link.getAttribute('aria-label')).toBe('Produtos e Fornecedores');
  });
});

describe('NavAbas: a aba Bancada do Operador (E29)', () => {
  it('tem ícone, o rótulo curto "Bancada" e fica marcada na Bancada', () => {
    mocks.caminho = '/bancada';
    render(<NavAbas abas={[{ rotulo: 'Bancada', href: '/bancada' }]} />);
    const link = screen.getByRole('link', { name: 'Bancada' });
    expect(link.getAttribute('href')).toBe('/bancada');
    expect(link.getAttribute('aria-current')).toBe('page');
    expect(link.getAttribute('data-curto')).toBe('Bancada');
    expect(link.querySelector('svg[aria-hidden="true"] *')).not.toBeNull();
  });
});

describe('NavAbas: a aba Operador do Gestor (extra)', () => {
  it('tem ícone, o rótulo curto "Operador" e fica marcada só no /operador (não no Fluxo)', () => {
    mocks.caminho = '/operador';
    render(
      <NavAbas
        abas={[
          { rotulo: 'Fluxo', href: '/fluxo' },
          { rotulo: 'Operador', href: '/operador' },
        ]}
      />,
    );
    const link = screen.getByRole('link', { name: 'Operador' });
    expect(link.getAttribute('aria-current')).toBe('page');
    expect(link.getAttribute('data-curto')).toBe('Operador');
    expect(link.querySelector('svg[aria-hidden="true"] *')).not.toBeNull();
    expect(screen.getByRole('link', { name: 'Fluxo' }).getAttribute('aria-current')).toBeNull();
  });
});
