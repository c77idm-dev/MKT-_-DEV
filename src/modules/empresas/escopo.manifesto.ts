import type { DbOuTx } from '@/db/client';
import { retiradasComAnaliseParada, retiradasDecididasNaoGuardadas } from '@/modules/acabamento/alertas-devolucoes';
import { filaDeAnalise } from '@/modules/analise/consultas';
import { filaDeAnaliseRetiradas } from '@/modules/analise/consultas-retiradas';
import { caixaDeEntrada, idsConversasAbertas, idsNaoVistasDoOperador } from '@/modules/chat/caixa';
import { historicoDoGestor } from '@/modules/historico/historico-gestor';
import { FUNCOES_ESCOPADAS_FRENTE_E } from '@/modules/devolucoes/escopo-gestor.manifesto';
import { listarFilaBancada } from '@/modules/bancada/fila';
import { emAndamento, feitoNoPeriodo, idsDoOperadorNoEscopo } from '@/modules/operador/consultas';
import { idsDaPlanilha } from '@/modules/planilha/consulta';
import { idsDevolucoesNoEscopo, idsRetiradasNoEscopo } from './escopo';
import type { Escopo } from './tipos';

/**
 * Manifesto do escopo por empresa (contrato §3.3). Duas listas que o teste de vazamento e o de arquitetura percorrem.
 */

/**
 * Funções públicas de lista, busca, contagem ou fila que servem a Bancada e o Fluxo. Cada frente REGISTRA as suas ao trocar
 * a assinatura para receber `escopo`. `ids` devolve os ids de devolução que a função enxerga com aquele escopo: o teste de
 * vazamento (`vazamento.int.test.ts`) chama com o escopo da empresa A e da B e exige resultados disjuntos.
 */
export type FuncaoEscopada = {
  nome: string;
  frente: '0' | 'A' | 'B' | 'C' | 'D' | 'E';
  ids: (db: DbOuTx, escopo: Escopo) => Promise<string[]>;
};

export const FUNCOES_ESCOPADAS: FuncaoEscopada[] = [
  { nome: 'idsDevolucoesNoEscopo', frente: '0', ids: idsDevolucoesNoEscopo },
  { nome: 'idsRetiradasNoEscopo', frente: '0', ids: idsRetiradasNoEscopo },
  // Frente B (a contagemParaDecidir usa o mesmo filtro da fila).
  {
    nome: 'filaDeAnalise',
    frente: 'B',
    ids: async (db, e) => {
      const f = await filaDeAnalise(db, e);
      return [...f.paraDecidir, ...f.revisar, ...f.aguardandoGuardar].map((c) => c.id);
    },
  },
  { nome: 'historicoDoGestor', frente: 'B', ids: async (db, e) => (await historicoDoGestor(db, e, { pagina: 1, porPagina: 50 })).linhas.map((l) => l.id) },
  // Frente C: a caixa do Gestor e as duas contagens (as funções ids* usam o mesmo filtro das contagem*).
  // (E35) A linha da caixa da retirada (Frente C) leva `retiradaId`; a da devolução, `devolucaoId`.
  {
    nome: 'caixaDeEntrada',
    frente: 'C',
    ids: async (db, e) =>
      (await caixaDeEntrada(db, e, { aba: 'TODAS', pagina: 1 })).linhas.map((l) => {
        const linha = l as unknown as { devolucaoId?: string | null; retiradaId?: string | null };
        return linha.retiradaId ?? linha.devolucaoId ?? '';
      }),
  },
  { nome: 'contagemAbertas', frente: 'C', ids: idsConversasAbertas },
  { nome: 'contagemNaoVistasDoOperador', frente: 'C', ids: idsNaoVistasDoOperador },
  // Frente E: as consultas do Gestor (lista própria em devolucoes/escopo-gestor.manifesto.ts).
  ...FUNCOES_ESCOPADAS_FRENTE_E,
  // (extra) Aba Operador do Gestor: o que está em andamento, o feito nos 30 dias e o trabalho de hoje/recente.
  { nome: 'emAndamento', frente: 'E', ids: async (db, e) => (await emAndamento(db, e)).map((i) => i.id) },
  {
    nome: 'feitoNoPeriodo',
    frente: 'E',
    ids: async (db, e) => {
      const ate = new Date();
      return (await feitoNoPeriodo(db, e, { de: new Date(ate.getTime() - 30 * 24 * 3600_000), ate, pagina: 1 })).linhas.map((l) => l.id);
    },
  },
  { nome: 'idsDoOperadorNoEscopo', frente: 'E', ids: (db, e) => idsDoOperadorNoEscopo(db, e, new Date()) },
  // Frente A: a fila da Bancada (todas as listas de devolução: esperando, continuar, aguardando o Gestor, para guardar).
  {
    nome: 'listarFilaBancada',
    frente: 'A',
    ids: async (db, escopo) => {
      const f = await listarFilaBancada(db, escopo);
      // (E35) Os cartões de retirada da Frente A entram em aguardandoGestor e paraGuardar; as Abertas em retiradas.
      return [...f.esperando, ...f.continuar, ...f.aguardandoGestor, ...f.paraGuardar, ...f.retiradas].map((c) => c.id);
    },
  },
  // (extra, E35) Registradas pela Frente 0 com os esqueletos; as frentes implementam sem editar o manifesto.
  {
    nome: 'filaDeAnaliseRetiradas',
    frente: 'B',
    ids: async (db, e) => {
      const f = await filaDeAnaliseRetiradas(db, e);
      return [...f.paraDecidir, ...f.revisar, ...f.aguardandoGuardar].map((c) => c.id);
    },
  },
  { nome: 'retiradasComAnaliseParada', frente: 'B', ids: (db, e) => retiradasComAnaliseParada(db, e, new Date()) },
  { nome: 'retiradasDecididasNaoGuardadas', frente: 'B', ids: (db, e) => retiradasDecididasNaoGuardadas(db, e, new Date()) },
  // Frente D: a Planilha do Gestor (idsDaPlanilha usa a mesma união filtrada de consultarPlanilha e contarGrupos).
  { nome: 'consultarPlanilha', frente: 'D', ids: idsDaPlanilha },
];

