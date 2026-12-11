import Link from 'next/link';

type Props = { empresas: { id: string; nome: string }[]; atual: string | null; busca: string };

/**
 * (extra, catálogo do ML por empresa) Filtro "Empresa" de Cadastros › Produtos: "Todas" e uma por empresa com anúncio, em chips
 * de 44 px que quebram de linha (sem rolagem lateral no celular). Mantém a busca e volta à 1ª página.
 */
export function FiltroEmpresa({ empresas, atual, busca }: Props) {
  if (empresas.length === 0) return null;
  const href = (empresaId: string | null) => {
    const q = new URLSearchParams({ ...(busca ? { busca } : {}), ...(empresaId ? { empresa: empresaId } : {}) }).toString();
    return q ? `/cadastros/produtos?${q}` : '/cadastros/produtos';
  };
  const itens = [{ id: null, nome: 'Todas' }, ...empresas];
  return (
    <nav aria-label="Empresa" className="flex flex-wrap items-center gap-2">
      <span className="text-[13px] font-semibold text-texto-2">Empresa</span>
      {itens.map((e) => {
        const ativo = (e.id ?? null) === atual;
        return (
          <Link
            key={e.id ?? 'todas'}
            href={href(e.id)}
            aria-current={ativo ? 'true' : undefined}
            className={`inline-flex min-h-11 items-center rounded-full border px-4 text-sm ${
              ativo ? 'border-destaque bg-destaque-suave font-semibold text-destaque' : 'border-borda-campo bg-superficie font-medium text-texto-2'
            }`}
          >
            {e.nome}
          </Link>
        );
      })}
    </nav>
  );
}
