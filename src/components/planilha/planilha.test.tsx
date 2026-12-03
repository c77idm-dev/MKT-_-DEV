// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LinhaPlanilha } from '@/modules/planilha/consulta';
import { lerParametrosPlanilha } from '@/modules/planilha/parametros';
import { CartoesPlanilha } from './CartoesPlanilha';
import { FiltrosPlanilha } from './FiltrosPlanilha';
import { MenuLinha } from './MenuLinha';
import { PeriodoPlanilha } from './PeriodoPlanilha';
import { RodapePlanilha } from './RodapePlanilha';
import { TabelaPlanilha, prepararLinha } from './TabelaPlanilha';

const empurrar = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: empurrar }) }));
afterEach(() => {
  cleanup();
  empurrar.mockClear();
});

const CONTAGEM = { PENDENTES: 3, EM_ANDAMENTO: 2, CONCLUIDAS: 5, total: 10 };
const LINHA: LinhaPlanilha = {
  tipo: 'DEVOLUCAO',
  codigo: 'DEV-000012',
  data: '2026-11-20T15:30:00.000Z',
  canal: 'MAGALU',
  nf: '4567',
  skus: ['FONE-01', 'CABO-02', 'CAPA-03'],
  quantidade: 4,
  etapa: 2,
  situacao: 'AGUARDANDO_CONFERENCIA',
  troca: false,
  href: '/fluxo/devolucoes/DEV-000012',
};

describe('CartoesPlanilha (E33)', () => {
  it('mostra os 4 cartões como links; o ativo fica marcado e um novo toque nele limpa o filtro', () => {
    render(<CartoesPlanilha atual={lerParametrosPlanilha({ grupo: 'andamento', q: 'x' })} contagem={CONTAGEM} />);
    const links = within(screen.getByRole('list', { name: 'Resumo por situação' })).getAllByRole('link');
    expect(links.map((l) => l.textContent)).toEqual(['Total10', 'Pendentes3', 'Em andamento2', 'Concluídas5']);
    expect(links[2].getAttribute('aria-current')).toBe('true');
    expect(links[2].getAttribute('href')).toBe('/fluxo?q=x');
    expect(links[1].getAttribute('href')).toBe('/fluxo?grupo=pendentes&q=x');
    expect(links[0].getAttribute('aria-current')).toBeNull();
  });

  it('sem cartão escolhido, o Total é o ativo', () => {
    render(<CartoesPlanilha atual={lerParametrosPlanilha({})} contagem={CONTAGEM} />);
    expect(screen.getByRole('link', { name: /^Total/ }).getAttribute('aria-current')).toBe('true');
  });
});

describe('TabelaPlanilha (E33)', () => {
  it('prepara a linha: primeiro SKU com +N, canal e etapa em português', () => {
    expect(prepararLinha(LINHA)).toMatchObject({
      sku: 'FONE-01 +2',
      canal: 'Magalu',
      tipo: 'Devolução',
      etapa: '2',
      nf: '4567',
      quantidade: 4,
    });
    expect(
      prepararLinha({
        ...LINHA,
        tipo: 'RETIRADA_FULL',
        skus: ['789'],
        nf: null,
        etapa: null,
        canal: 'MERCADO_LIVRE',
        situacao: 'RF_ABERTA',
      }),
    ).toMatchObject({
      tipo: 'Retirada do Full',
      sku: '789',
      nf: '—',
      etapa: '—',
    });
  });

  it('tem cabeçalhos com scope, aria-sort na Data e sem coluna de valor', () => {
    render(<TabelaPlanilha atual={lerParametrosPlanilha({})} linhas={[LINHA]} podeCorrigir={false} />);
    const cabecalhos = screen.getAllByRole('columnheader');
    expect(cabecalhos.map((c) => c.textContent?.trim()).filter(Boolean)).toEqual([
      'Ref',
      'Data ▼',
      'Tipo',
      'Canal',
      'Nota Fiscal',
      'SKU',
      'Qtd',
      'Etapa',
      'Status',
      'Ações',
    ]);
    expect(cabecalhos.every((c) => c.getAttribute('scope') === 'col')).toBe(true);
    expect(screen.getByRole('columnheader', { name: /Data/ }).getAttribute('aria-sort')).toBe('descending');
    expect(screen.queryByText(/valor/i)).toBeNull();
    expect(screen.getByRole('link', { name: /Data, ordenar/ }).getAttribute('href')).toBe('/fluxo?ordem=data_asc');
  });

  it('ordenação crescente alterna de volta', () => {
    render(<TabelaPlanilha atual={lerParametrosPlanilha({ ordem: 'data_asc' })} linhas={[LINHA]} podeCorrigir={false} />);
    expect(screen.getByRole('columnheader', { name: /Data/ }).getAttribute('aria-sort')).toBe('ascending');
    expect(screen.getByRole('link', { name: /Data, ordenar/ }).getAttribute('href')).toBe('/fluxo');
  });

  it('clicar na linha abre o detalhe; o link da Ref aponta para ele', () => {
    render(<TabelaPlanilha atual={lerParametrosPlanilha({})} linhas={[LINHA]} podeCorrigir={false} />);
    expect(screen.getByRole('link', { name: 'DEV-000012' }).getAttribute('href')).toBe('/fluxo/devolucoes/DEV-000012');
    fireEvent.click(screen.getByText('4567'));
    expect(empurrar).toHaveBeenCalledWith('/fluxo/devolucoes/DEV-000012');
  });

  it('sem registros, avisa', () => {
    render(<TabelaPlanilha atual={lerParametrosPlanilha({})} linhas={[]} podeCorrigir={false} />);
    expect(screen.getByText('Nenhum registro com estes filtros.')).toBeTruthy();
  });
});

