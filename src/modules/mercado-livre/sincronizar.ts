import { and, asc, eq, isNull, ne, notInArray, sql } from 'drizzle-orm';
import { logErroML } from '@/conectores/marketplace/mercadolivre/erros';
import { ErroFormatoML } from '@/conectores/marketplace/mercadolivre/mapeamento';
import type { DadosDevolucaoML } from '@/conectores/marketplace/mercadolivre/tipos';
import type { DevolucaoExterna } from '@/conectores/marketplace/tipos';
import type { DbOuTx } from '@/db/client';
import { contestacoesCanal, devolucoes, reclamacoesMl, vendasMl } from '@/db/schema';
import { devolucaoVisivel } from '@/modules/apagadas/filtro';
import { normalizarSku } from '@/modules/catalogo/documentos';
import { criarDevolucao, type DadosCanal, type DadosNovaDevolucao } from '@/modules/devolucoes/criar';
import type { StatusDevolucao } from '@/modules/devolucoes/dominio';
import { normalizarRastreio } from '@/modules/devolucoes/rastreio';
import { exigirTransicao } from '@/modules/devolucoes/transicoes';
import type { Fila } from '@/modules/fila/fila';
import { registrarEvento } from '@/modules/historico/eventos';
import { mensagemDoErro } from '@/lib/log';
import { rotuloStatusML } from './dominio';
import { empresaDaConta } from '@/modules/empresas/contas';
import { motivoEmCache } from './motivos';
import { cadastrarProdutosDosAnuncios, ligarItensSemProduto } from './produtos-anuncio';
import { ANTES_DA_CHEGADA, encerradaNoML, proximoStatusML } from './status';

const ENCERRADAS: StatusDevolucao[] = ['CANCELADA', 'EXTRAVIADA', 'CONCLUIDA'];
/** Depois da conferência o resultado (OK ou contestação) já devia ter ido ao ML (decisão 11 do plano). */
const DEPOIS_DA_CONFERENCIA: StatusDevolucao[] = ['AGUARDANDO_NF', 'CONCLUIDA'];

export type ResultadoAplicacao =
  | { acao: 'sem_devolucao' }
  | { acao: 'so_consulta'; motivo: 'low_cost' | 'encerrada_no_ml' }
  | { acao: 'criada' | 'vinculada' | 'atualizada'; devolucaoId: string; codigo: string; status: StatusDevolucao };

type Atual = {
  id: string;
  codigo: string;
  reclamacaoId: string | null;
  status: StatusDevolucao;
  statusCanal: string | null;
  rastreio: string | null;
  transportadora: string | null;
  entregueSegundoCanalEm: Date | null;
  pedidosExternos: string[];
};

const COLUNAS = {
  id: devolucoes.id,
  codigo: devolucoes.codigo,
  reclamacaoId: devolucoes.reclamacaoId,
  status: devolucoes.status,
  statusCanal: devolucoes.statusCanal,
  rastreio: devolucoes.rastreio,
  transportadora: devolucoes.transportadora,
  entregueSegundoCanalEm: devolucoes.entregueSegundoCanalEm,
  pedidosExternos: devolucoes.pedidosExternos,
};

function rastreioDe(d: DevolucaoExterna): string | null {
  return d.rastreio ? normalizarRastreio(d.rastreio) || null : null;
}

function unir(a: string[], b: string[]): string[] {
  return [...new Set([...a, ...b])];
}

/**
 * O motivo do ML só entra no "Motivo do cliente" vazio (nulo ou só espaço, tab e quebra de linha): o digitado à mão
 * ou vindo da planilha nunca é sobrescrito.
 */
function motivoSeVazio(motivo: string | null) {
  return motivo
    ? { motivoCliente: sql<string>`case when nullif(btrim(${devolucoes.motivoCliente}, ' ' || chr(9) || chr(10) || chr(13)), '') is null then ${motivo} else ${devolucoes.motivoCliente} end` }
    : {};
}

