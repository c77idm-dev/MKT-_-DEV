// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it } from 'vitest';
import { FotoAmpliada } from './FotoAmpliada';

// O jsdom não implementa o modal nativo: o mínimo para abrir e fechar (o navegador real é testado no e2e).
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

const URL_FOTO = 'https://exemplo.test/foto-3.jpg';

function montar() {
  render(
    <FotoAmpliada url={URL_FOTO} titulo="Foto 3 · Unidade 1" rotulo="Ampliar a Foto 3">
      <span>miniatura</span>
    </FotoAmpliada>,
  );
  const link = screen.getByRole('link', { name: 'Ampliar a Foto 3' });
  // Fechado, o <dialog> fica fora da árvore de papéis: o elemento é achado direto.
  const dialogo = document.querySelector('dialog') as HTMLDialogElement;
  return { link, dialogo };
}

describe('FotoAmpliada (extra)', () => {
  it('o clique abre a foto na janela, sem sair da tela, e a imagem grande só é pedida ao abrir', () => {
    const { link, dialogo } = montar();
    expect(dialogo.open).toBe(false);
    expect(dialogo.querySelector('img')).toBeNull();
    const seguiu = fireEvent.click(link);
    expect(seguiu).toBe(false);
    expect(dialogo.open).toBe(true);
    expect(dialogo.getAttribute('aria-label')).toBe('Foto 3 · Unidade 1');
    expect(dialogo.querySelector('img')?.getAttribute('src')).toBe(URL_FOTO);
  });

  it('fecha pelo botão e pelo toque no fundo; tocar na foto não fecha', () => {
    const { link, dialogo } = montar();
    fireEvent.click(link);
    fireEvent.click(dialogo.querySelector('img')!);
    expect(dialogo.open).toBe(true);
    fireEvent.click(dialogo.querySelector('button[aria-label="Fechar a foto"]')!);
    expect(dialogo.open).toBe(false);
    expect(dialogo.querySelector('img')).toBeNull();
    fireEvent.click(link);
    expect(dialogo.open).toBe(true);
    fireEvent.click(dialogo);
    expect(dialogo.open).toBe(false);
  });

  it('continua um link de verdade: Ctrl+clique e clique do meio deixam o navegador abrir a aba nova', () => {
    const { link, dialogo } = montar();
    expect(link.getAttribute('href')).toBe(URL_FOTO);
    expect(link.getAttribute('target')).toBe('_blank');
    expect(fireEvent.click(link, { ctrlKey: true })).toBe(true);
    expect(fireEvent.click(link, { button: 1 })).toBe(true);
    expect(dialogo.open).toBe(false);
  });

  it('a janela tem o link "Abrir em outra aba" para quem quer a foto inteira', () => {
    const { link, dialogo } = montar();
    fireEvent.click(link);
    const outra = [...dialogo.querySelectorAll('a')].find((a) => a.textContent === 'Abrir em outra aba');
    expect(outra?.getAttribute('href')).toBe(URL_FOTO);
    expect(outra?.getAttribute('target')).toBe('_blank');
  });
});
