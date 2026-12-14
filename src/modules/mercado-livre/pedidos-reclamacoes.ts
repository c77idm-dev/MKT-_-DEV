import { and, asc, desc, eq, isNull, sql, type SQL } from 'drizzle-orm';
import { ErroBitbrain } from '@/conectores/marketplace/bitbrain/cliente';
import { ehRecusaDefinitiva, logErroML } from '@/conectores/marketplace/mercadolivre/erros';
import { ErroFormatoML } from '@/conectores/marketplace/mercadolivre/mapeamento';
import type { ConectorMercadoLivre } from '@/conectores/marketplace/mercadolivre/tipos';
import type { DbOuTx } from '@/db/client';
import { reclamacoesMl } from '@/db/schema';
import type { Fila } from '@/modules/fila/fila';
import { criarRitmo, INTERVALO_CHAMADAS_MS } from './catalogo-dominio';
import { configML } from './config';
import { obterConectorML } from './conector';
import { ErroContaReconectar, obterContaML } from './contas';
import { contasParaVarrer, marcarContaIndisponivel } from './contas-bitbrain';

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

const aLer = (conta: string | null) => and(daConta(conta), isNull(reclamacoesMl.pedidoLidoEm));

/** As contas que a busca pode ler agora: as da varredura (bitbrain) ou a conta única ATIVA (api: `null`). */
async function contasDaBusca(db: DbOuTx): Promise<(string | null)[]> {
  if (configML().modo === 'bitbrain') return (await contasParaVarrer(db)).map((c) => c.empresa);
  return (await obterContaML(db))?.situacao === 'ATIVA' ? [null] : [];
}

async function temReclamacaoALer(db: DbOuTx, conta: string | null): Promise<boolean> {
  const [linha] = await db.select({ um: sql<number>`1` }).from(reclamacoesMl).where(aLer(conta)).limit(1);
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
    if (!(await temReclamacaoALer(db, conta))) continue;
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

export type ResultadoBuscaPedidos = { lidas: number; comPedido: number; semPedido: number; parada: 'fim' | 'lote' | 'prazo' | 'sem_conector' | 'conta' };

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

/** O aviso da rota sem o caminho vai ao log uma vez por processo. */
let avisouRota = false;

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
  const resultado: ResultadoBuscaPedidos = { lidas: 0, comPedido: 0, semPedido: 0, parada: 'fim' };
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
    .select({ claimId: reclamacoesMl.claimId })
    .from(reclamacoesMl)
    .where(aLer(conta))
    .orderBy(sql`${reclamacoesMl.atualizadaNoMlEm} desc nulls last`, desc(reclamacoesMl.sincronizadaEm), asc(reclamacoesMl.claimId))
    .limit(lote);
  const ritmo = criarRitmo(o.intervaloMs ?? INTERVALO_CHAMADAS_MS, o.esperar);
  for (const { claimId } of linhas) {
    if (relogio() - inicio >= (o.prazoMs ?? PRAZO_LOTE_MS)) return { ...resultado, parada: 'prazo' };
    await ritmo();
    let pedido: string | null;
    try {
      pedido = await conector.obterPedidoDaReclamacao(claimId);
    } catch (erro) {
      if (erro instanceof ErroContaReconectar) return { ...resultado, parada: 'conta' };
      if (erro instanceof ErroBitbrain && erro.motivo === 'empresa' && conta) {
        logErroML('pedido da reclamação', erro, { reclamacaoId: claimId });
        await marcarContaIndisponivel(db, conta);
        return { ...resultado, parada: 'conta' };
      }
      // A rota recusou o caminho: nada a fazer até o Bitbrain liberar (o caminho da reclamação já é usado pela sincronização).
      if (erro instanceof ErroBitbrain && erro.motivo === 'caminho') {
        if (!avisouRota) {
          avisouRota = true;
          logErroML('pedido da reclamação', erro, { reclamacaoId: claimId });
        }
        return { ...resultado, parada: 'conta' };
      }
      if (!ehRecusaDefinitiva(erro) && !(erro instanceof ErroFormatoML)) throw erro;
      logErroML('pedido da reclamação', erro, { reclamacaoId: claimId });
      pedido = null;
    }
    await gravarLida(db, claimId, pedido, o.agora);
    resultado.lidas += 1;
    if (pedido) resultado.comPedido += 1;
    else resultado.semPedido += 1;
  }
  return { ...resultado, parada: linhas.length >= lote ? 'lote' : 'fim' };
}
