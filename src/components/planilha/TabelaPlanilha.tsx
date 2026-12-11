import Link from 'next/link';
import { formatarDataHora } from '@/lib/formatar';
import { ROTULO_CANAL, ROTULO_TIPO } from '@/modules/devolucoes/dominio';
import { GRUPO_DA_SITUACAO, ROTULO_SITUACAO_PLANILHA, ROTULO_TIPO_PLANILHA, TOM_DA_SITUACAO, type SituacaoPlanilha } from '@/modules/planilha/dominio';
import type { LinhaPlanilha as Linha } from '@/modules/planilha/consulta';
import { urlPlanilha, type ParametrosPlanilha } from '@/modules/planilha/parametros';
import { VAZIO } from '../estilos';
import { LinhaPlanilha, type CorPonto, type DadosLinha } from './LinhaPlanilha';

const TH = 'whitespace-nowrap px-2 py-3 text-left text-xs font-semibold uppercase tracking-wide';

/**
 * (extra, E34 D) Cor da bolinha do status: segue o grupo do cartão (Pendente âmbar, Em andamento azul, Concluída verde); Cancelada e
 * Extraviada (desde 11/12 no grupo próprio "Canceladas e extraviadas") ficam vermelhas, como o selo de antes.
 */
export function corDoPonto(situacao: SituacaoPlanilha): CorPonto {
  const grupo = GRUPO_DA_SITUACAO[situacao];
  if (TOM_DA_SITUACAO[situacao] === 'erro' || grupo === 'CANCELADAS') return 'erro';
  return grupo === 'PENDENTES' ? 'atencao' : grupo === 'EM_ANDAMENTO' ? 'info' : 'bom';
}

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
    skuPrimeiro: primeiro ?? null,
    skuExtras: resto.length,
    produto: l.nomes[0] ?? null,
    quantidade: l.quantidade,
    etapa: l.etapa ? String(l.etapa) : '—',
    situacao: ROTULO_SITUACAO_PLANILHA[l.situacao],
    cor: corDoPonto(l.situacao),
  };
}

/**
 * (extra, E33) A planilha densa: Ref, Data, Tipo, Canal, Nota Fiscal, SKU (primeiro e "+N"), Produto (extra: o nome do item do SKU mostrado), Qtd, Etapa e Status. Só a Data
 * ordena (alterna do mais novo para o mais antigo). Sem coluna de valor: o banco não guarda valor.
 */
export function TabelaPlanilha({ atual, linhas, podeCorrigir }: { atual: ParametrosPlanilha; linhas: Linha[]; podeCorrigir: boolean }) {
  const crescente = atual.ordem === 'data_asc';
  const proxima = crescente ? 'data_desc' : 'data_asc';
  return (
    <div className="overflow-x-auto rounded-xl border border-borda bg-superficie">
      <table className="w-full min-w-[68rem] border-collapse text-sm">
        <caption className="sr-only">Devoluções e retiradas do Full</caption>
        <thead className="border-b border-borda-forte bg-fundo text-texto-2">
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
            <th scope="col" className={`${TH} max-w-[16rem]`}>
              Produto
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
