// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PainelFotosItem } from './PainelFotosItem';

/**
 * (extra, E35, revisão da integração) O painel das fotos do item: o foco vai ao título ao abrir e não volta para lá a cada
 * render do pai (o pai passa um `aoFechar` novo a cada render); Tab fica dentro do painel; ao fechar, o foco volta a quem
 * abriu; a página de trás não rola enquanto ele está aberto.
 */
afterEach(cleanup);

function painel(aoFechar: () => void) {
  return (
    <PainelFotosItem
      rotulo="Item 1 (SKU 123)"
      descricao="Fone"
      estadoDe={() => ({ tipo: 'vazio' })}
      tiradas={0}
      baixaResolucao={new Set()}
      semDefeito={null}
      aviso={null}
      desabilitado={false}
      aoEscolher={vi.fn()}
      aoTentarDeNovo={vi.fn()}
      aoFechar={aoFechar}
      video={{ estado: { tipo: 'vazio' }, exigido: true, aoEscolher: vi.fn() }}
    />
  );
}

describe('PainelFotosItem', () => {
  it('o foco vai ao título ao abrir e fica onde o Operador estava quando o pai re-renderiza', () => {
    const { rerender } = render(painel(() => undefined));
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Fotos do item 1 (SKU 123)' }));
    const voltar = screen.getByRole('button', { name: 'Voltar aos itens' });
    voltar.focus();
    rerender(painel(() => undefined));
    rerender(painel(() => undefined));
    expect(document.activeElement).toBe(voltar);
  });

  it('Esc chama o "aoFechar" mais novo; Tab no último volta ao primeiro do painel', () => {
    const primeiro = vi.fn();
    const novo = vi.fn();
    const { rerender } = render(painel(primeiro));
    rerender(painel(novo));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(novo).toHaveBeenCalledTimes(1);
    expect(primeiro).not.toHaveBeenCalled();
    const dialogo = screen.getByRole('dialog');
    const voltar = screen.getByRole('button', { name: 'Voltar aos itens' });
    voltar.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(dialogo.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(voltar);
  });

  it('ao fechar, o foco volta a quem abriu e a página de trás volta a rolar', () => {
    const abrir = document.createElement('button');
    abrir.textContent = 'Fotografar';
    document.body.appendChild(abrir);
    abrir.focus();
    const { unmount } = render(painel(() => undefined));
    expect(document.body.style.overflow).toBe('hidden');
    unmount();
    expect(document.activeElement).toBe(abrir);
    expect(document.body.style.overflow).toBe('');
    abrir.remove();
  });
});
