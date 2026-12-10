// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BotaoAlertas, resumirAlertas } from './BotaoAlertas';

const alerta = (id: string, tom: 'erro' | 'atencao', quantidade: number | null, href = `/fluxo/alertas#${id}`, detalhe: string | null = null) => ({
  id: id as never, titulo: `Alerta ${id}`, quantidade, detalhe, tom, href,
});

describe('(extra) BotaoAlertas: o botão "Alertas" do cabeçalho', () => {
  it('resumirAlertas soma as quantidades (alerta sem quantidade conta 1) e acha o urgente', () => {
    expect(resumirAlertas([])).toEqual({ total: 0, urgentes: 0, nivel: 'nenhum' });
    expect(resumirAlertas([alerta('a', 'atencao', 4), alerta('b', 'atencao', null)])).toEqual({ total: 5, urgentes: 0, nivel: 'atencao' });
    expect(resumirAlertas([alerta('a', 'atencao', 2), alerta('b', 'erro', 1)])).toEqual({ total: 3, urgentes: 1, nivel: 'erro' });
  });

  it('sem alerta: neutro, sem número', () => {
    render(<BotaoAlertas alertas={[]} />);
    const botao = screen.getByRole('button', { name: 'Alertas: nenhum' });
    expect(botao.className).toContain('text-texto-2');
    expect(botao.className).not.toMatch(/bg-(erro|atencao)-suave/);
    expect(botao.textContent).toBe('Alertas');
  });

  it('só amarelos: amarelo, com o total', () => {
    render(<BotaoAlertas alertas={[alerta('entregue_sem_leitura', 'atencao', 2), alerta('operadores_todas_empresas', 'atencao', 1)]} />);
    const botao = screen.getByRole('button', { name: 'Alertas: 3' });
    expect(botao.className).toContain('bg-atencao-suave');
    expect(botao.textContent).toContain('3');
  });

  it('com vermelho: vermelho, e o texto acessível diz que há urgente', () => {
    render(<BotaoAlertas alertas={[alerta('falhas', 'erro', 1), alerta('entregue_sem_leitura', 'atencao', 2)]} />);
    const botao = screen.getByRole('button', { name: 'Alertas: 3, 1 urgente' });
    expect(botao.className).toContain('bg-erro-suave');
    expect(botao.textContent).toContain('3');
  });

  it('abre a lista com os mesmos alertas, números e destinos; Esc fecha e devolve o foco ao botão', () => {
    render(
      <BotaoAlertas
        alertas={[
          alerta('falhas', 'erro', 2, '/configuracoes/falhas'),
          alerta('entregue_sem_leitura', 'atencao', 5),
          alerta('disco', 'atencao', null, '/configuracoes/conferencia', '92% em uso'),
        ]}
      />,
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    const botao = screen.getByRole('button', { name: /^Alertas: 8/ });
    fireEvent.click(botao);
    const painel = screen.getByRole('dialog', { name: 'Lista de alertas' });
    const links = screen.getAllByRole('link');
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '/configuracoes/falhas',
      '/fluxo/alertas#entregue_sem_leitura',
      '/configuracoes/conferencia',
      '/fluxo/alertas',
    ]);
    expect(links[0].textContent).toContain('Alerta falhas');
    expect(links[0].textContent).toContain('2');
    expect(links[2].textContent).toContain('92% em uso');
    expect(links.every((a) => /min-h-11/.test(a.className))).toBe(true);
    expect(painel.className).toContain('max-sm:inset-x-4');
    botao.focus();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(botao);
  });

  it('clicar fora fecha; sem alerta a lista avisa', () => {
    render(<BotaoAlertas alertas={[]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Alertas: nenhum' }));
    expect(screen.getByText('Nenhum alerta agora.')).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
