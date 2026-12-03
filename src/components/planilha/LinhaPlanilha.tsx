'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Selo } from '../Selo';
import type { TomSelo } from '@/modules/devolucoes/selos';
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
  tom: TomSelo;
};

const TD = 'whitespace-nowrap px-3 py-2';

/** Uma linha da planilha. O clique em qualquer lugar da linha abre o detalhe; o link da Ref e o menu ⋮ servem ao teclado. */
export function LinhaPlanilha({ linha, podeCorrigir }: { linha: DadosLinha; podeCorrigir: boolean }) {
  const router = useRouter();
  return (
    <tr
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('a, button, [role="menu"]')) return;
        router.push(linha.href);
      }}
      className="cursor-pointer border-b border-borda hover:bg-destaque-suave/60"
    >
      <th scope="row" className={`${TD} text-left font-mono text-[13px] font-semibold`}>
        <Link href={linha.href} className="text-destaque underline-offset-2 hover:underline">
          {linha.codigo}
        </Link>
      </th>
      <td className={`${TD} tabular-nums`}>{linha.data}</td>
      <td className={TD}>{linha.tipo}</td>
      <td className={TD}>{linha.canal}</td>
      <td className={`${TD} tabular-nums`}>{linha.nf}</td>
      <td className={`${TD} font-mono text-[13px]`}>{linha.sku}</td>
      <td className={`${TD} text-right tabular-nums`}>{linha.quantidade}</td>
      <td className={`${TD} text-center`}>{linha.etapa}</td>
      <td className={TD}>
        <Selo texto={linha.situacao} tom={linha.tom} />
      </td>
      <td className="px-1 py-1 text-right">
        <MenuLinha codigo={linha.codigo} href={linha.href} podeCorrigir={podeCorrigir} />
      </td>
    </tr>
  );
}
