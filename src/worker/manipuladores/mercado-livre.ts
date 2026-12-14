import { importarCatalogoDaConta, reimportarCatalogos } from '@/modules/mercado-livre/catalogo';
import { enviarContestacao } from '@/modules/mercado-livre/contestacoes';
import { pedirPedidosQueFaltam, procurarPedidosDasReclamacoes } from '@/modules/mercado-livre/pedidos-reclamacoes';
import { processarResultadoConferencia } from '@/modules/mercado-livre/resultado';
import { ehUltimaTentativa, renovarTokensML, sincronizarReclamacao, varrerReclamacoes } from '@/modules/mercado-livre/tarefas';
import { pedirVendasQueFaltam } from '@/modules/mercado-livre/vendas-pendentes';
import type { Manipuladores } from '../tipos';

/** Fase 3 (contrato §5.1). Cada manipulador é idempotente; lançar = nova tentativa. */
export const manipuladoresMercadoLivre: Manipuladores = {
  'ml.sincronizar-reclamacao': async ({ claimId, conta }, ctx) => {
    await sincronizarReclamacao(ctx.db, ctx.fila, claimId, ctx.agora, conta ?? null);
  },
  'ml.varredura': async (_dados, ctx) => {
    await varrerReclamacoes(ctx.db, ctx.fila, ctx.agora);
    // Ficha da venda (extra, E27): as devoluções antigas sem a venda, poucas por rodada; para sozinho quando acabam.
    await pedirVendasQueFaltam(ctx.db, ctx.fila, ctx.agora);
    // (extra, 14/12) O pedido das reclamações antigas (item da Retirada do Full): uma tarefa por conta até acabarem.
    await pedirPedidosQueFaltam(ctx.db, ctx.fila, ctx.agora);
  },
  'ml.renovar-token': async (_dados, ctx) => {
    await renovarTokensML(ctx.db, ctx.agora);
  },
  'ml.enviar-resultado': async ({ devolucaoId }, ctx) => {
    await processarResultadoConferencia(ctx.db, devolucaoId, ctx.agora);
  },
  // (extra) Catálogo do ML: com conta, importa essa conta; sem conta (a agenda semanal), pede as contas já importadas.
  'ml.catalogo': async ({ conta, pedidaEm }, ctx) => {
    if (conta && pedidaEm) await importarCatalogoDaConta(ctx.db, conta, { pedidaEm, agora: ctx.agora, ultimaTentativa: ehUltimaTentativa('ml.catalogo', ctx.tentativa) });
    else await reimportarCatalogos(ctx.db, ctx.fila, ctx.agora);
  },
  // (extra, 14/12) Um lote da busca do pedido das reclamações antigas (sem conta = o modo api).
  'ml.pedidos-reclamacoes': async ({ conta }, ctx) => {
    await procurarPedidosDasReclamacoes(ctx.db, conta ?? null, { agora: ctx.agora });
  },
  'ml.enviar-contestacao': async ({ contestacaoId }, ctx) => {
    await enviarContestacao(ctx.db, contestacaoId, { agora: ctx.agora, ultimaTentativa: ehUltimaTentativa('ml.enviar-contestacao', ctx.tentativa) });
  },
};
