'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';

const ITEM = 'flex min-h-10 w-full items-center px-3 text-left text-sm font-medium hover:bg-fundo focus-visible:bg-fundo';

/**
 * (extra, E33) Menu ⋮ de uma linha da planilha: Abrir; e, só para quem pode corrigir (o Gestor), Corrigir e Apagar. Corrigir e
 * Apagar não são refeitos aqui: levam ao bloco "Corrigir (Gestor)" do detalhe (E29), que já confirma e registra no histórico.
 * O menu é fixo na tela (não é cortado pela rolagem lateral da tabela) e fecha com Esc, toque fora, rolagem ou mudança de tamanho.
 */
export function MenuLinha({ codigo, href, podeCorrigir }: { codigo: string; href: string; podeCorrigir: boolean }) {
  const [posicao, setPosicao] = useState<{ top: number; right: number } | null>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const aberto = posicao !== null;

  useEffect(() => {
    if (!aberto) return;
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const fechar = () => setPosicao(null);
    function fora(e: PointerEvent) {
      if (!menu.current?.contains(e.target as Node) && !botao.current?.contains(e.target as Node)) fechar();
    }
    document.addEventListener('pointerdown', fora);
    window.addEventListener('scroll', fechar, true);
    window.addEventListener('resize', fechar);
    return () => {
      document.removeEventListener('pointerdown', fora);
      window.removeEventListener('scroll', fechar, true);
      window.removeEventListener('resize', fechar);
    };
  }, [aberto]);

  function abrir() {
    const r = botao.current?.getBoundingClientRect();
    if (!r) return;
    setPosicao({ top: r.bottom + 4, right: window.innerWidth - r.right });
  }

  function teclas(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      setPosicao(null);
      botao.current?.focus();
      return;
    }
    const itens = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const i = itens.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown') itens[(i + 1) % itens.length]?.focus();
    else if (e.key === 'ArrowUp') itens[(i - 1 + itens.length) % itens.length]?.focus();
    else if (e.key === 'Tab') setPosicao(null);
    else return;
    if (e.key !== 'Tab') e.preventDefault();
  }

  return (
    <>
      <button
        ref={botao}
        type="button"
        aria-label={`Ações de ${codigo}`}
        aria-haspopup="menu"
        aria-expanded={aberto}
        onClick={() => (aberto ? setPosicao(null) : abrir())}
        className="inline-flex size-11 items-center justify-center rounded-lg text-texto-2 hover:bg-fundo"
      >
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
          <circle cx="12" cy="5" r="1.8" />
          <circle cx="12" cy="12" r="1.8" />
          <circle cx="12" cy="19" r="1.8" />
        </svg>
      </button>
      {aberto && (
        <div
          ref={menu}
          role="menu"
          aria-label={`Ações de ${codigo}`}
          onKeyDown={teclas}
          style={{ position: 'fixed', top: posicao.top, right: posicao.right }}
          className="z-40 w-44 overflow-hidden rounded-xl border border-borda bg-superficie py-1 shadow-lg"
        >
          <Link role="menuitem" href={href} className={ITEM}>
            Abrir
          </Link>
          {podeCorrigir && (
            <>
              <Link role="menuitem" href={`${href}#corrigir`} className={ITEM}>
                Corrigir
              </Link>
              <Link role="menuitem" href={`${href}#corrigir`} className={`${ITEM} text-erro`}>
                Apagar
              </Link>
            </>
          )}
        </div>
      )}
    </>
  );
}
