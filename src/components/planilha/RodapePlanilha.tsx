import Link from 'next/link';
import { POR_PAGINA_OPCOES } from '@/modules/planilha/dominio';
import { paginasVisiveis, textoDaFaixa } from '@/modules/planilha/paginacao';
import { urlPlanilha, type ParametrosPlanilha } from '@/modules/planilha/parametros';

const BOTAO = 'inline-flex size-11 items-center justify-center rounded-full border text-sm font-semibold';
const BOTAO_PILULA = 'inline-flex min-h-11 min-w-11 items-center justify-center rounded-full border px-3 text-sm font-semibold';

/** "1-15 de N registros", itens por página (15, 30 ou 50) e a paginação, tudo por link (a página vem da URL e do servidor). */
export function RodapePlanilha({
  atual,
  pagina,
  totalPaginas,
  total,
}: {
  atual: ParametrosPlanilha;
  pagina: number;
  totalPaginas: number;
  total: number;
}) {
  const por = atual.porPagina;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
      <p aria-live="polite" className="font-medium text-texto-2">
        {textoDaFaixa(pagina, por, total)}
      </p>
      <div className="flex flex-wrap items-center gap-4">
        <div role="group" aria-label="Itens por página" className="flex items-center gap-1">
          <span className="sr-only">Itens por página</span>
          {POR_PAGINA_OPCOES.map((n) => (
            <Link
              key={n}
              href={urlPlanilha(atual, { porPagina: n })}
              aria-current={n === por ? 'true' : undefined}
              className={`${BOTAO_PILULA} ${n === por ? 'border-destaque bg-destaque text-white' : 'border-borda-campo bg-superficie hover:bg-fundo'}`}
            >
              {n}
            </Link>
          ))}
          <span aria-hidden="true" className="ml-1 text-texto-2">
            / página
          </span>
        </div>
        {totalPaginas > 1 && (
          <nav aria-label="Páginas" className="flex items-center gap-1">
            {pagina > 1 ? (
              <Link
                href={urlPlanilha(atual, { pagina: pagina - 1 })}
                rel="prev"
                className={`${BOTAO} border-borda-campo bg-superficie hover:bg-fundo`}
              >
                <span aria-hidden="true">‹</span>
                <span className="sr-only">Anterior</span>
              </Link>
            ) : (
              <span aria-disabled="true" className={`${BOTAO} border-borda text-texto-2 opacity-60`}>
                <span aria-hidden="true">‹</span>
                <span className="sr-only">Anterior</span>
              </span>
            )}
            {paginasVisiveis(pagina, totalPaginas).map((p, i) =>
              p === null ? (
                <span key={`salto-${i}`} aria-hidden="true" className="px-1 text-texto-2">
                  …
                </span>
              ) : (
                <Link
                  key={p}
                  href={urlPlanilha(atual, { pagina: p })}
                  aria-label={`Página ${p}`}
                  aria-current={p === pagina ? 'page' : undefined}
                  className={`${BOTAO} ${p === pagina ? 'border-destaque bg-destaque text-white' : 'border-borda-campo bg-superficie hover:bg-fundo'}`}
                >
                  {p}
                </Link>
              ),
            )}
            {pagina < totalPaginas ? (
              <Link
                href={urlPlanilha(atual, { pagina: pagina + 1 })}
                rel="next"
                className={`${BOTAO} border-borda-campo bg-superficie hover:bg-fundo`}
              >
                <span aria-hidden="true">›</span>
                <span className="sr-only">Próxima</span>
              </Link>
            ) : (
              <span aria-disabled="true" className={`${BOTAO} border-borda text-texto-2 opacity-60`}>
                <span aria-hidden="true">›</span>
                <span className="sr-only">Próxima</span>
              </span>
            )}
          </nav>
        )}
      </div>
    </div>
  );
}
