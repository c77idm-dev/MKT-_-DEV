import 'server-only';
import { cache } from 'react';
import { obterDb } from '@/db';
import type { Escopo } from '@/modules/empresas/tipos';
import { carregarAlertas, type AlertaPainel } from './alertas';

/** Um mapa por requisição (React `cache`): o layout e a tela /fluxo/alertas pedem os mesmos alertas e a consulta roda uma vez. */
const daRequisicao = cache(() => new Map<string, Promise<AlertaPainel[]>>());

/**
 * (extra, item 3) Os alertas do escopo, com a consulta repartida na mesma requisição. O layout (botão "Alertas" do cabeçalho) roda em
 * toda página, por isso ele já cobre a falha da consulta.
 */
export function alertasDaRequisicao(escopo: Escopo): Promise<AlertaPainel[]> {
  const mapa = daRequisicao();
  const chave = `${escopo.usuario.id}|${escopo.empresaId}|${escopo.aClassificar}`;
  let pendente = mapa.get(chave);
  if (!pendente) {
    pendente = carregarAlertas(obterDb(), escopo);
    mapa.set(chave, pendente);
  }
  return pendente;
}
