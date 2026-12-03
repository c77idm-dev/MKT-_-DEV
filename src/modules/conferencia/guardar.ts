import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { devolucoes, evidencias } from '@/db/schema';
import { pode } from '@/modules/auth/permissoes';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { FLUXO_E34 } from '@/modules/devolucoes/dominio';
import { exigirTransicao } from '@/modules/devolucoes/transicoes';
import { exigirAcessoDevolucao } from '@/modules/empresas/acesso';
import { finalizarConferencia } from './concluir';
import { ErroConferencia } from './erros';
import { unidadesDaDevolucao } from './itens';
import { travarComEsperaCurta } from './trava';

export const MENSAGEM_DECISAO_MUDOU = 'A decisão mudou. Confira e guarde de novo.';
export const MENSAGEM_AGUARDE_GESTOR = 'Aguarde o Gestor confirmar a edição.';
export const MENSAGEM_EDITADA = 'A devolução foi editada. Confira e guarde de novo.';
export const MENSAGEM_FALTA_FOTO_GUARDADO = 'Tire a foto do produto guardado no estoque.';

/**
 * (extra, E34) "Guardei no estoque" (contrato §8.2, R4, R11-a, decisão 7): AGUARDANDO_GUARDAR → AGUARDANDO_NF, pelo Operador
 * (ou Gestor) que acessa a empresa. Lê com trava de espera curta e recusa:
 * - edição do Operador depois da decisão ainda não aceita pelo Gestor (`editada_apos_decisao_em`);
 * - `decisaoVersao` ou `dadosVersao` diferentes das que a tela mostrou (o Gestor mudou a decisão, alguém editou);
 * - sem a foto `GUARDADO` (recebida, processando ou pronta; a que falhou não vale).
 * Depois, o mesmo fim da conferência da v1 (`finalizarConferencia`): unidades → AGUARDANDO_NF ou AUSENTE, planilha "Volta ao
 * armazém", CONCLUIDA se tudo ausente e, no ML, a resposta (só aqui, decisão 7) com a chave da fila pela `decisao_versao` e
 * pela rodada de correção. Grava `guardada_em/por` e o evento `guardada_no_estoque` (com o SHA-256 da foto, se já processada).
 * Idempotente: repetir depois de guardado, com a mesma decisão, devolve o status atual.
 */
export async function guardarNoEstoque(
  db: Db,
  p: { devolucaoId: string; dadosVersao: number; decisaoVersao: number },
  usuario: UsuarioSessao,
  agora: Date = new Date(),
): Promise<{ status: 'AGUARDANDO_NF' | 'CONCLUIDA' }> {
  if (!pode(usuario.perfil, 'operar_devolucoes')) throw new ErroConferencia('Seu perfil não guarda devoluções.');
  exigirTransicao({ de: 'AGUARDANDO_GUARDAR', para: 'AGUARDANDO_NF', ator: usuario.perfil }, 'Seu perfil não guarda devoluções.');
  return db.transaction(async (tx) => {
    const d = await travarComEsperaCurta(tx, p.devolucaoId);
    // Contrato R4: a empresa é conferida dentro da trava (sem acesso: "Devolução não encontrada.").
    await exigirAcessoDevolucao(tx, usuario, p.devolucaoId);
    const [extra] = await tx
      .select({ editadaAposDecisaoEm: devolucoes.editadaAposDecisaoEm, guardadaEm: devolucoes.guardadaEm })
      .from(devolucoes)
      .where(eq(devolucoes.id, p.devolucaoId));
    if (d.fluxoVersao !== FLUXO_E34) throw new ErroConferencia('Esta devolução segue o fluxo antigo.');
    if ((d.status === 'AGUARDANDO_NF' || d.status === 'CONCLUIDA') && extra.guardadaEm && d.decisaoVersao === p.decisaoVersao) {
      return { status: d.status };
    }
    if (d.status === 'AGUARDANDO_ANALISE') throw new ErroConferencia('O Gestor ainda não decidiu esta devolução.');
    if (d.status !== 'AGUARDANDO_GUARDAR') throw new ErroConferencia('Esta devolução não está para guardar.');
    if (extra.editadaAposDecisaoEm) throw new ErroConferencia(MENSAGEM_AGUARDE_GESTOR);
    if (d.decisaoVersao !== p.decisaoVersao) throw new ErroConferencia(MENSAGEM_DECISAO_MUDOU);
    if (d.dadosVersao !== p.dadosVersao) throw new ErroConferencia(MENSAGEM_EDITADA);

    const [foto] = await tx
      .select({ id: evidencias.id, sha256Final: evidencias.sha256Final })
      .from(evidencias)
      .where(
        and(
          eq(evidencias.devolucaoId, p.devolucaoId),
          isNull(evidencias.itemId),
          eq(evidencias.tipo, 'GUARDADO'),
          inArray(evidencias.situacaoProcessamento, ['RECEBIDA', 'PROCESSANDO', 'PRONTA']),
        ),
      )
      .orderBy(desc(evidencias.enviadoEm))
      .limit(1);
    if (!foto) throw new ErroConferencia(MENSAGEM_FALTA_FOTO_GUARDADO);

    const itens = await unidadesDaDevolucao(tx, p.devolucaoId);
    if (itens.length === 0 || itens.some((i) => i.status !== 'PENDENTE')) throw new ErroConferencia('Esta devolução já foi guardada.');
    if (itens.some((i) => i.motivo !== 'AUSENTE' && !i.destino)) throw new ErroConferencia('A decisão do Gestor está incompleta. Fale com o Gestor.');

    const unidadesBom = itens.filter((i) => i.motivo !== 'AUSENTE' && i.destino === 'BOM').length;
    const unidadesProblema = itens.filter((i) => i.motivo !== 'AUSENTE' && i.destino === 'PROBLEMA').length;
    const ausentes = itens.filter((i) => i.motivo === 'AUSENTE').length;
    const status = await finalizarConferencia(tx, {
      devolucaoId: p.devolucaoId,
      canal: d.canal,
      itens,
      usuario,
      agora,
      de: 'AGUARDANDO_GUARDAR',
      evento: {
        acao: 'guardada_no_estoque',
        dados: { decisaoVersao: d.decisaoVersao, unidadesBom, unidadesProblema, ausentes, evidenciaId: foto.id, sha256Final: foto.sha256Final },
      },
      // Contrato R4: a chave da fila do resultado inclui a decisão guardada (e a rodada de correção do Gestor).
      chaveFila: (rodada) => `${p.devolucaoId}:guardada:${d.decisaoVersao}:${rodada}`,
      extras: { guardadaEm: agora, guardadaPor: usuario.id },
    });
    return { status };
  });
}
