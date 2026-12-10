import Link from 'next/link';
import type { ResumoDevolucao } from '@/modules/devolucoes/busca';
import { ROTULO_CANAL, ROTULO_STATUS } from '@/modules/devolucoes/dominio';
import { TOM_DO_STATUS } from '@/modules/devolucoes/selos';
import { FotoProduto } from './FotoProduto';
import { Selo } from './Selo';

const CONTAGEM = 'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold';

/**
 * Cartão do quadro e das listas (protótipo C-Painel): código, canal, produto, rastreio, motivo do cliente (uma linha),
 * selos e, na etapa 4, o estoque.
 */
export function CartaoDevolucao({ devolucao: d }: { devolucao: ResumoDevolucao }) {
  const outras = d.unidades - 1;
  const canal = `${d.canal ? ROTULO_CANAL[d.canal] : 'Canal a identificar'}${d.contaML ? ` · ${d.contaML}` : ''}`;
  const motivo = d.motivoCliente?.trim() || null;
  const destinos = d.destinos && (d.destinos.bom > 0 || d.destinos.problema > 0) ? d.destinos : null;
  return (
    <Link
      href={`/fluxo/devolucoes/${d.codigo}`}
      className="flex min-h-11 flex-col gap-1.5 rounded-xl border border-borda bg-superficie p-3 hover:border-destaque"
    >
      <span className="flex w-0 min-w-full items-center justify-between gap-2">
        <span className="shrink-0 font-mono text-[13px] font-semibold">{d.codigo}</span>
        <span className="min-w-0 truncate text-xs font-semibold text-texto-2" title={canal}>
          {canal}
        </span>
      </span>
      {d.produto ? (
        // Produtos do ML (extra): a foto do anúncio ao lado do nome. w-0 + min-w-full: a linha não alarga o cartão.
        <span className="flex w-0 min-w-full items-center gap-2.5">
          <FotoProduto url={d.fotoProduto} descricao={d.produto} />
          {/* (extra, 10/12) O nome numa linha só, cortado com "…"; o inteiro aparece ao passar o mouse. */}
          <span className="flex min-w-0 flex-1 items-baseline gap-1 text-sm">
            <span className="min-w-0 truncate" title={d.produto}>
              {d.produto}
            </span>
            {outras > 0 && <span className="shrink-0">{`+ ${outras} ${outras === 1 ? 'unidade' : 'unidades'}`}</span>}
          </span>
        </span>
      ) : (
        <span className="text-sm">Sem itens cadastrados</span>
      )}
      <span className="break-all font-mono text-xs text-texto-2">{d.rastreio ?? 'Sem rastreio'}</span>
      {motivo && (
        // w-0 + min-w-full: a linha não alarga o cartão (nem a coluna da grade); o texto inteiro fica no detalhe.
        <span className="w-0 min-w-full truncate text-xs text-texto-2" title={motivo}>
          {`Motivo: ${motivo}`}
        </span>
      )}
      <span className="flex flex-wrap gap-1.5">
        <Selo texto={ROTULO_STATUS[d.status]} tom={TOM_DO_STATUS[d.status]} />
        {d.selos.map((s) => (
          <Selo key={s.texto} texto={s.texto} tom={s.tom} />
        ))}
      </span>
      {destinos && (
        <span className="flex flex-wrap gap-1.5">
          {destinos.bom > 0 && <span className={`${CONTAGEM} bg-bom-suave text-bom`}>{`Estoque Bom: ${destinos.bom}`}</span>}
          {destinos.problema > 0 && <span className={`${CONTAGEM} bg-problema-suave text-problema`}>{`Estoque Problema: ${destinos.problema}`}</span>}
        </span>
      )}
    </Link>
  );
}
