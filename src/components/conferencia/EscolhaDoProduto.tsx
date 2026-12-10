'use client';

import { useEffect, useRef } from 'react';
import { ALERTA_ATENCAO, BOTAO_SECUNDARIO } from '@/components/estilos';
import type { ProdutoCandidato } from '@/modules/catalogo/codigo-lido';

/** (extra) A dica dos campos de bipar: aceitam o EAN ou o SKU. */
export const DICA_EAN_OU_SKU = 'Bipe o EAN ou digite o SKU';

/**
 * (extra) Bipar pelo EAN ou pelo SKU: o SKU lido casa com mais de um produto, então a pessoa escolhe (nunca escolhemos
 * sozinhos). Cada produto é um botão de 44 px com nome, SKU e EAN; "Cancelar" volta ao campo sem conferir nada. O servidor
 * confere de novo que o produto tocado está entre os candidatos do código lido.
 */
export function EscolhaDoProduto({
  codigo,
  candidatos,
  aoEscolher,
  aoCancelar,
  ocupado = false,
}: {
  codigo: string;
  candidatos: ProdutoCandidato[];
  aoEscolher: (produtoId: string) => void;
  aoCancelar: () => void;
  ocupado?: boolean;
}) {
  const titulo = useRef<HTMLParagraphElement>(null);
  // A lista aparece no lugar do resultado: o foco vai para ela (leitor de tela e teclado) e a tela rola até ela.
  useEffect(() => {
    titulo.current?.focus();
    titulo.current?.scrollIntoView?.({ block: 'center' });
  }, []);
  return (
    <div role="group" aria-labelledby="escolha-produto-titulo" data-testid="escolha-do-produto" className={`${ALERTA_ATENCAO} flex flex-col gap-2`}>
      <p id="escolha-produto-titulo" ref={titulo} tabIndex={-1} className="text-[15px] font-semibold outline-none">
        O SKU <span className="break-all font-mono">{codigo}</span> serve para mais de um produto. Toque no que está na sua mão.
      </p>
      <ul className="flex flex-col gap-2">
        {candidatos.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              disabled={ocupado}
              onClick={() => aoEscolher(c.id)}
              className="flex min-h-11 w-full flex-col items-start gap-0.5 rounded-lg border border-borda-campo bg-superficie px-3 py-2 text-left text-texto hover:bg-fundo disabled:opacity-60"
            >
              <span className="break-words text-[15px] font-semibold">{c.descricao}</span>
              <span className="break-all font-mono text-[13px] font-normal text-texto-2">
                SKU {c.sku} · {c.ean ? `EAN ${c.ean}` : 'sem EAN'}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <button type="button" disabled={ocupado} onClick={aoCancelar} className={BOTAO_SECUNDARIO}>
        Cancelar
      </button>
    </div>
  );
}
