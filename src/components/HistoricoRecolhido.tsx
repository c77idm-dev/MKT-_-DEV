import type { ReactNode } from 'react';
import { CARTAO } from './estilos';

type Props = {
  /** id do título (o `aria-labelledby` da região). */
  idTitulo: string;
  titulo: string;
  /** Quantos registros há; aparece no resumo, "Histórico desta devolução (5)". */
  total: number;
  testId?: string;
  children: ReactNode;
};

/**
 * (extra, 08/12) Histórico recolhido: "deixe escondido pois ocupa muito a tela e polui". A região continua com o título
 * (o h2 fica no resumo e dá o nome da região), mas a lista só aparece ao tocar no resumo. `<details>` nativo, como o
 * "Corrigir (Gestor)": abre e fecha pelo teclado e pelo leitor de tela sem JavaScript.
 */
export function HistoricoRecolhido({ idTitulo, titulo, total, testId, children }: Props) {
  return (
    <section aria-labelledby={idTitulo} className={CARTAO} data-testid={testId}>
      <details className="group">
        {/* A seta mostra que o bloco abre (o display flex tira o marcador padrão; no Safari, o -webkit-details-marker). */}
        <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden">
          <h2 id={idTitulo} className="text-base font-bold">
            {titulo} ({total})
          </h2>
          <svg
            aria-hidden="true"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="size-5 shrink-0 text-texto-2 transition-transform group-open:rotate-180"
          >
            <path d="M6 9l6 6 6-6" />
          </svg>
        </summary>
        <div className="mt-3">{children}</div>
      </details>
    </section>
  );
}
