import { and, count, eq, inArray, ne, sql } from 'drizzle-orm';
import type { Db, DbOuTx } from '@/db/client';
import { devolucoes, eventosHistorico, evidencias, itensDevolucao } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { lerConfiguracao } from '@/modules/configuracoes/ler';
import { exigirTransicao } from '@/modules/devolucoes/transicoes';
import { exigirTransicaoItem } from '@/modules/devolucoes/transicoes-item';
import { obterFila } from '@/modules/fila/fila';
import { registrarEvento } from '@/modules/historico/eventos';
import { ErroConclusao, ErroConferencia } from './erros';
import { unidadesDaDevolucao } from './itens';
import { pendenciasDaConclusao } from './regras';
import { exigirConferente } from './trava';

/** (extra, E29) Quantas vezes o Gestor devolveu esta devolução à conferência (reabriu ou desfez a chegada). */
async function rodadasDeCorrecao(tx: DbOuTx, devolucaoId: string): Promise<number> {
  const [{ total }] = await tx
    .select({ total: count() })
    .from(eventosHistorico)
    .where(
      and(
        eq(eventosHistorico.entidade, 'devolucao'),
        eq(eventosHistorico.entidadeId, devolucaoId),
        inArray(eventosHistorico.acao, ['conferencia_reaberta', 'chegada_desfeita']),
      ),
    );
  return total;
}

/**
 * Fim da conferência (contrato §5.4). Numa transação: unidades PENDENTE → AGUARDANDO_NF (com destino) ou AUSENTE,
 * devolução → AGUARDANDO_NF com conferida_em e, se todas forem AUSENTE, → CONCLUIDA (pelo sistema) com concluida_em.
 * Devolução do Mercado Livre: enfileira ml.enviar-resultado (o manipulador é da Fase 3).
 */
export async function concluirConferencia(
  db: Db,
  devolucaoId: string,
  usuario: UsuarioSessao,
  agora: Date = new Date(),
): Promise<{ status: 'AGUARDANDO_NF' | 'CONCLUIDA' }> {
  exigirTransicao({ de: 'EM_CONFERENCIA', para: 'AGUARDANDO_NF', ator: usuario.perfil }, 'Seu perfil não pode conferir devoluções.');
  return db.transaction(async (tx) => {
    const d = await exigirConferente(tx, devolucaoId, usuario);
    const itens = await unidadesDaDevolucao(tx, devolucaoId);
    if (itens.some((i) => i.status !== 'PENDENTE')) throw new ErroConferencia('Esta conferência já foi concluída.');
    // "Subiu" = existe a linha e o processamento não falhou (contrato §5.4).
    const subiram = await tx
      .select({ tipo: evidencias.tipo, itemId: evidencias.itemId })
      .from(evidencias)
      .where(and(eq(evidencias.devolucaoId, devolucaoId), ne(evidencias.situacaoProcessamento, 'FALHOU')));
    const config = await lerConfiguracao(tx);
    const pendencias = pendenciasDaConclusao({ itens, evidencias: subiram, videoObrigatorio: config.videoObrigatorio });
    if (pendencias.length > 0) throw new ErroConclusao(pendencias);

    for (const item of itens) {
      const para = item.motivo === 'AUSENTE' ? 'AUSENTE' : 'AGUARDANDO_NF';
      exigirTransicaoItem({ de: 'PENDENTE', para, ator: usuario.perfil });
      // Decisão 9: sem leitura de EAN, concluir confirma o produto esperado.
      const confirmarEsperado = para === 'AGUARDANDO_NF' && item.eanLido === null && item.produtoRecebidoId === null;
      await tx
        .update(itensDevolucao)
        .set({ status: para, ...(confirmarEsperado ? { produtoRecebidoId: item.produtoEsperadoId } : {}) })
        .where(eq(itensDevolucao.id, item.id));
      await registrarEvento(tx, {
        entidade: 'item',
        entidadeId: item.id,
        acao: 'item_conferido',
        de: 'PENDENTE',
        para,
        usuarioId: usuario.id,
        em: agora,
        dados: { devolucaoId, unidade: item.unidade, destino: item.destino, motivo: item.motivo },
      });
    }

    // (extra, E29, revisão) A unidade do Estoque Bom que ainda não estava na planilha Volta ao armazém entra com a data desta
    // conclusão; a que já estava (conferência reaberta e concluída de novo) mantém a primeira: o estoque não é lançado duas vezes.
    // A que não é do Estoque Bom (Problema ou ausente) fica sem data: se virar Bom depois, entra na data daquele momento.
    await tx
      .update(itensDevolucao)
      .set({
        entrouNaPlanilhaEm: sql`case when ${itensDevolucao.destino} = 'BOM' and ${itensDevolucao.status} = 'AGUARDANDO_NF'
          then coalesce(${itensDevolucao.entrouNaPlanilhaEm}, ${agora.toISOString()}::timestamptz) else null end`,
      })
      .where(eq(itensDevolucao.devolucaoId, devolucaoId));
    await tx.update(devolucoes).set({ status: 'AGUARDANDO_NF', conferidaEm: agora, atualizadaEm: agora }).where(eq(devolucoes.id, devolucaoId));
    await registrarEvento(tx, {
      entidade: 'devolucao',
      entidadeId: devolucaoId,
      acao: 'conferencia_concluida',
      de: 'EM_CONFERENCIA',
      para: 'AGUARDANDO_NF',
      usuarioId: usuario.id,
      em: agora,
    });

    let status: 'AGUARDANDO_NF' | 'CONCLUIDA' = 'AGUARDANDO_NF';
    if (itens.every((i) => i.motivo === 'AUSENTE')) {
      // Nenhuma unidade física a dar entrada (spec §5.2): o sistema conclui.
      exigirTransicao({ de: 'AGUARDANDO_NF', para: 'CONCLUIDA', ator: 'SISTEMA' });
      await tx.update(devolucoes).set({ status: 'CONCLUIDA', concluidaEm: agora, atualizadaEm: agora }).where(eq(devolucoes.id, devolucaoId));
      await registrarEvento(tx, {
        entidade: 'devolucao',
        entidadeId: devolucaoId,
        acao: 'concluida',
        de: 'AGUARDANDO_NF',
        para: 'CONCLUIDA',
        usuarioId: null,
        em: agora,
        dados: { motivo: 'Todas as unidades estavam ausentes.' },
      });
      status = 'CONCLUIDA';
    }

    if (d.canal === 'MERCADO_LIVRE') {
      // (extra, E29) Depois de o Gestor reabrir a conferência ou desfazer a chegada, a nova conclusão manda o resultado de
      // novo: a chave da fila ganha o número da rodada (a primeira continua com a chave antiga, o id da devolução).
      const rodada = await rodadasDeCorrecao(tx, devolucaoId);
      await obterFila().enviar('ml.enviar-resultado', { devolucaoId }, { tx, chaveUnica: rodada === 0 ? devolucaoId : `${devolucaoId}:${rodada}` });
    }
    return { status };
  });
}
