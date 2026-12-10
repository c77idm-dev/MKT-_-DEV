import Link from 'next/link';
import type { Empresa } from '@/modules/empresas/tipos';

/**
 * (extra, E34) As abas de empresa da Bancada (protótipo aprovado, quadro "Bancada por empresa"): uma por empresa que a pessoa
 * acessa, com o contador do que espera por ela ali ("Empresa A · 7"). Cada aba é um link `?empresa=` (contrato §3.1): a
 * página escolhe a empresa pela URL, sem mexer na preferência gravada. Com uma empresa só, não aparece.
 */
export function AbasEmpresa({ empresas, ativaId, contagem }: { empresas: Empresa[]; ativaId: string; contagem: Record<string, number> }) {
  if (empresas.length < 2) return null;
  return (
    <nav aria-label="Empresa" className="grid grid-cols-2 gap-1.5 rounded-xl border border-borda bg-superficie p-1">
      {empresas.map((e) => {
        const ativa = e.id === ativaId;
        const n = contagem[e.id] ?? 0;
        return (
          <Link
            key={e.id}
            href={`/bancada?empresa=${e.id}`}
            aria-current={ativa ? 'page' : undefined}
            className={`flex min-h-12 items-center justify-center gap-1 rounded-lg px-2 text-center text-[15px] font-semibold ${
              ativa ? 'bg-acao text-sobre-acao' : 'text-texto hover:bg-fundo'
            }`}
          >
            <span className="min-w-0 break-words">{e.nome}</span>
            <span className={`font-normal ${ativa ? 'text-white' : 'text-texto-2'}`}>
              {`· ${n}`}
              <span className="sr-only">{n === 1 ? ' pendência' : ' pendências'}</span>
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