/** Contrato §5.5: canal MERCADO_LIVRE, pedido = pedidos[0], itens pelo seller_sku (somados por SKU). */
export function dadosNovaDevolucao(d: DevolucaoExterna, motivoCliente: string | null = null): DadosNovaDevolucao {
  const pedido = d.pedidos[0];
  if (!pedido) throw new ErroFormatoML('devolução', 'sem número de pedido');
  const porSku = new Map<string, number>();
  for (const item of d.itens) {
    const sku = normalizarSku(item.sku);
    porSku.set(sku, (porSku.get(sku) ?? 0) + item.quantidade);
  }
  return {
    canal: 'MERCADO_LIVRE',
    pedido,
    reclamacaoId: d.reclamacaoId,
    rastreio: rastreioDe(d),
    transportadora: d.transportadora,
    motivoCliente,
    postadaEm: null,
    itens: [...porSku].map(([sku, quantidade]) => ({ sku, quantidade })),
  };
}

export function dadosCanal(d: DevolucaoExterna): DadosCanal {
  return {
    devolucaoExternaId: d.devolucaoExternaId,
    tipo: d.tipo,
    pedidos: d.pedidos,
    statusCanal: d.statusCanal,
    entregueSegundoCanalEm: d.entregueEm,
    prazoConferenciaCanal: d.prazoConferencia,
  };
}

async function evento(
  tx: DbOuTx,
  devolucaoId: string,
  acao: string,
  agora: Date,
  extra: { de?: string | null; para?: string | null; dados?: Record<string, unknown> } = {},
): Promise<void> {
  await registrarEvento(tx, { entidade: 'devolucao', entidadeId: devolucaoId, acao, usuarioId: null, em: agora, ...extra });
}

/**
 * Ficha da venda (extra, emenda E27): o básico de cada pedido lido, uma linha por pedido. Regra da D8 no conflito: o
 * que veio vazio não apaga o que já havia (os itens só trocam por uma lista com algum item); o que veio preenchido
 * acompanha o ML. Num savepoint: um erro aqui fica no log e não derruba a sincronização da devolução.
 */
async function gravarVendas(tx: DbOuTx, dados: DadosDevolucaoML, agora: Date, conta: string | null): Promise<void> {
  // Um pedido uma vez só (o ON CONFLICT não aceita a mesma linha duas vezes), em ordem: duas transações travam na mesma ordem.
  const vendas = [...new Map(dados.vendas.map((v) => [v.pedidoId, v])).values()].sort((a, b) => a.pedidoId.localeCompare(b.pedidoId));
  if (vendas.length === 0) return;
  try {
    await tx.transaction(async (sp) => {
      await sp
        .insert(vendasMl)
        .values(
          vendas.map((v) => ({
            pedidoId: v.pedidoId,
            conta,
            vendidaEm: v.vendidaEm,
            situacao: v.situacao,
            situacaoEnvio: v.situacaoEnvio,
            itens: v.itens,
            atualizadaEm: agora,
          })),
        )
        .onConflictDoUpdate({
          target: vendasMl.pedidoId,
          set: {
            conta: sql`coalesce(excluded."conta", ${vendasMl.conta})`,
            vendidaEm: sql`coalesce(excluded."vendida_em", ${vendasMl.vendidaEm})`,
            situacao: sql`coalesce(excluded."situacao", ${vendasMl.situacao})`,
            situacaoEnvio: sql`coalesce(excluded."situacao_envio", ${vendasMl.situacaoEnvio})`,
            itens: sql`case when jsonb_array_length(excluded."itens") > 0 then excluded."itens" else ${vendasMl.itens} end`,
            atualizadaEm: sql`excluded."atualizada_em"`,
          },
        });
    });
  } catch (erro) {
    logErroML('ficha da venda', new Error(mensagemDoErro(erro)), { reclamacaoId: dados.reclamacaoId });
  }
}

