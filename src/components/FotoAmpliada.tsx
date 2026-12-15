'use client';

import { useRef, useState, type MouseEvent, type ReactNode } from 'react';

/**
 * (extra, 14/12) A foto abre ampliada numa janela por cima da tela, como no Bitbrain, em vez de abrir outra aba: é para ver
 * rápido e voltar. O link continua um link de verdade (`href`): Ctrl+clique, clique do meio e "abrir em nova aba" seguem
 * funcionando, e sem JavaScript a foto abre na aba nova como antes.
 *
 * Modal nativo (`showModal`): prende o foco, fecha com Esc, com o botão e com o toque no fundo. A imagem grande só é pedida
 * quando a janela abre (o link é temporário, de 10 minutos).
 */
export function FotoAmpliada({
  url,
  titulo,
  rotulo,
  className,
  children,
}: {
  url: string;
  /** O nome da foto no topo da janela ("Foto 3 · Unidade 1"). */
  titulo: string;
  /** O `aria-label` do link, quando a miniatura não tem texto próprio. */
  rotulo?: string;
  className?: string;
  /** A miniatura. */
  children: ReactNode;
}) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const [aberta, setAberta] = useState(false);

  function abrir(e: MouseEvent<HTMLAnchorElement>) {
    // Com tecla de atalho (ou outro botão) a pessoa pediu a aba nova: o navegador faz o que ela pediu.
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    setAberta(true);
    dialogo.current?.showModal();
  }

  return (
    <>
      <a href={url} target="_blank" rel="noopener noreferrer" className={className} aria-label={rotulo} aria-haspopup="dialog" onClick={abrir}>
        {children}
      </a>
      <dialog
        ref={dialogo}
        aria-label={titulo}
        onClose={() => setAberta(false)}
        // O clique no fundo (::backdrop) chega com o próprio <dialog> como alvo: o conteúdo ocupa a caixa inteira.
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
        className="m-auto max-h-[94dvh] w-[min(96vw,960px)] max-w-none overflow-hidden rounded-2xl bg-superficie p-0 text-texto shadow-xl backdrop:bg-texto/70 starting:opacity-0 motion-safe:transition-opacity motion-safe:duration-150"
      >
        <div className="flex max-h-[94dvh] flex-col">
          <div className="flex items-center justify-between gap-2 border-b border-borda px-3 py-1">
            <span className="text-[15px] font-semibold [overflow-wrap:anywhere]">{titulo}</span>
            <button
              type="button"
              onClick={() => dialogo.current?.close()}
              aria-label="Fechar a foto"
              className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-2xl leading-none text-texto-2 hover:bg-fundo"
            >
              ×
            </button>
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center bg-fundo p-2">
            {/* eslint-disable-next-line @next/next/no-img-element -- link temporário de 10 min: não passa pelo otimizador */}
            {aberta && <img src={url} alt={titulo} className="max-h-[calc(94dvh-7rem)] max-w-full rounded-lg object-contain" />}
          </div>
          <div className="flex justify-end border-t border-borda px-3 py-1">
            <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-sm font-semibold text-destaque underline">
              Abrir em outra aba
            </a>
          </div>
        </div>
      </dialog>
    </>
  );
}
