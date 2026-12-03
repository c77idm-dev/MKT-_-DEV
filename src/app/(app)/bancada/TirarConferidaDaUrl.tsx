'use client';

import { useEffect } from 'react';

/**
 * (revisão da E29) O aviso "DEV-… conferida." vem pela URL (`?conferida=`). Depois de mostrado, ele sai da URL (pela
 * History API, que o Next integra ao roteador, sem recarregar): a próxima atualização da Bancada (cada chegada revalida
 * a página) já vem sem ele, e ele não fica na tela o ciclo seguinte inteiro, misturado ao cartão verde da chegada.
 */
/** (extra, E34) Os avisos do fluxo novo também: "enviada ao Gestor" e "guardada no estoque". */
const AVISOS_DA_URL = ['conferida', 'enviada', 'guardada'];

export function TirarConferidaDaUrl() {
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!AVISOS_DA_URL.some((p) => url.searchParams.has(p))) return;
    for (const p of AVISOS_DA_URL) url.searchParams.delete(p);
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);
  return null;
}
