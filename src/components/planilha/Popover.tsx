'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

/**
 * (extra, E33) Botão que abre um painel solto logo abaixo (calendário do Período, painel de Filtros). Esc fecha e devolve
 * o foco ao botão; um toque fora também fecha. O painel é `role="dialog"` sem prender o foco (o Tab segue para o resto da
 * página); o botão avisa com `aria-expanded`.
 */
export function Popover({
  rotulo,
  rotuloDoPainel,
  ativo = false,
  alinhar = 'esquerda',
  children,
}: {
  rotulo: ReactNode;
  rotuloDoPainel: string;
  /** Destaca o botão quando há algo escolhido dentro. */
  ativo?: boolean;
  alinhar?: 'esquerda' | 'direita';
  children: (fechar: () => void) => ReactNode;
}) {
  const [aberto, setAberto] = useState(false);
  const raiz = useRef<HTMLDivElement>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const idPainel = useId();

  useEffect(() => {
    if (!aberto) return;
    function fora(e: PointerEvent) {
      if (raiz.current && !raiz.current.contains(e.target as Node)) setAberto(false);
    }
    function tecla(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setAberto(false);
        botao.current?.focus();
      }
    }
    document.addEventListener('pointerdown', fora);
    document.addEventListener('keydown', tecla);
    return () => {
      document.removeEventListener('pointerdown', fora);
      document.removeEventListener('keydown', tecla);
    };
  }, [aberto]);

  return (
    <div ref={raiz} className="relative min-w-0">
      <button
        ref={botao}
        type="button"
        aria-expanded={aberto}
        aria-controls={aberto ? idPainel : undefined}
        aria-haspopup="dialog"
        onClick={() => setAberto((a) => !a)}
        className={`inline-flex min-h-11 max-w-full items-center gap-2 rounded-lg border px-3 text-sm font-semibold hover:bg-fundo ${
          ativo ? 'border-destaque bg-destaque-suave text-destaque' : 'border-borda-campo bg-superficie text-texto'
        }`}
      >
        {rotulo}
      </button>
      {aberto && (
        <div
          id={idPainel}
          role="dialog"
          aria-label={rotuloDoPainel}
          className={`absolute top-full z-30 mt-2 rounded-xl border border-borda bg-superficie p-4 shadow-lg ${alinhar === 'direita' ? 'right-0' : 'left-0'}`}
        >
          {children(() => setAberto(false))}
        </div>
      )}
    </div>
  );
}
