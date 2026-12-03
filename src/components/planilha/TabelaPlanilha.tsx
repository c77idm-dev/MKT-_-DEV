import Link from 'next/link';
import { formatarDataHora } from '@/lib/formatar';
import { ROTULO_CANAL, ROTULO_TIPO } from '@/modules/devolucoes/dominio';
import { TOM_DA_SITUACAO, ROTULO_SITUACAO_PLANILHA, ROTULO_TIPO_PLANILHA } from '@/modules/planilha/dominio';
import type { LinhaPlanilha as Linha } from '@/modules/planilha/consulta';
import { urlPlanilha, type ParametrosPlanilha } from '@/modules/planilha/parametros';
import { VAZIO } from '../estilos';
import { LinhaPlanilha, type DadosLinha } from './LinhaPlanilha';

const TH = 'whitespace-nowrap px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wide';

export function prepararLinha(l: Linha): DadosLinha {
  const [primeiro, ...resto] = l.skus;
  return {
    codigo: l.codigo,
    href: l.href,
    data: formatarDataHora(new Date(l.data)),
    tipo: l.tipo === 'RETIRADA_FULL' ? ROTULO_TIPO_PLANILHA.RETIRADA_FULL : l.troca ? ROTULO_TIPO.TROCA : ROTULO_TIPO.DEVOLUCAO,
    canal: l.canal ? ROTULO_CANAL[l.canal] : '—',
    nf: l.nf ?? '—',
    sku: primeiro ? (resto.length > 0 ? `${primeiro} +${resto.length}` : primeiro) : '—',
    quantidade: l.quantidade,
    etapa: l.etapa ? String(l.etapa) : '—',
    situacao: ROTULO_SITUACAO_PLANILHA[l.situacao],
    tom: TOM_DA_SITUACAO[l.situacao],
  };
}

/**
 * (extra, E33) A planilha densa: Ref, Data, Tipo, Canal, Nota Fiscal, SKU (primeiro e "+N"), Qtd, Etapa e Status. Só a Data
 * ordena (alterna do mais novo para o mais antigo). Sem coluna de valor: o banco não guarda valor.
 */
export function TabelaPlanilha({ atual, linhas, podeCorrigir }: { atual: ParametrosPlanilha; linhas: Linha[]; podeCorrigir: boolean }) {
  const crescente = atual.ordem === 'data_asc';
  const proxima = crescente ? 'data_desc' : 'data_asc';
  return (
    <div className="overflow-x-auto rounded-xl border border-borda bg-superficie">
      <table className="w-full min-w-[56rem] border-collapse text-sm">
        <caption className="sr-only">Devoluções e retiradas do Full</caption>
        <thead className="bg-texto text-white">
          <tr>
            <th scope="col" className={TH}>
              Ref
            </th>
            <th scope="col" aria-sort={crescente ? 'ascending' : 'descending'} className={TH}>
              <Link
                href={urlPlanilha(atual, { ordem: proxima })}
                aria-label={`Data, ordenar do mais ${crescente ? 'novo' : 'antigo'} para o mais ${crescente ? 'antigo' : 'novo'}`}
                className="inline-flex min-h-8 items-center gap-1 uppercase hover:underline"
              >
                Data <span aria-hidden="true">{crescente ? '▲' : '▼'}</span>
              </Link>
            </th>
            <th scope="col" className={TH}>
              Tipo
            </th>
            <th scope="col" className={TH}>
              Canal
            </th>
            <th scope="col" className={TH}>
              Nota Fiscal
            </th>
            <th scope="col" className={TH}>
              SKU
            </th>
            <th scope="col" className={`${TH} text-right`}>
              Qtd
            </th>
            <th scope="col" className={`${TH} text-center`}>
              Etapa
            </th>
            <th scope="col" className={TH}>
              Status
            </th>
            <th scope="col" className={`${TH} w-14`}>
              <span className="sr-only">Ações</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {linhas.map((l) => (
            <LinhaPlanilha key={l.codigo} linha={prepararLinha(l)} podeCorrigir={podeCorrigir} />
          ))}
        </tbody>
      </table>
      {linhas.length === 0 && <p className={`${VAZIO} m-3`}>Nenhum registro com estes filtros.</p>}
    </div>
  );
}
