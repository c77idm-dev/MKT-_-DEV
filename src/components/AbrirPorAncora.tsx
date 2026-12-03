'use client';

import { useEffect } from 'react';

/**
 * (extra, E33) Quem chega ao detalhe por "Corrigir" ou "Apagar" da Planilha (`...#corrigir`) encontra o bloco recolhido
 * "Corrigir (Gestor)" já aberto e à vista. Só abre o `<details>` cujo id é o da âncora; não renderiza nada.
 */
export function AbrirPorAncora() {
  useEffect(() => {
    function abrir() {
      let id: string;
      try {
        id = decodeURIComponent(window.location.hash.slice(1));
      } catch {
        return; // Âncora mal codificada (ex.: "#%E0"): ignora.
      }
      if (!id) return;
      const alvo = document.getElementById(id);
      if (alvo instanceof HTMLDetailsElement) {
        alvo.open = true;
        alvo.scrollIntoView({ block: 'start' });
      }
    }
    abrir();
    window.addEventListener('hashchange', abrir);
    return () => window.removeEventListener('hashchange', abrir);
  }, []);
  return null;
}