async function gravarReclamacao(tx: DbOuTx, dados: DadosDevolucaoML, devolucaoId: string | null, agora: Date, conta: string | null): Promise<void> {
  const x = dados.extras;
  const valores = {
    returnId: dados.devolucao?.devolucaoExternaId ?? null,
    motivoId: dados.motivoId,
    subtipo: dados.subtipo,
    statusReclamacao: dados.statusReclamacao,
    statusDevolucao: dados.statusDevolucao,
    devolucaoId,
    atualizadaNoMlEm: dados.atualizadaEm,
    sincronizadaEm: agora,
    acaoPendente: x.acaoPendente,
    urgente: x.urgente,
    afetaReputacao: x.afetaReputacao,
    ehFull: x.ehFull,
    triagemCondicao: x.triagemCondicao,
    triagemEtapa: x.triagemEtapa,
    dinheiro: x.dinheiro,
    // (extra, 11/12) Null = não lidas nesta vez: o conflito mantém as de antes.
    mensagensComprador: dados.mensagensComprador ?? null,
    // (extra, 14/12) Lidas (com a mediação do ML): a releitura das reclamações não as lê de novo.
    ...(dados.mensagensComprador != null ? { mensagensLidasEm: agora } : {}),
    // (extra, 14/12) O chat do pós-venda (caminho 16): null = não lido nesta vez, o conflito mantém o de antes.
    chatPosVenda: dados.chatPosVenda ?? null,
    ...(dados.chatPosVenda != null ? { chatPosVendaLidoEm: agora } : {}),
    // (extra, 14/12) O pedido da reclamação (item da Retirada do Full). Lida por um conector que diz o pedido, a reclamação fica
    // marcada como lida (a busca das antigas não a relê); null não apaga o pedido já conhecido.
    pedidoId: dados.pedidoId ?? null,
    ...(dados.pedidoId !== undefined ? { pedidoLidoEm: agora } : {}),
    ...(conta ? { conta } : {}),
  };
  await tx
    .insert(reclamacoesMl)
    .values({ claimId: dados.reclamacaoId, ...valores })
    .onConflictDoUpdate({
      target: reclamacoesMl.claimId,
      set: {
        ...valores,
        // E26: a reclamação lida sem a parte da devolução (o ML nem sempre a traz) não desfaz a ligação nem apaga o que
        // se sabia da devolução. Desligada, a devolução saía do filtro de reputação, das respostas a dar e da conta certa.
        devolucaoId: sql`coalesce(excluded."devolucao_id", ${reclamacoesMl.devolucaoId})`,
        returnId: sql`coalesce(excluded."return_id", ${reclamacoesMl.returnId})`,
        subtipo: sql`coalesce(excluded."subtipo", ${reclamacoesMl.subtipo})`,
        statusDevolucao: sql`coalesce(excluded."status_devolucao", ${reclamacoesMl.statusDevolucao})`,
        // D8: uma leitura opcional recusada (nulo) não apaga o que o ML já tinha dito. Urgente e ação seguem o ML.
        afetaReputacao: sql`coalesce(excluded."afeta_reputacao", ${reclamacoesMl.afetaReputacao})`,
        ehFull: sql`coalesce(excluded."eh_full", ${reclamacoesMl.ehFull})`,
        triagemCondicao: sql`coalesce(excluded."triagem_condicao", ${reclamacoesMl.triagemCondicao})`,
        triagemEtapa: sql`coalesce(excluded."triagem_etapa", ${reclamacoesMl.triagemEtapa})`,
        dinheiro: sql`coalesce(excluded."dinheiro", ${reclamacoesMl.dinheiro})`,
        mensagensComprador: sql`coalesce(excluded."mensagens_comprador", ${reclamacoesMl.mensagensComprador})`,
        mensagensLidasEm: sql`coalesce(excluded."mensagens_lidas_em", ${reclamacoesMl.mensagensLidasEm})`,
        chatPosVenda: sql`coalesce(excluded."chat_pos_venda", ${reclamacoesMl.chatPosVenda})`,
        chatPosVendaLidoEm: sql`coalesce(excluded."chat_pos_venda_lido_em", ${reclamacoesMl.chatPosVendaLidoEm})`,
        pedidoId: sql`coalesce(excluded."pedido_id", ${reclamacoesMl.pedidoId})`,
        pedidoLidoEm: sql`coalesce(excluded."pedido_lido_em", ${reclamacoesMl.pedidoLidoEm})`,
      },
    });
  // Ficha da venda (E27): só os pedidos das devoluções do sistema (o low_cost e a reclamação sem devolução ficam de fora).
  if (devolucaoId) await gravarVendas(tx, dados, agora, conta);
}

