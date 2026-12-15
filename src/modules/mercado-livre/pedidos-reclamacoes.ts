import { and, asc, desc, eq, isNull, or, sql, type SQL } from 'drizzle-orm';
import { ErroBitbrain } from '@/conectores/marketplace/bitbrain/cliente';
import { ehRecusaDefinitiva, logErroML } from '@/conectores/marketplace/mercadolivre/erros';
import { ErroFormatoML } from '@/conectores/marketplace/mercadolivre/mapeamento';
import type { ConectorMercadoLivre, MensagemCompradorML } from '@/conectores/marketplace/mercadolivre/tipos';
import type { DbOuTx } from '@/db/client';
import { reclamacoesMl } from '@/db/schema';
import type { Fila } from '@/modules/fila/fila';
import { criarRitmo, INTERVALO_CHAMADAS_MS } from './catalogo-dominio';
import { configML } from './config';
import { obterConectorML } from './conector';
import { ErroContaReconectar, obterContaML } from './contas';
import { contasParaVarrer, marcarContaIndisponivel } from './contas-bitbrain';
import { rotaSemMensagens } from './mensagens-comprador';
import { garantirTextoMotivo, motivoEmCache } from './motivos';

/**
 * (extra, 14/12; emenda E37) A busca do pedido das reclamações antigas. O item da Retirada do Full guarda o pedido da etiqueta
 * amarela; a reclamação do cliente é achada por `reclamacoes_ml.pedido_id`. A sincronização grava o pedido de toda reclamação
 * que lê (o `resource_id` da reclamação), mas as ~2.445 já gravadas antes da coluna estão sem ele. A rota do Bitbrain não
 * busca reclamação por pedido (a busca só aceita vendedor, papel, data e página), então a única saída é reler cada uma:
 * GET /post-purchase/v1/claims/{id}, uma chamada por reclamação.
 *
 * - Tarefa `ml.pedidos-reclamacoes`, uma por conta: lê até LOTE_PEDIDOS reclamações ainda não lidas (`pedido_lido_em` nulo),
 *   as mais recentes primeiro, uma por segundo (o ritmo do catálogo: 60 por minuto), por no máximo PRAZO_LOTE_MS. Grava o
 *   pedido (sem apagar um já conhecido) e a data da leitura. A fila roda uma tarefa por vez, então as contas não somam ritmo.
 * - Quem pede: a varredura (`ml.varredura`, a cada 15 min), para cada conta que ainda tem reclamação sem leitura; e a tela da
 *   retirada, quando o Operador informa um pedido cuja reclamação ainda não foi achada e a conta ainda tem reclamações sem
 *   leitura (só adianta a vez: a tela não espera nada). Uma tarefa por conta e por janela de 15 min (chave única).
 * - Para sozinha: lida (com ou sem pedido) a reclamação não volta; quando não sobra nenhuma, a varredura não pede mais nada.
 *   Recusa definitiva do ML (403, 404...) ou resposta fora do formato também marcam a reclamação como lida (sem pedido).
 *   429, 5xx e rede: o lote para e a tarefa tenta de novo (o que já foi gravado fica).
 * - Conta: no modo bitbrain, só as que a varredura lê (marcadas e disponíveis), cada uma pelo seu conector; no modo api, a
 *   conta ATIVA, com as reclamações sem conta.
 *
 * Tempo: ~2.445 reclamações a 60 por minuto ≈ 41 min de leituras. Cada rodada da varredura pede até 540 por conta (9 min),
 * uma conta por vez: com as contas grandes, cerca de 1 hora no total.
 *
 * (extra, 14/12, depois do deploy) A mesma tarefa relê também as **mensagens** da reclamação (`mensagens_lidas_em` nulo: nunca
 * lidas, porque a rota do Bitbrain só liberou o caminho 15 em 12/12 09:39 UTC e a reclamação fechada não é sincronizada de
 * novo, ou lidas no formato antigo, só do comprador, sem a mediação do ML) e garante o texto do motivo no cache (esvaziado na
 * 0038). Uma chamada por leitura que falta, no mesmo ritmo. A rota sem o caminho 15 (403) deixa as mensagens da conta para a
 * próxima rodada (os pedidos seguem); 404 ou formato marcam como lidas sem mexer no que já está gravado. Tempo: ~2.445 leituras de mensagens (+ alguns motivos) ≈ 41 min de chamadas, cerca de 1 h a 1 h 15 no total.
 */
