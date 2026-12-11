'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

function segundosDesde(iso: string): number {
  const ms = Date.now() - new Date(iso).getTime();
  return Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 1000)) : 0;
}

function rotulo(segundos: number): string {
  if (segundos < 60) return `atualizado há ${segundos} s`;
  return `atualizado há ${Math.floor(segundos / 60)} min`;
}

function campoEmFoco(): boolean {
  const ativo = document.activeElement;
  if (!ativo) return false;
  const tag = ativo.tagName;
  return tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
}

/**
 * Faz a página (renderizada no servidor) se atualizar sozinha, só com a aba visível
 * e sem ninguém digitando. `geradoEm` é o instante em que o servidor montou a página.
 */
export function AtualizarSozinho({ geradoEm, intervaloMs = 20000 }: { geradoEm: string; intervaloMs?: number }) {
  const router = useRouter();
  // Atualização periódica: só com a aba visível e sem campo em foco; ao voltar para a aba, atualiza na hora.
  useEffect(() => {
    const intervalo = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !campoEmFoco()) router.refresh();
    }, intervaloMs);
    const aoMudarVisibilidade = () => {
      if (document.visibilityState === 'visible') router.refresh();
    };
    document.addEventListener('visibilitychange', aoMudarVisibilidade);
    return () => {
      window.clearInterval(intervalo);
      document.removeEventListener('visibilitychange', aoMudarVisibilidade);
    };
  }, [router, intervaloMs]);

  // `key` reinicia a contagem quando o servidor manda um novo `geradoEm`.
  return <Contador key={geradoEm} geradoEm={geradoEm} />;
}

function Contador({ geradoEm }: { geradoEm: string }) {
  const [segundos, setSegundos] = useState(() => segundosDesde(geradoEm));
  useEffect(() => {
    const relogio = window.setInterval(() => setSegundos(segundosDesde(geradoEm)), 1000);
    return () => window.clearInterval(relogio);
  }, [geradoEm]);
  return <span className="text-xs text-slate-500" suppressHydrationWarning>{rotulo(segundos)}</span>;
}