async function atualizar(tx: DbOuTx, atual: Atual, d: DevolucaoExterna, motivo: string | null, agora: Date): Promise<void> {
  const antesDaChegada = ANTES_DA_CHEGADA.includes(atual.status);
  const rastreio = rastreioDe(d);
  await tx
    .update(devolucoes)
    .set({
      statusCanal: d.statusCanal,
      prazoConferenciaCanal: d.prazoConferencia,
      tipo: d.tipo,
      pedidosExternos: unir(atual.pedidosExternos, d.pedidos),
      entregueSegundoCanalEm: atual.entregueSegundoCanalEm ?? d.entregueEm,
      // Antes da chegada o rastreio acompanha o ML (o reenvio da triagem traz um rastreio novo); depois, vale o lido na recepção.
      ...(antesDaChegada && rastreio ? { rastreio, transportadora: d.transportadora ?? atual.transportadora } : {}),
      ...motivoSeVazio(motivo),
      atualizadaEm: agora,
    })
    .where(eq(devolucoes.id, atual.id));
  // O due_date do ML costuma aparecer só depois da entrega: a contestação ainda aberta acompanha o prazo da devolução.
  if (d.prazoConferencia !== null) {
    await tx
      .update(contestacoesCanal)
      .set({ prazo: d.prazoConferencia, atualizadaEm: agora })
      .where(and(eq(contestacoesCanal.devolucaoId, atual.id), ne(contestacoesCanal.status, 'ENVIADA')));
  }
  if (atual.statusCanal !== d.statusCanal) {
    await evento(tx, atual.id, antesDaChegada ? 'ml_status_atualizado' : 'ml_status_apos_chegada', agora, {
      dados: { statusCanalAnterior: atual.statusCanal, statusCanal: d.statusCanal },
    });
  }
  if (!atual.entregueSegundoCanalEm && d.entregueEm) await evento(tx, atual.id, 'ml_entregue', agora, { dados: { entregueEm: d.entregueEm.toISOString() } });
}

/**
 * D9: devolução manual (ou de planilha) ativa do mesmo pedido no ML, ainda sem id externo. (extra, E29) A apagada fica de
 * fora: a reclamação nova não se liga a ela e vira a devolução do ML. A devolução do ML apagada continua achada pelo
 * `devolucao_externa_id` em `aplicarReclamacao` (sem filtro), sem criar outra e sem limpar `apagada_em`.
 */
async function manualDoPedido(tx: DbOuTx, pedidos: string[]): Promise<Atual | null> {
  if (pedidos.length === 0) return null;
  const [d] = await tx
    .select(COLUNAS)
    .from(devolucoes)
    .where(
      and(
        eq(devolucoes.canal, 'MERCADO_LIVRE'),
        isNull(devolucoes.devolucaoExternaId),
        ne(devolucoes.origem, 'API'),
        notInArray(devolucoes.status, ENCERRADAS),
        devolucaoVisivel,
        sql`${devolucoes.pedidosExternos} && ARRAY[${sql.join(
          pedidos.map((p) => sql`${p}`),
          sql`, `,
        )}]::text[]`,
      ),
    )
    .orderBy(asc(devolucoes.numero))
    .limit(1);
  return d ?? null;
}

