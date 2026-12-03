import Link from 'next/link';
import { Selo } from '@/components/Selo';
import { formatarDataHora } from '@/lib/formatar';
import type { CartaoAnalise } from '@/modules/analise/consultas';
import { ROTULO_RESUMO_DECISAO } from '@/modules/analise/dominio';
import { ROTULO_CANAL } from '@/modules/devolucoes/dominio';
import type { TomSelo } from '@/modules/devolucoes/selos';
import { SELO_URGENTE } from '@/modules/mercado-livre/dominio';
import { VAZIO } from '../estilos';

/**
 * (extra, E34) A fila do Gestor (`/fluxo/analise`): tabela no computador (Ref, Chegou, Canal, Produto, Qtd, Fotos, Situação) e
 * cartões no celular. A linha leva ao painel de decisão (`?codigo=`), na mesma página.
 */
export function situacaoDoCartao(c: CartaoAnalise): { texto: string; tom: TomSelo }[] {
  const selos: { texto: string; tom: TomSelo }[] = [];
  if (c.guardaVencida) selos.push({ texto: 'Guardar vencido', tom: 'erro' });
  if (c.urgenteML) selos.push({ texto: SELO_URGENTE, tom: 'erro' });
  if (c.status === 'AGUARDANDO_ANALISE') selos.push({ texto: 'Para decidir', tom: 'atencao' });
  else if (c.decisao) {
    selos.push({ texto: `${ROTULO_RESUMO_DECISAO[c.decisao]} · aguardando guardar`, tom: c.decisao === 'BOM' ? 'bom' : c.decisao === 'PROBLEMA' ? 'erro' : 'atencao' });
  } else selos.push({ texto: 'Aguardando guardar', tom: 'neutro' });
  if (c.editada) selos.push({ texto: 'Editada', tom: 'atencao' });
  return selos;
}

function Situacao({ c }: { c: CartaoAnalise }) {
  return (
    <span className="flex flex-wrap gap-1">
      {situacaoDoCartao(c).map((s) => (
        <Selo key={s.texto} texto={s.texto} tom={s.tom} />
      ))}
    </span>
  );
}

type Props = { titulo: string; id: string; cartoes: CartaoAnalise[]; selecionado: string | null; href: (codigo: string) => string; vazio?: string };

export function FilaAnalise({ titulo, id, cartoes, selecionado, href, vazio }: Props) {
  if (cartoes.length === 0 && !vazio) return null;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h2 id={id} className="text-base font-bold">
        {titulo} ({cartoes.length})
      </h2>
      {cartoes.length === 0 ? (
        <p className={VAZIO}>{vazio}</p>
      ) : (
        <>
          {/* Computador: a tabela do desenho. */}
          <div className="hidden overflow-x-auto rounded-xl border border-borda bg-superficie md:block">
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr className="text-left text-xs font-semibold text-texto-2">
                  {['Ref', 'Chegou', 'Canal', 'Produto', 'Qtd', 'Fotos', 'Situação'].map((c) => (
                    <th key={c} scope="col" className="border-b border-borda px-3 py-2.5 whitespace-nowrap">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {cartoes.map((c) => {
                  const atual = c.codigo === selecionado;
                  return (
                    <tr key={c.id} className={`${atual ? 'bg-destaque-suave' : ''} ${c.guardaVencida ? 'border-l-4 border-l-erro' : ''}`}>
                      <td className="border-b border-borda px-3 py-2">
                        <Link href={href(c.codigo)} aria-current={atual ? 'true' : undefined} className="inline-flex min-h-11 items-center font-mono font-bold text-destaque">
                          {c.codigo}
                        </Link>
                      </td>
                      <td className="border-b border-borda px-3 py-2 whitespace-nowrap">{c.recebidaEm ? formatarDataHora(c.recebidaEm) : '—'}</td>
                      <td className="border-b border-borda px-3 py-2 whitespace-nowrap">{c.canal ? ROTULO_CANAL[c.canal] : '—'}</td>
                      <td className="max-w-56 truncate border-b border-borda px-3 py-2" title={c.produto ?? undefined}>
                        {c.produto ?? '—'}
                      </td>
                      <td className="border-b border-borda px-3 py-2">{c.unidades}</td>
                      <td className="border-b border-borda px-3 py-2">{c.fotosProntas}/12</td>
                      <td className="border-b border-borda px-3 py-2">
                        <Situacao c={c} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {/* Celular: cartões (o cartão inteiro é o link). */}
          <ul className="flex flex-col gap-2 md:hidden">
            {cartoes.map((c) => (
              <li key={c.id}>
                <Link
                  href={href(c.codigo)}
                  aria-current={c.codigo === selecionado ? 'true' : undefined}
                  className={`flex min-h-11 flex-col gap-1 rounded-xl border bg-superficie p-3 hover:border-destaque ${c.guardaVencida ? 'border-erro' : 'border-borda'}`}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="font-mono text-sm font-bold">{c.codigo}</span>
                    <span className="text-xs text-texto-2">{c.fotosProntas}/12 fotos</span>
                  </span>
                  <span className="text-sm [overflow-wrap:anywhere]">
                    {c.produto ?? '—'} · {c.unidades} un.
                  </span>
                  <span className="text-xs text-texto-2">
                    {c.canal ? ROTULO_CANAL[c.canal] : 'Canal a identificar'}
                    {c.recebidaEm ? ` · chegou ${formatarDataHora(c.recebidaEm)}` : ''}
                  </span>
                  <Situacao c={c} />
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
