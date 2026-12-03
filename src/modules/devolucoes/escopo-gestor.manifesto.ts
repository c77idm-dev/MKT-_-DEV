import type { DbOuTx } from '@/db/client';
import {
  contestacoesComPrazoVencendo,
  devolucoesComAlertaLote,
  devolucoesComAnaliseParada,
  devolucoesComMLEncerradoAposChegada,
  devolucoesComPrazoVencendo,
  devolucoesDecididasNaoGuardadas,
  devolucoesEntreguesSemLeitura,
  notasRejeitadas,
} from '@/modules/acabamento/alertas-devolucoes';
import { detalhesDosAlertas } from '@/modules/acabamento/alertas';
import { listarApagadas } from '@/modules/apagadas/consultas';
import type { Escopo } from '@/modules/empresas/tipos';
import { listarContestacoes } from '@/modules/mercado-livre/contestacoes';
import { listarOkPendentes } from '@/modules/mercado-livre/respostas-manuais';
import { listarProblemasDeRetiradas, listarRetiradas } from '@/modules/retiradas/consultas';
import { listarVoltaAoArmazem } from '@/modules/volta-armazem/consulta';
import { buscarDevolucoes } from './busca';
import { montarQuadro } from './quadro';

/**
 * (extra, E34, Frente E) As funções de lista, busca, fila e alerta do Gestor que recebem o escopo, para o teste de vazamento
 * da Frente 0 (`empresas/vazamento.int.test.ts`, pelo manifesto). Cada uma devolve os ids que enxerga (devolução, retirada,
 * item da planilha ou da lista do Problema). As contagens (`contarEstoque`, `contarAfetamReputacao`, `contarApagadas`,
 * `contarContestacoes`, `contarRespostasParaDarNoML`, `contarSemFornecedor`) têm o teste delas em
 * `devolucoes/escopo-gestor.int.test.ts`, com dados espelhados nas duas empresas.
 */
type Registro = { nome: string; frente: 'E'; ids: (db: DbOuTx, escopo: Escopo) => Promise<string[]> };

/** Um período largo o bastante para pegar qualquer data de teste. */
const TUDO = { de: '2000-01-01', ate: '2099-12-31' };
const AGORA = () => new Date();

export const FUNCOES_ESCOPADAS_FRENTE_E: Registro[] = [
  { nome: 'buscarDevolucoes', frente: 'E', ids: async (db, e) => (await buscarDevolucoes(db, e, {}, { porPagina: 500 })).devolucoes.map((d) => d.id) },
  { nome: 'montarQuadro', frente: 'E', ids: async (db, e) => (await montarQuadro(db, e)).flatMap((c) => c.cartoes.map((d) => d.id)) },
  { nome: 'listarApagadas', frente: 'E', ids: async (db, e) => (await listarApagadas(db, e)).map((i) => i.id) },
  { nome: 'devolucoesComPrazoVencendo', frente: 'E', ids: (db, e) => devolucoesComPrazoVencendo(db, e, AGORA()) },
  { nome: 'contestacoesComPrazoVencendo', frente: 'E', ids: async (db, e) => (await contestacoesComPrazoVencendo(db, e, AGORA())).map((c) => c.id) },
  { nome: 'notasRejeitadas', frente: 'E', ids: async (db, e) => (await notasRejeitadas(db, e)).devolucaoIds },
  { nome: 'devolucoesEntreguesSemLeitura', frente: 'E', ids: (db, e) => devolucoesEntreguesSemLeitura(db, e, AGORA()) },
  { nome: 'devolucoesComMLEncerradoAposChegada', frente: 'E', ids: (db, e) => devolucoesComMLEncerradoAposChegada(db, e, AGORA()) },
  { nome: 'devolucoesComAlertaLote', frente: 'E', ids: (db, e) => devolucoesComAlertaLote(db, e, AGORA()) },
  { nome: 'devolucoesComAnaliseParada', frente: 'E', ids: (db, e) => devolucoesComAnaliseParada(db, e, AGORA()) },
  { nome: 'devolucoesDecididasNaoGuardadas', frente: 'E', ids: (db, e) => devolucoesDecididasNaoGuardadas(db, e, AGORA()) },
  { nome: 'detalhesDosAlertas', frente: 'E', ids: async (db, e) => (await detalhesDosAlertas(db, e)).flatMap((d) => d.devolucaoIds) },
  {
    nome: 'listarContestacoes',
    frente: 'E',
    ids: async (db, e) =>
      (await Promise.all((['AGUARDANDO_GESTOR', 'ENVIADA', 'FALHOU'] as const).map((s) => listarContestacoes(db, e, s)))).flat().map((c) => c.devolucaoId),
  },
  { nome: 'listarOkPendentes', frente: 'E', ids: async (db, e) => (await listarOkPendentes(db, e)).map((o) => o.devolucaoId) },
  { nome: 'listarRetiradas', frente: 'E', ids: async (db, e) => (await listarRetiradas(db, e, { pagina: 1, porPagina: 500 })).retiradas.map((r) => r.id) },
  { nome: 'listarProblemasDeRetiradas', frente: 'E', ids: async (db, e) => (await listarProblemasDeRetiradas(db, e, { pagina: 1, porPagina: 500 })).itens.map((i) => i.itemId) },
  { nome: 'listarVoltaAoArmazem', frente: 'E', ids: async (db, e) => (await listarVoltaAoArmazem(db, e, TUDO)).map((l) => l.chave) },
];