async function vincular(tx: DbOuTx, manual: Atual, d: DevolucaoExterna, motivo: string | null, agora: Date): Promise<boolean> {
  const [vinculada] = await tx
    .update(devolucoes)
    .set({
      devolucaoExternaId: d.devolucaoExternaId,
      // O ML é a fonte: o texto digitado à mão não pode apontar os anexos e os motivos para outra reclamação.
      reclamacaoId: d.reclamacaoId,
      tipo: d.tipo,
      statusCanal: d.statusCanal,
      prazoConferenciaCanal: d.prazoConferencia,
      entregueSegundoCanalEm: manual.entregueSegundoCanalEm ?? d.entregueEm,
      rastreio: manual.rastreio ?? rastreioDe(d),
      transportadora: manual.transportadora ?? d.transportadora,
      pedidosExternos: unir(manual.pedidosExternos, d.pedidos),
      ...motivoSeVazio(motivo),
      atualizadaEm: agora,
    })
    .where(and(eq(devolucoes.id, manual.id), isNull(devolucoes.devolucaoExternaId)))
    .returning({ id: devolucoes.id });
  if (!vinculada) return false;
  await evento(tx, manual.id, 'ml_vinculada', agora, {
    dados: {
      devolucaoExternaId: d.devolucaoExternaId,
      reclamacaoId: d.reclamacaoId,
      ...(manual.reclamacaoId && manual.reclamacaoId !== d.reclamacaoId ? { reclamacaoIdManual: manual.reclamacaoId } : {}),
    },
  });
  if (!manual.entregueSegundoCanalEm && d.entregueEm) await evento(tx, manual.id, 'ml_entregue', agora, { dados: { entregueEm: d.entregueEm.toISOString() } });
  return true;
}

async function aplicarStatus(tx: DbOuTx, alvo: Atual, d: DevolucaoExterna, agora: Date): Promise<StatusDevolucao> {
  const para = proximoStatusML(alvo.status, d);
  if (!para) return alvo.status;
  exigirTransicao({ de: alvo.status, para, ator: 'SISTEMA' });
  const [mudou] = await tx
    .update(devolucoes)
    .set({ status: para, atualizadaEm: agora })
    .where(and(eq(devolucoes.id, alvo.id), eq(devolucoes.status, alvo.status)))
    .returning({ id: devolucoes.id });
  // Outra ação mudou o status no meio (ex.: a recepção leu o rastreio): vale a dela.
  if (!mudou) return alvo.status;
  const encerrada = para === 'CANCELADA' || para === 'EXTRAVIADA';
  const acao = para === 'NO_CD_MARKETPLACE' ? 'ml_no_cd' : para === 'PENDENTE_CHEGADA' ? 'ml_reenviada_ao_vendedor' : para === 'CANCELADA' ? 'cancelada' : 'extraviada';
  await evento(tx, alvo.id, acao, agora, {
    de: alvo.status,
    para,
    dados: encerrada ? { motivo: `Status no Mercado Livre: ${rotuloStatusML(d.statusCanal)}` } : { statusCanal: d.statusCanal },
  });
  return para;
}

/**
 * Produtos do ML (extra, emenda E22) num savepoint: um erro aqui fica no log e não impede a devolução de sincronizar.
 */
async function produtosDosAnuncios(tx: DbOuTx, dados: DadosDevolucaoML, agora: Date): Promise<void> {
  if (dados.produtos.length === 0) return;
  try {
    await tx.transaction((sp) => cadastrarProdutosDosAnuncios(sp, dados.produtos, agora, { reclamacaoId: dados.reclamacaoId }));
  } catch (erro) {
    logErroML('produtos do anúncio', new Error(mensagemDoErro(erro)), { reclamacaoId: dados.reclamacaoId });
  }
}

/** A ligação dos itens antigos também num savepoint: um deadlock com a conferência não derruba a sincronização. */
async function ligarItensAntigos(tx: DbOuTx, devolucaoId: string, reclamacaoId: string): Promise<void> {
  try {
    await tx.transaction((sp) => ligarItensSemProduto(sp, devolucaoId));
  } catch (erro) {
    logErroML('ligar itens ao produto', new Error(mensagemDoErro(erro)), { reclamacaoId });
  }
}

