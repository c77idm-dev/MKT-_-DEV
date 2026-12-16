'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';

/** Consulta a cada 2 minutos, só com a aba visível (o servidor guarda o número por 60 s). */
export const INTERVALO_CONTADOR_MS = 120_000;

export function rotuloSuporte(naoLidas: number): string {
  if (naoLidas <= 0) return 'Suporte';
  return naoLidas === 1 ? 'Suporte, 1 resposta nova' : `Suporte, ${naoLidas} respostas novas`;
}

/**
 * (extra, E39) Botão "Suporte" do cabeçalho: leva a `/suporte` e mostra quantas respostas novas existem. Erro, 403 (sem
 * conta do Bitbrain) ou 429: fica sem número e sem mensagem; o detalhe aparece na própria `/suporte`.
 */
/** Fora do suporte, a tela atual vai junto (spec E39, 6.1: "a tela de origem vai sozinha"). */
export function destinoSuporte(caminho: string | null): string {
  if (!caminho || caminho === '/suporte' || caminho.startsWith('/suporte/')) return '/suporte';
  return `/suporte?de=${encodeURIComponent(caminho)}`;
}

export function BotaoSuporte() {
  const caminho = usePathname();
  const [naoLidas, setNaoLidas] = useState(0);

  useEffect(() => {
    let vivo = true;
    async function consultar() {
      try {
        const r = await fetch('/api/suporte/pedidos?so=contador', { cache: 'no-store', headers: { accept: 'application/json' } });
        if (!r.ok) return;
        const corpo = (await r.json()) as { naoLidas?: unknown };
        if (vivo && typeof corpo.naoLidas === 'number') setNaoLidas(corpo.naoLidas);
      } catch {
        // sem rede ou suporte fora do ar: o botão continua, sem número
      }
    }
    void consultar();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void consultar();
    }, INTERVALO_CONTADOR_MS);
    return () => {
      vivo = false;
      clearInterval(timer);
    };
    // Consulta de novo ao trocar de tela: depois de ler uma resposta, o número cai sem esperar 2 minutos.
  }, [caminho]);

  return (
    <Link
      href={destinoSuporte(caminho)}
      aria-label={rotuloSuporte(naoLidas)}
      // No celular (360 px) só o ícone e um padding menor: o cabeçalho já tem Alertas, a pílula da empresa e o Sair.
      className="inline-flex min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-1.5 text-sm font-semibold text-texto-2 sm:px-3 md:hover:bg-fundo"
    >
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
        <path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z" />
      </svg>
      <span className="max-sm:sr-only">Suporte</span>
      {naoLidas > 0 && <span className="rounded-full bg-acao px-1.5 font-mono text-xs text-sobre-acao">{naoLidas}</span>}
    </Link>
  );
}
