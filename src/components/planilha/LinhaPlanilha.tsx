'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { MenuLinha } from './MenuLinha';

export type DadosLinha = {
  codigo: string;
  href: string;
  data: string;
  tipo: string;
  canal: string;
  nf: string;
  sku: string;
  quantidade: number;
  etapa: string;
  situacao: string;
  /** O primeiro SKU e quantos mais a linha tem (o texto junto fica em `sku`). */
  skuPrimeiro: string | null;
  skuExtras: number;
  /** (extra) Nome do produto do SKU mostrado; null = sem nome (a célula mostra "—"). */
  produto: string | null;
  cor: CorPonto;
};

export type CorPonto = 'atencao' | 'info' | 'bom' | 'erro' | 'neutro';
const PONTO: Record<CorPonto, string> = {
  atencao: 'bg-atencao',
  info: 'bg-info',
  bom: 'bg-bom',
  erro: 'bg-erro',
  neutro: 'bg-texto-2',
};

const TD = 'whitespace-nowrap px-2 py-3';

/** Uma linha da planilha. O clique em qualquer lugar da linha abre o detalhe; o link da Ref e o menu ⋮ servem ao teclado. */
export function LinhaPlanilha({ linha, podeCorrigir }: { linha: DadosLinha; podeCorrigir: boolean }) {
  const router = useRouter();
  return (
    <tr
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('a, button, [role="menu"]')) return;
        router.push(linha.href);
      }}
      className="cursor-pointer border-b border-borda last:border-b-0 hover:bg-fundo"
    >
      <th scope="row" className={`${TD} text-left text-[13px] font-bold`}>
        <Link href={linha.href} className="font-bold text-texto underline-offset-2 hover:text-destaque hover:underline">
          {linha.codigo}
        </Link>
      </th>
      <td className={`${TD} tabular-nums`}>{linha.data}</td>
      <td className={TD}>{linha.tipo}</td>
      <td className={TD}>{linha.canal}</td>
      <td className={`${TD} font-mono text-[13px]`}>{linha.nf}</td>
      <td className={TD}>
        {linha.skuPrimeiro ? (
          <span className="inline-flex items-center gap-1">
            <span className="rounded-full bg-info-suave px-2.5 py-0.5 font-mono text-xs font-semibold text-info">{linha.skuPrimeiro}</span>
            {linha.skuExtras > 0 && (
              <>
                {' '}
                <span className="rounded-full bg-fundo px-2 py-0.5 text-xs font-semibold text-texto-2">+{linha.skuExtras}</span>
              </>
            )}
          </span>
        ) : (
          linha.sku
        )}
      </td>
      <td className="max-w-[16rem] truncate px-2 py-3" title={linha.produto ?? undefined}>
        {linha.produto ?? '—'}
      </td>
      <td className={`${TD} text-right tabular-nums`}>{linha.quantidade}</td>
      <td className={`${TD} text-center`}>{linha.etapa}</td>
      <td className={TD}>
        <span className="inline-flex items-center gap-2 font-medium">
          <span aria-hidden="true" className={`size-2.5 rounded-full ${PONTO[linha.cor]}`} />
          {linha.situacao}
        </span>
      </td>
      <td className="px-1 py-1 text-right">
        <MenuLinha codigo={linha.codigo} href={linha.href} podeCorrigir={podeCorrigir} />
      </td>
    </tr>
  );
}
