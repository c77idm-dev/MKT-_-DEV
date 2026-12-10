import Link from 'next/link';
import { AtalhoReputacao } from '@/components/AtalhoReputacao';
import { BUSCA_TAMANHO_MAXIMO, GRUPO_NA_URL, POR_PAGINA_PADRAO, TIPO_NA_URL } from '@/modules/planilha/dominio';
import type { ParametrosPlanilha } from '@/modules/planilha/parametros';
import { BOTAO_SECUNDARIO, CAMPO } from '../estilos';
import { IconePlanilha } from './IconesPlanilha';
import { FiltrosPlanilha } from './FiltrosPlanilha';
import { PeriodoPlanilha } from './PeriodoPlanilha';

/**
 * (extra, E33) Barra de ferramentas da planilha: busca (ref, NF, SKU, pedido ou rastreio), Período, Filtros (N) e o atalho
 * "Afetam a reputação" que já existia. A busca é um formulário GET (funciona sem JavaScript) que mantém o resto do estado.
 */
export function BarraPlanilha({
  atual,
  afetamReputacao,
  paraDecidir,
}: {
  atual: ParametrosPlanilha;
  afetamReputacao: number;
  /**
   * (extra, E34 D) Quantas devoluções esperam a decisão Bom/Problema do Gestor (status AGUARDANDO_ANALISE). PENDÊNCIA da Frente B
   * (`contagemParaDecidir`) e da integração: enquanto vier `undefined`, `null` ou 0, o atalho não aparece. Leva a `/fluxo/analise`.
   */
  paraDecidir?: number | null;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <form role="search" action="/fluxo" method="get" className="flex min-w-72 flex-1 items-center gap-2">
        {atual.tipo && <input type="hidden" name="tipo" value={TIPO_NA_URL[atual.tipo]} />}
        {atual.canal && <input type="hidden" name="canal" value={atual.canal} />}
        {atual.etapa && <input type="hidden" name="etapa" value={atual.etapa} />}
        {atual.status && <input type="hidden" name="status" value={atual.status} />}
        {atual.reputacao && <input type="hidden" name="reputacao" value="1" />}
        {atual.de && <input type="hidden" name="de" value={atual.de} />}
        {atual.ate && <input type="hidden" name="ate" value={atual.ate} />}
        {atual.grupo && <input type="hidden" name="grupo" value={GRUPO_NA_URL[atual.grupo]} />}
        {atual.ordem !== 'data_desc' && <input type="hidden" name="ordem" value={atual.ordem} />}
        {atual.porPagina !== POR_PAGINA_PADRAO && <input type="hidden" name="por_pagina" value={atual.porPagina} />}
        <label htmlFor="busca-planilha" className="sr-only">
          Buscar na planilha
        </label>
        <span className="relative flex-1">
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-texto-2">
            <IconePlanilha nome="busca" />
          </span>
          <input
            id="busca-planilha"
            name="q"
            type="search"
            defaultValue={atual.q ?? ''}
            maxLength={BUSCA_TAMANHO_MAXIMO}
            placeholder="Buscar por ref, NF, SKU, produto, pedido ou rastreio"
            autoComplete="off"
            className={`${CAMPO} pl-10`}
          />
        </span>
        <button type="submit" className={BOTAO_SECUNDARIO}>
          Buscar
        </button>
      </form>
      <PeriodoPlanilha atual={atual} />
      <FiltrosPlanilha atual={atual} />
      {typeof paraDecidir === 'number' && paraDecidir > 0 && (
        <Link
          href="/fluxo/analise"
          className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-atencao-suave px-3 text-sm font-semibold text-atencao hover:ring-1 hover:ring-atencao/40"
        >
          <IconePlanilha nome="alerta" />
          {`${paraDecidir} para decidir (bom ou problema)`}
        </Link>
      )}
      <AtalhoReputacao total={afetamReputacao} />
    </div>
  );
}