export const LOTE_PEDIDOS = 540;
/** Abaixo da expiração da tarefa (15 min, CONFIG_TAREFAS), com folga para uma leitura que espera o 429. */
export const PRAZO_LOTE_MS = 9 * 60_000;
/** A janela da chave única: uma tarefa por conta (e por quem pediu) a cada 15 min, a mesma frequência da varredura. */
export const JANELA_PEDIDOS_MS = 15 * 60_000;

/** A conta da tarefa: a do Bitbrain, ou null no modo api (todas as reclamações sem conta). */
function daConta(conta: string | null): SQL {
  return conta === null ? isNull(reclamacoesMl.conta) : eq(reclamacoesMl.conta, conta);
}

/** O pedido ainda não lido: a tela diz "a busca ainda está terminando". */
const aLer = (conta: string | null) => and(daConta(conta), isNull(reclamacoesMl.pedidoLidoEm));
/** (extra, 14/12) O que a tarefa ainda tem a ler: o pedido ou as mensagens (com a mediação). */
const aReler = (conta: string | null) => and(daConta(conta), or(isNull(reclamacoesMl.pedidoLidoEm), isNull(reclamacoesMl.mensagensLidasEm)));

/** As contas que a busca pode ler agora: as da varredura (bitbrain) ou a conta única ATIVA (api: `null`). */
async function contasDaBusca(db: DbOuTx): Promise<(string | null)[]> {
  if (configML().modo === 'bitbrain') return (await contasParaVarrer(db)).map((c) => c.empresa);
  return (await obterContaML(db))?.situacao === 'ATIVA' ? [null] : [];
}

async function temReclamacaoALer(db: DbOuTx, conta: string | null, filtro: (conta: string | null) => SQL | undefined = aLer): Promise<boolean> {
  const [linha] = await db.select({ um: sql<number>`1` }).from(reclamacoesMl).where(filtro(conta)).limit(1);
  return Boolean(linha);
}

/**
 * A busca das antigas ainda vai ler alguma reclamação desta conta? (`null` = o modo api.) A tela da retirada usa para dizer
 * "a busca ainda está terminando" em vez de "reclamação ainda não encontrada". Uma conta que a busca não lê (desmarcada,
 * indisponível) responde false: a reclamação dela não vai aparecer por aqui.
 */
export async function buscaDosPedidosEmAndamento(db: DbOuTx, conta: string | null): Promise<boolean> {
  if (!(await contasDaBusca(db)).includes(conta)) return false;
  return temReclamacaoALer(db, conta);
}

function chaveDaTarefa(conta: string | null, origem: 'varredura' | 'tela', agora: Date): string {
  return `${conta ?? 'api'}:${origem}:${Math.floor(agora.getTime() / JANELA_PEDIDOS_MS)}`;
}

async function pedirConta(fila: Fila, conta: string | null, origem: 'varredura' | 'tela', agora: Date): Promise<void> {
  await fila.enviar('ml.pedidos-reclamacoes', conta === null ? {} : { conta }, { chaveUnica: chaveDaTarefa(conta, origem, agora) });
}

/** O passo da varredura: uma tarefa para cada conta que ainda tem reclamação sem leitura. Devolve quantas pediu. */
export async function pedirPedidosQueFaltam(db: DbOuTx, fila: Fila, agora: Date): Promise<{ pedidas: number }> {
  let pedidas = 0;
  for (const conta of await contasDaBusca(db)) {
    if (!(await temReclamacaoALer(db, conta, aReler))) continue;
    await pedirConta(fila, conta, 'varredura', agora);
    pedidas += 1;
  }
  return { pedidas };
}

