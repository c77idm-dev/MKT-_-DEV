'use client';

import { useEffect } from 'react';

/**
 * (revisão da E29) O aviso "DEV-… conferida." vem pela URL (`?conferida=`). Depois de mostrado, ele sai da URL (pela
 * History API, que o Next integra ao roteador, sem recarregar): a próxima atualização da Bancada (cada chegada revalida
 * a página) já vem sem ele, e ele não fica na tela o ciclo seguinte inteiro, misturado ao cartão verde da chegada.
 */
export function TirarConferidaDaUrl() {
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('conferida')) return;
    url.searchParams.delete('conferida');
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);
  return null;
}
