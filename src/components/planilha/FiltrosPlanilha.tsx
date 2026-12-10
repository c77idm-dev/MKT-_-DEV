'use client';

import Link from 'next/link';
import { CANAIS, ROTULO_CANAL } from '@/modules/devolucoes/dominio';
import { ETAPAS } from '@/modules/devolucoes/etapas';
import {
  GRUPO_NA_URL,
  POR_PAGINA_PADRAO,
  ROTULO_SITUACAO_PLANILHA,
  ROTULO_TIPO_PLANILHA,
  SITUACOES_PLANILHA,
  TIPOS_PLANILHA,
  TIPO_NA_URL,
} from '@/modules/planilha/dominio';
import { contarFiltros, urlPlanilha, type ParametrosPlanilha } from '@/modules/planilha/parametros';
import { BOTAO_PRIMARIO, CAMPO, ROTULO } from '../estilos';
import { Popover } from './Popover';

function Escolha({ nome, rotulo, valor, opcoes }: { nome: string; rotulo: string; valor: string; opcoes: [string, string][] }) {
  const id = `filtro-planilha-${nome}`;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className={ROTULO}>
        {rotulo}
      </label>
      <select id={id} name={nome} defaultValue={valor} className={CAMPO}>
        <option value="">Todos</option>
        {opcoes.map(([v, r]) => (
          <option key={v} value={v}>
            {r}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * Botão "Filtros (N)": Tipo, Canal, Etapa, Status e "Afetam a reputação". É um formulário GET para /fluxo: o estado fica na URL
 * (link compartilhável). Busca, período, cartão, ordem e itens por página seguem como campos escondidos.
 */
export function FiltrosPlanilha({ atual }: { atual: ParametrosPlanilha }) {
  const n = contarFiltros(atual);
  return (
    <Popover
      rotuloDoPainel="Filtros da planilha"
      alinhar="direita"
      ativo={n > 0}
      rotulo={
        <>
          <svg
            aria-hidden="true"
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M3 5h18l-7 8v6l-4 2v-8z" />
          </svg>
          Filtros{' '}
          <span className="sr-only">({n})</span>
          {n > 0 && (
            <span aria-hidden="true" className="inline-flex size-5 items-center justify-center rounded-full bg-acao text-xs font-bold text-sobre-acao">
              {n}
            </span>
          )}
        </>
      }
    >
      {() => (
        <form action="/fluxo" method="get" className="flex w-[20rem] max-w-full flex-col gap-3">
          {atual.q && <input type="hidden" name="q" value={atual.q} />}
          {atual.de && <input type="hidden" name="de" value={atual.de} />}
          {atual.ate && <input type="hidden" name="ate" value={atual.ate} />}
          {atual.grupo && <input type="hidden" name="grupo" value={GRUPO_NA_URL[atual.grupo]} />}
          {atual.ordem !== 'data_desc' && <input type="hidden" name="ordem" value={atual.ordem} />}
          {atual.porPagina !== POR_PAGINA_PADRAO && <input type="hidden" name="por_pagina" value={atual.porPagina} />}
          <Escolha
            nome="tipo"
            rotulo="Tipo"
            valor={atual.tipo ? TIPO_NA_URL[atual.tipo] : ''}
            opcoes={TIPOS_PLANILHA.map((t) => [TIPO_NA_URL[t], ROTULO_TIPO_PLANILHA[t]])}
          />
          <Escolha nome="canal" rotulo="Canal" valor={atual.canal ?? ''} opcoes={CANAIS.map((c) => [c, ROTULO_CANAL[c]])} />
          <Escolha
            nome="etapa"
            rotulo="Etapa"
            valor={atual.etapa ? String(atual.etapa) : ''}
            opcoes={ETAPAS.map((e) => [String(e.numero), `${e.numero}. ${e.titulo}`])}
          />
          <Escolha
            nome="status"
            rotulo="Status"
            valor={atual.status ?? ''}
            opcoes={SITUACOES_PLANILHA.map((s) => [s, ROTULO_SITUACAO_PLANILHA[s]])}
          />
          <label className="flex min-h-11 items-center gap-2 text-sm font-semibold">
            <input
              type="checkbox"
              name="reputacao"
              value="1"
              defaultChecked={atual.reputacao === true}
              className="size-5 accent-destaque"
            />
            Afetam a reputação
          </label>
          <div className="flex items-center gap-3">
            <button type="submit" className={`${BOTAO_PRIMARIO} !min-h-10 flex-1`}>
              Aplicar filtros
            </button>
            {n > 0 && (
              <Link
                href={urlPlanilha(atual, {
                  tipo: null,
                  canal: null,
                  etapa: null,
                  status: null,
                  reputacao: null,
                })}
                className="inline-flex min-h-10 items-center text-sm font-semibold text-destaque"
              >
                Limpar filtros
              </Link>
            )}
          </div>
        </form>
      )}
    </Popover>
  );
}