/**
 * A tela da retirada: o pedido informado não achou a reclamação e a conta ainda tem reclamações sem leitura. Adianta a busca
 * dessa conta (uma vez por janela de 15 min); a tela não espera. Devolve se pediu.
 */
export async function adiantarBuscaDosPedidos(db: DbOuTx, fila: Fila, conta: string | null, agora: Date): Promise<boolean> {
  if (!(await buscaDosPedidosEmAndamento(db, conta))) return false;
  await pedirConta(fila, conta, 'tela', agora);
  return true;
}

/** `lidas`, `comPedido` e `semPedido`: os pedidos; `mensagens`: as reclamações com as mensagens lidas (extra, 14/12). */
export type ResultadoBuscaPedidos = {
  lidas: number;
  comPedido: number;
  semPedido: number;
  mensagens: number;
  parada: 'fim' | 'lote' | 'prazo' | 'sem_conector' | 'conta';
};

type OpcoesBusca = {
  agora: Date;
  intervaloMs?: number;
  esperar?: (ms: number) => Promise<void>;
  /** O relógio do prazo do lote (os testes trocam). */
  relogio?: () => number;
  lote?: number;
  prazoMs?: number;
  /** Só os testes: um conector de mentira no lugar do da fábrica. */
  conector?: ConectorMercadoLivre;
};

/** O aviso da rota sem o caminho vai ao log uma vez por processo (um por caminho). */
let avisouRota = false;
let avisouRotaMensagens = false;

async function gravarMensagens(db: DbOuTx, claimId: string, mensagens: MensagemCompradorML[] | null, agora: Date): Promise<void> {
  await db
    .update(reclamacoesMl)
    .set({ ...(mensagens ? { mensagensComprador: mensagens } : {}), mensagensLidasEm: agora })
    .where(eq(reclamacoesMl.claimId, claimId));
}

/** O que fazer com o erro de uma leitura: parar a conta, marcar a reclamação como lida sem o dado, ou lançar (tentar de novo). */
type Decisao = 'parar' | 'lida' | 'lancar';

async function decidir(db: DbOuTx, conta: string | null, erro: unknown, contexto: string, claimId: string, caminhoMensagens: boolean): Promise<Decisao> {
  if (erro instanceof ErroContaReconectar) return 'parar';
  if (erro instanceof ErroBitbrain && erro.motivo === 'empresa' && conta) {
    logErroML(contexto, erro, { reclamacaoId: claimId });
    await marcarContaIndisponivel(db, conta);
    return 'parar';
  }
  // A rota recusou o caminho: nada a fazer até o Bitbrain liberar.
  if (erro instanceof ErroBitbrain && erro.motivo === 'caminho') {
    const jaAvisou = caminhoMensagens ? avisouRotaMensagens : avisouRota;
    if (!jaAvisou) {
      if (caminhoMensagens) avisouRotaMensagens = true;
      else avisouRota = true;
      logErroML(contexto, erro, { reclamacaoId: claimId });
    }
    return 'parar';
  }
  if (!ehRecusaDefinitiva(erro) && !(erro instanceof ErroFormatoML)) return 'lancar';
  logErroML(contexto, erro, { reclamacaoId: claimId });
  return 'lida';
}

async function gravarLida(db: DbOuTx, claimId: string, pedido: string | null, agora: Date): Promise<void> {
  await db
    .update(reclamacoesMl)
    .set({ pedidoId: sql`coalesce(${reclamacoesMl.pedidoId}, ${pedido})`, pedidoLidoEm: agora })
    .where(eq(reclamacoesMl.claimId, claimId));
}

/**
 * Tarefa `ml.pedidos-reclamacoes`: um lote da conta (ver o comentário do arquivo). Idempotente: só lê o que ainda não foi lido
 * e nunca troca um pedido conhecido. Lança só no erro que vale tentar de novo (429, 5xx, rede).
 */