/**
 * Aplica no sistema o que o ML mostra de uma reclamação (contrato §5.5). Numa transação com trava por reclamação
 * (espaço 3 das travas do sistema: o 1 é do rastreio e o 2 da gestão de usuários).
 */
export async function aplicarReclamacao(db: DbOuTx, dados: DadosDevolucaoML, agora: Date, fila?: Fila, conta: string | null = null): Promise<ResultadoAplicacao> {
  return db.transaction(async (tx): Promise<ResultadoAplicacao> => {
    await tx.execute(sql`select pg_advisory_xact_lock(3, hashtext(${`reclamacao:${dados.reclamacaoId}`}))`);
    const d = dados.devolucao;
    if (!d) {
      await gravarReclamacao(tx, dados, null, agora, conta);
      return { acao: 'sem_devolucao' };
    }
    // O texto já foi buscado e guardado no cache antes da transação (tarefas.ts); aqui só é lido.
    const motivo = await motivoEmCache(tx, dados.motivoId);
    const [existente] = await tx
      .select(COLUNAS)
      .from(devolucoes)
      .where(and(eq(devolucoes.canal, 'MERCADO_LIVRE'), eq(devolucoes.devolucaoExternaId, d.devolucaoExternaId)))
      .limit(1);
    let acao: 'criada' | 'vinculada' | 'atualizada';
    let alvoId: string;
    if (existente) {
      await atualizar(tx, existente, d, motivo, agora);
      await produtosDosAnuncios(tx, dados, agora);
      await ligarItensAntigos(tx, existente.id, dados.reclamacaoId);
      acao = 'atualizada';
      alvoId = existente.id;
    } else {
      const manual = d.semEnvioFisico ? null : await manualDoPedido(tx, d.pedidos);
      if (manual && (await vincular(tx, manual, d, motivo, agora))) {
        await produtosDosAnuncios(tx, dados, agora);
        await ligarItensAntigos(tx, manual.id, dados.reclamacaoId);
        acao = 'vinculada';
        alvoId = manual.id;
      } else if (d.semEnvioFisico || encerradaNoML(d)) {
        await gravarReclamacao(tx, dados, null, agora, conta);
        return { acao: 'so_consulta', motivo: d.semEnvioFisico ? 'low_cost' : 'encerrada_no_ml' };
      } else {
        // Antes dos itens: assim eles já nascem com o produto esperado (criarDevolucao procura pelo SKU).
        await produtosDosAnuncios(tx, dados, agora);
        const empresaId = await empresaDaConta(tx, conta);
        const criada = await criarDevolucao(tx, dadosNovaDevolucao(d, motivo), { origem: 'API', usuario: null, canal: dadosCanal(d), agora, empresaId });
        if (d.entregueEm) await evento(tx, criada.id, 'ml_entregue', agora, { dados: { entregueEm: d.entregueEm.toISOString() } });
        acao = 'criada';
        alvoId = criada.id;
      }
    }
    const [alvo] = await tx.select(COLUNAS).from(devolucoes).where(eq(devolucoes.id, alvoId));
    const status = await aplicarStatus(tx, alvo, d, agora);
    await gravarReclamacao(tx, dados, alvo.id, agora, conta);
    if (acao === 'vinculada' && fila && DEPOIS_DA_CONFERENCIA.includes(status)) {
      // Chave diferente da do fim da conferência (`devolucaoId`), que já foi usada e ficou só com o evento "sem vínculo"
      // (contrato §10, E4). O vínculo acontece uma vez por devolução.
      await fila.enviar('ml.enviar-resultado', { devolucaoId: alvo.id }, { tx, chaveUnica: `${alvo.id}:vinculo` });
    }
    return { acao, devolucaoId: alvo.id, codigo: alvo.codigo, status };
  });
}
