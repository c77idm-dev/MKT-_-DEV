import { and, eq, inArray, isNull, notInArray } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { devolucoes, evidencias } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { lerConfiguracao } from '@/modules/configuracoes/ler';
import { FLUXO_E34 } from '@/modules/devolucoes/dominio';
import { exigirTransicao } from '@/modules/devolucoes/transicoes';
import { exigirAcessoDevolucao } from '@/modules/empresas/acesso';
import { registrarEvento } from '@/modules/historico/eventos';
import { FOTOS_DO_PACOTE_V2, type TipoEvidencia } from '@/modules/midia/dominio';
import { ErroConclusao, ErroConferencia } from './erros';
import { unidadesDaDevolucao } from './itens';
import { fotosExigidasV2, pendenciasDoEnvio } from './regras-v2';
import { travarComEsperaCurta } from './trava';

export { pendenciasDoEnvio } from './regras-v2';

/** As fotos que contam no envio: as do pacote (12) e o Vídeo de Prova, sem as que falharam ou foram apagadas. */
const CONTAM: TipoEvidencia[] = [...FOTOS_DO_PACOTE_V2, 'VIDEO_PROVA'];

/**
 * (extra, E34) "Enviar para o Gestor analisar" (contrato §8.2, R4 e R9): EM_CONFERENCIA → AGUARDANDO_ANALISE.
 * Exige o fluxo 2, a trava do usuário, acesso à empresa (conferido dentro da trava, com espera curta: R4), pelo menos uma
 * unidade, as fotos exigidas (`pendenciasDoEnvio`) e todas elas PRONTAS (o Gestor decide sobre fotos processadas; R4).
 * `semDefeito`: o Operador marcou "Sem defeito" e a foto Defeito fica dispensada (R9-5; vai no evento).
 * Idempotente (R9-8): repetir em AGUARDANDO_ANALISE (duplo toque, reenvio sem sinal) devolve sucesso sem mudar nada.
 * Solta a trava (`conferente_id` nulo), sobe `dados_versao`, zera o pedido de correção do Gestor e grava `enviada_para_analise`.
 */
export async function enviarParaAnalise(
  db: Db,
  devolucaoId: string,
  usuario: UsuarioSessao,
  agora: Date = new Date(),
  opcoes: { semDefeito?: boolean } = {},
): Promise<{ dadosVersao: number }> {
  exigirTransicao({ de: 'EM_CONFERENCIA', para: 'AGUARDANDO_ANALISE', ator: usuario.perfil }, 'Seu perfil não pode conferir devoluções.');
  return db.transaction(async (tx) => {
    const d = await travarComEsperaCurta(tx, devolucaoId);
    // Contrato R4: a empresa é conferida dentro da trava (sem acesso: "Devolução não encontrada.").
    await exigirAcessoDevolucao(tx, usuario, devolucaoId);
    if (d.status === 'AGUARDANDO_ANALISE') return { dadosVersao: d.dadosVersao };
    if (d.fluxoVersao !== FLUXO_E34) throw new ErroConferencia('Esta devolução segue o fluxo antigo: conclua a conferência.');
    if (d.status !== 'EM_CONFERENCIA' || d.conferenteId !== usuario.id) {
      throw new ErroConferencia('A conferência desta devolução não está aberta por você. Abra a devolução de novo.');
    }
    const itens = await unidadesDaDevolucao(tx, devolucaoId);
    const fotos = await tx
      .select({ tipo: evidencias.tipo, situacao: evidencias.situacaoProcessamento })
      .from(evidencias)
      .where(
        and(
          eq(evidencias.devolucaoId, devolucaoId),
          isNull(evidencias.itemId),
          inArray(evidencias.tipo, CONTAM),
          notInArray(evidencias.situacaoProcessamento, ['FALHOU', 'APAGADA']),
        ),
      );
    const config = await lerConfiguracao(tx);
    const semDefeito = opcoes.semDefeito === true && !fotos.some((f) => f.tipo === 'PROD_DEFEITO');
    const pendencias = pendenciasDoEnvio({ fotos, itens, videoObrigatorio: config.videoObrigatorio, semDefeito });
    if (pendencias.length > 0) throw new ErroConclusao(pendencias);
    const exigidas = new Set<TipoEvidencia>(fotosExigidasV2({ itens, semDefeito }));
    const processando = fotos.filter((f) => exigidas.has(f.tipo) && f.situacao !== 'PRONTA').length;
    if (processando > 0) {
      throw new ErroConferencia(
        processando === 1
          ? 'Aguarde: 1 foto ainda está sendo processada. Tente de novo em instantes.'
          : `Aguarde: ${processando} fotos ainda estão sendo processadas. Tente de novo em instantes.`,
      );
    }
    const dadosVersao = d.dadosVersao + 1;
    await tx
      .update(devolucoes)
      .set({
        status: 'AGUARDANDO_ANALISE',
        enviadaAnaliseEm: agora,
        enviadaAnalisePor: usuario.id,
        dadosVersao,
        conferenteId: null,
        correcaoPedidaMotivo: null,
        correcaoPedidaEm: null,
        atualizadaEm: agora,
      })
      .where(eq(devolucoes.id, devolucaoId));
    await registrarEvento(tx, {
      entidade: 'devolucao',
      entidadeId: devolucaoId,
      acao: 'enviada_para_analise',
      de: 'EM_CONFERENCIA',
      para: 'AGUARDANDO_ANALISE',
      usuarioId: usuario.id,
      em: agora,
      dados: {
        fotos: fotos.filter((f) => f.tipo !== 'VIDEO_PROVA').length,
        unidades: itens.length,
        ausentes: itens.filter((i) => i.motivo === 'AUSENTE').length,
        dadosVersao,
        ...(semDefeito ? { semDefeito: true } : {}),
      },
    });
    return { dadosVersao };
  });
}