export async function procurarPedidosDasReclamacoes(db: DbOuTx, conta: string | null, o: OpcoesBusca): Promise<ResultadoBuscaPedidos> {
  const relogio = o.relogio ?? Date.now;
  const inicio = relogio();
  const resultado: ResultadoBuscaPedidos = { lidas: 0, comPedido: 0, semPedido: 0, mensagens: 0, parada: 'fim' };
  if (configML().modo === 'bitbrain' && conta === null && !o.conector) return { ...resultado, parada: 'sem_conector' };
  let conector: ConectorMercadoLivre | null;
  try {
    conector = o.conector ?? (await obterConectorML(db, { conta }));
  } catch (erro) {
    if (erro instanceof ErroContaReconectar) return { ...resultado, parada: 'conta' };
    throw erro;
  }
  if (!conector) return { ...resultado, parada: 'sem_conector' };
  const lote = o.lote ?? LOTE_PEDIDOS;
  const linhas = await db
    .select({
      claimId: reclamacoesMl.claimId,
      pedidoLidoEm: reclamacoesMl.pedidoLidoEm,
      mensagensLidasEm: reclamacoesMl.mensagensLidasEm,
      motivoId: reclamacoesMl.motivoId,
    })
    .from(reclamacoesMl)
    .where(aReler(conta))
    .orderBy(sql`${reclamacoesMl.atualizadaNoMlEm} desc nulls last`, desc(reclamacoesMl.sincronizadaEm), asc(reclamacoesMl.claimId))
    .limit(lote);
  const ritmo = criarRitmo(o.intervaloMs ?? INTERVALO_CHAMADAS_MS, o.esperar);
  const parar = () => ({ ...resultado, parada: 'conta' as const });
  // A rota sem o caminho 15 não trava os pedidos: as mensagens ficam para depois, os pedidos seguem.
  let semCaminhoMensagens = false;
  // Um código de motivo por lote: se a consulta falhou, não pede de novo a cada reclamação.
  const motivosTentados = new Set<string>();
  for (const linha of linhas) {
    const { claimId } = linha;
    if (relogio() - inicio >= (o.prazoMs ?? PRAZO_LOTE_MS)) return { ...resultado, parada: 'prazo' };
    if (!linha.pedidoLidoEm) {
      await ritmo();
      let pedido: string | null;
      try {
        pedido = await conector.obterPedidoDaReclamacao(claimId);
      } catch (erro) {
        const decisao = await decidir(db, conta, erro, 'pedido da reclamação', claimId, false);
        if (decisao === 'parar') return parar();
        if (decisao === 'lancar') throw erro;
        pedido = null;
      }
      await gravarLida(db, claimId, pedido, o.agora);
      resultado.lidas += 1;
      if (pedido) resultado.comPedido += 1;
      else resultado.semPedido += 1;
    }
    if (!linha.mensagensLidasEm && !semCaminhoMensagens) {
      await ritmo();
      let mensagens: MensagemCompradorML[] | null;
      try {
        mensagens = await conector.obterMensagensComprador(claimId);
      } catch (erro) {
        const decisao = await decidir(db, conta, erro, 'mensagens da reclamação', claimId, rotaSemMensagens(erro));
        if (decisao === 'parar' && rotaSemMensagens(erro)) {
          semCaminhoMensagens = true;
          continue;
        }
        if (decisao === 'parar') return parar();
        if (decisao === 'lancar') throw erro;
        mensagens = null;
      }
      await gravarMensagens(db, claimId, mensagens, o.agora);
      resultado.mensagens += 1;
    }
    // O texto do motivo (o cache foi esvaziado na 0038): uma chamada por código ainda não guardado. Falha só vai ao log.
    if (linha.motivoId && !motivosTentados.has(linha.motivoId) && !(await motivoEmCache(db, linha.motivoId))) {
      motivosTentados.add(linha.motivoId);
      await ritmo();
      await garantirTextoMotivo(db, conector, linha.motivoId, o.agora);
    }
  }
  return { ...resultado, parada: linhas.length >= lote ? 'lote' : 'fim' };
}
