import Link from 'next/link';
import type { Visao } from '@/modules/planilha/parametros';

const ABA = 'inline-flex min-h-11 items-center rounded-lg px-4 text-sm font-semibold';

/** (extra, E33) "Quadro | Planilha" (só no computador): a Planilha é a visão padrão; o Quadro é `?visao=quadro`. */
export function AbasVisao({ visao }: { visao: Visao }) {
  return (
    <nav aria-label="Visão do fluxo" className="hidden items-center gap-1 rounded-xl border border-borda bg-superficie p-1 md:inline-flex">
      <Link
        href="/fluxo?visao=quadro"
        aria-current={visao === 'quadro' ? 'page' : undefined}
        className={`${ABA} ${visao === 'quadro' ? 'bg-acao text-sobre-acao' : 'hover:bg-fundo'}`}
      >
        Quadro
      </Link>
      <Link
        href="/fluxo"
        aria-current={visao === 'planilha' ? 'page' : undefined}
        className={`${ABA} ${visao === 'planilha' ? 'bg-acao text-sobre-acao' : 'hover:bg-fundo'}`}
      >
        Planilha
      </Link>
    </nav>
  );
}