/**
 * Arquivos de produção que leem devolução, retirada ou tabelas filhas SEM importar o escopo nem o controle de acesso.
 * - PERMANENTE: roda como sistema (worker, sincronização, expurgo) ou fica fora da E34 por decisão; o motivo é a justificativa.
 * - A_MIGRAR: a frente dona recebe `escopo` e REMOVE a linha daqui. O teste falha se um arquivo novo entrar sem escopo e
 *   também se uma linha ficar velha (o arquivo passou a usar o escopo e a linha continua), para a lista só encolher.
 */
export type ExcecaoArquitetura =
  | { tipo: 'PERMANENTE'; motivo: string }
  | { tipo: 'A_MIGRAR'; frente: 'A' | 'B' | 'C' | 'D' | 'E'; motivo: string };

export const EXCECOES_ARQUITETURA: Record<string, ExcecaoArquitetura> = {
  'src/modules/acabamento/alertas-emergencia.ts': { tipo: 'PERMANENTE', motivo: 'conta eventos de usuário (entrada de emergência): evento de sistema, sem devolução nem empresa' },
  'src/modules/acabamento/falhas.ts': { tipo: 'PERMANENTE', motivo: 'tarefa do sistema (falhas de processamento), sem usuário' },
  'src/modules/acabamento/retencao.ts': { tipo: 'PERMANENTE', motivo: 'tarefa do sistema (retenção de mídia)' },
  'src/modules/apagadas/expurgo.ts': { tipo: 'PERMANENTE', motivo: 'tarefa do sistema (expurgo dos 90 dias)' },
  'src/modules/apagadas/filtro.ts': { tipo: 'PERMANENTE', motivo: 'define o filtro de apagadas (o escopo o complementa)' },
  'src/modules/conferencia/concluir.ts': { tipo: 'A_MIGRAR', frente: 'A', motivo: 'consulta ainda sem Escopo (contrato §3.3 e §9)' },
  'src/modules/conferencia/itens.ts': { tipo: 'A_MIGRAR', frente: 'A', motivo: 'consulta ainda sem Escopo (contrato §3.3 e §9)' },
  'src/modules/devolucoes/criar.ts': { tipo: 'PERMANENTE', motivo: 'criação: recebe a empresa já conferida por quem chama' },
  'src/modules/dossie/video.ts': { tipo: 'A_MIGRAR', frente: 'B', motivo: 'consulta ainda sem Escopo (contrato §3.3 e §9)' },
  'src/modules/fiscal/cancelamento.ts': { tipo: 'PERMANENTE', motivo: 'fora da E34 (Fiscal e lotes continuam únicos, pergunta 10)' },
  'src/modules/fiscal/ciclo.ts': { tipo: 'PERMANENTE', motivo: 'fora da E34 (Fiscal)' },
  'src/modules/fiscal/emissao.ts': { tipo: 'PERMANENTE', motivo: 'fora da E34 (Fiscal)' },
  'src/modules/fiscal/escolha.ts': { tipo: 'PERMANENTE', motivo: 'fora da E34 (Fiscal)' },
  'src/modules/fiscal/montar-devolucao.ts': { tipo: 'PERMANENTE', motivo: 'fora da E34 (Fiscal)' },
  'src/modules/fiscal/nota-venda.ts': { tipo: 'PERMANENTE', motivo: 'fora da E34 (Fiscal)' },
  'src/modules/fiscal/situacao.ts': { tipo: 'PERMANENTE', motivo: 'fora da E34 (Fiscal)' },
  'src/modules/historico/eventos.ts': { tipo: 'PERMANENTE', motivo: 'tabela de eventos: leitura por entidade, sempre depois do acesso à devolução' },
  'src/modules/lotes/alocacao.ts': { tipo: 'PERMANENTE', motivo: 'fora da E34 (Lotes)' },
  'src/modules/lotes/consultas.ts': { tipo: 'PERMANENTE', motivo: 'fora da E34 (Lotes)' },
  'src/modules/lotes/envio.ts': { tipo: 'PERMANENTE', motivo: 'fora da E34 (Lotes)' },
  'src/modules/lotes/gestao.ts': { tipo: 'PERMANENTE', motivo: 'fora da E34 (Lotes)' },
  'src/modules/lotes/lista-consolidada.ts': { tipo: 'PERMANENTE', motivo: 'fora da E34 (Lotes)' },
  'src/modules/lotes/montar-remessa.ts': { tipo: 'PERMANENTE', motivo: 'fora da E34 (Lotes)' },
  'src/modules/lotes/pendentes.ts': { tipo: 'PERMANENTE', motivo: 'fora da E34 (Lotes)' },
  'src/modules/lotes/repositorio.ts': { tipo: 'PERMANENTE', motivo: 'fora da E34 (Lotes)' },
  'src/modules/mercado-livre/motivo-cliente.ts': {
    tipo: 'PERMANENTE',
    motivo:
      '(extra, 11/12) leitura por devolução, sempre depois do acesso (obterConferenciaComAcesso e obterDetalheDoUsuario); (extra, 14/12) por pedido, só da conta da empresa da retirada, depois de exigirAcessoRetirada (motivosDosItensDaRetirada)',
  },
  'src/modules/mercado-livre/resultado.ts': { tipo: 'PERMANENTE', motivo: 'tarefa do sistema (resultado ao ML)' },
  'src/modules/mercado-livre/sincronizar.ts': { tipo: 'PERMANENTE', motivo: 'sincronização do ML (sistema, contrato §3.3 item 5)' },
  'src/modules/mercado-livre/vendas-pendentes.ts': { tipo: 'PERMANENTE', motivo: 'tarefa do worker (pede as vendas que faltam ao ML, sem usuário); a Frente E só acrescentou os status novos (R9-3)' },
  'src/modules/midia/limpeza.ts': { tipo: 'PERMANENTE', motivo: 'tarefa do sistema (prazo de guarda)' },
  'src/modules/midia/processamento.ts': { tipo: 'PERMANENTE', motivo: 'tarefa do sistema (processamento de mídia)' },
  'src/modules/midia/provas-publicas.ts': { tipo: 'PERMANENTE', motivo: 'link público assinado do dossiê (E28), sem sessão' },
  'src/modules/midia/registro-envio.ts': { tipo: 'A_MIGRAR', frente: 'A', motivo: 'consulta ainda sem Escopo (contrato §3.3 e §9)' },
  'src/modules/midia/remocao.ts': { tipo: 'A_MIGRAR', frente: 'A', motivo: 'consulta ainda sem Escopo (contrato §3.3 e §9)' },
};