describe('MenuLinha (E33)', () => {
  it('Abrir para todos; Corrigir e Apagar só com permissão', () => {
    const { unmount } = render(<MenuLinha codigo="DEV-000012" href="/fluxo/devolucoes/DEV-000012" podeCorrigir={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Ações de DEV-000012' }));
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Abrir']);
    unmount();
    render(<MenuLinha codigo="RF-000003" href="/fluxo/retiradas-full/RF-000003" podeCorrigir />);
    fireEvent.click(screen.getByRole('button', { name: 'Ações de RF-000003' }));
    const itens = screen.getAllByRole('menuitem');
    expect(itens.map((i) => i.textContent)).toEqual(['Abrir', 'Corrigir', 'Apagar']);
    expect(itens[1].getAttribute('href')).toBe('/fluxo/retiradas-full/RF-000003#corrigir');
  });

  it('Esc fecha o menu e devolve o foco ao botão', () => {
    render(<MenuLinha codigo="DEV-000012" href="/x" podeCorrigir />);
    const botao = screen.getByRole('button', { name: 'Ações de DEV-000012' });
    fireEvent.click(botao);
    expect(botao.getAttribute('aria-expanded')).toBe('true');
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(botao);
  });
});

describe('RodapePlanilha (E33)', () => {
  it('mostra a faixa, os itens por página e a paginação', () => {
    render(<RodapePlanilha atual={lerParametrosPlanilha({ q: 'a' })} pagina={1} totalPaginas={3} total={40} />);
    expect(screen.getByText('1-15 de 40 registros')).toBeTruthy();
    const grupo = screen.getByRole('group', { name: 'Itens por página' });
    expect(within(grupo).getByRole('link', { name: '15' }).getAttribute('aria-current')).toBe('true');
    expect(within(grupo).getByRole('link', { name: '50' }).getAttribute('href')).toBe('/fluxo?q=a&por_pagina=50');
    expect(screen.getByRole('link', { name: 'Próxima' }).getAttribute('href')).toBe('/fluxo?q=a&pagina=2');
    expect(screen.getByRole('link', { name: 'Página 1' }).getAttribute('aria-current')).toBe('page');
  });

  it('com uma página só, não mostra os números', () => {
    render(<RodapePlanilha atual={lerParametrosPlanilha({})} pagina={1} totalPaginas={1} total={3} />);
    expect(screen.queryByRole('navigation', { name: 'Páginas' })).toBeNull();
  });
});

describe('FiltrosPlanilha (E33)', () => {
  it('o botão mostra o contador e o painel tem os 4 campos e o atalho de reputação', () => {
    render(<FiltrosPlanilha atual={lerParametrosPlanilha({ tipo: 'retirada', canal: 'SHEIN', q: 'abc' })} />);
    const botao = screen.getByRole('button', { name: 'Filtros (2)' });
    fireEvent.click(botao);
    const painel = screen.getByRole('dialog', { name: 'Filtros da planilha' });
    expect(within(painel).getByLabelText('Tipo')).toHaveProperty('value', 'retirada');
    expect(within(painel).getByLabelText('Canal')).toHaveProperty('value', 'SHEIN');
    expect(within(painel).getByLabelText('Etapa')).toBeTruthy();
    expect(within(painel).getByLabelText('Status')).toBeTruthy();
    expect(within(painel).getByLabelText('Afetam a reputação')).toBeTruthy();
    expect(painel.querySelector('input[type="hidden"][name="q"]')?.getAttribute('value')).toBe('abc');
    expect(within(painel).getByRole('link', { name: 'Limpar filtros' }).getAttribute('href')).toBe('/fluxo?q=abc');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(botao);
  });

  it('sem filtros: Filtros (0) e sem "Limpar"', () => {
    render(<FiltrosPlanilha atual={lerParametrosPlanilha({})} />);
    fireEvent.click(screen.getByRole('button', { name: 'Filtros (0)' }));
    expect(screen.queryByRole('link', { name: 'Limpar filtros' })).toBeNull();
  });
});

describe('PeriodoPlanilha (E33)', () => {
  it('abre o calendário no mês do período, com dias da semana e navegação de mês', () => {
    render(<PeriodoPlanilha atual={lerParametrosPlanilha({ de: '2026-11-10', ate: '2026-11-15' })} />);
    fireEvent.click(screen.getByRole('button', { name: /^Período: 10\/11\/2026 a 15\/11\/2026/ }));
    expect(screen.getByRole('table', { name: 'Calendário de novembro de 2026' })).toBeTruthy();
    expect(screen.getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']);
    expect(screen.getByRole('button', { name: '10 de novembro de 2026' }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: '12 de novembro de 2026' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: 'Próximo mês' }));
    expect(screen.getByRole('table', { name: 'Calendário de dezembro de 2026' })).toBeTruthy();
  });

  it('escolher início e fim e aplicar leva à URL com de e ate', () => {
    render(<PeriodoPlanilha atual={lerParametrosPlanilha({ de: '2026-11-01', ate: '2026-11-02', q: 'x' })} />);
    fireEvent.click(screen.getByRole('button', { name: /^Período/ }));
    fireEvent.click(screen.getByRole('button', { name: '20 de novembro de 2026' }));
    fireEvent.click(screen.getByRole('button', { name: '25 de novembro de 2026' }));
    fireEvent.click(screen.getByRole('button', { name: 'Aplicar' }));
    expect(empurrar).toHaveBeenCalledWith('/fluxo?q=x&de=2026-11-20&ate=2026-11-25');
  });

  it('atalhos de 7, 30, 90 dias e Este mês existem; Limpar tira o período', () => {
    render(<PeriodoPlanilha atual={lerParametrosPlanilha({ de: '2026-11-01', ate: '2026-11-02' })} />);
    fireEvent.click(screen.getByRole('button', { name: /^Período/ }));
    const atalhos = within(screen.getByRole('group', { name: 'Atalhos de período' })).getAllByRole('button');
    expect(atalhos.map((a) => a.textContent)).toEqual(['7 dias', '30 dias', '90 dias', 'Este mês']);
    fireEvent.click(atalhos[1]);
    expect(empurrar).toHaveBeenCalledWith(expect.stringMatching(/^\/fluxo\?de=\d{4}-\d{2}-\d{2}&ate=\d{4}-\d{2}-\d{2}$/));
    fireEvent.click(screen.getByRole('button', { name: /^Período/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Limpar' }));
    expect(empurrar).toHaveBeenLastCalledWith('/fluxo');
  });

  it('setas movem o foco entre os dias, inclusive para o mês seguinte', () => {
    render(<PeriodoPlanilha atual={lerParametrosPlanilha({ de: '2026-11-29', ate: '2026-11-29' })} />);
    fireEvent.click(screen.getByRole('button', { name: /^Período/ }));
    const dia29 = screen.getByRole('button', { name: '29 de novembro de 2026' });
    dia29.focus();
    fireEvent.keyDown(dia29, { key: 'ArrowRight' });
    expect(document.activeElement?.getAttribute('aria-label')).toBe('30 de novembro de 2026');
    fireEvent.keyDown(document.activeElement as Element, { key: 'ArrowDown' });
    expect(screen.getByRole('table', { name: 'Calendário de dezembro de 2026' })).toBeTruthy();
    expect(document.activeElement?.getAttribute('aria-label')).toBe('7 de dezembro de 2026');
  });
});
