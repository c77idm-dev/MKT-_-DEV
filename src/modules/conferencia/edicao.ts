import { and, eq, ne, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { devolucoes, itensDevolucao } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { FLUXO_E34 } from '@/modules/devolucoes/dominio';
import { exigirTransicao } from '@/modules/devolucoes/transicoes';
import { exigirAcessoDevolucao } from '@/modules/empresas/acesso';
import { registrarEvento } from '@/modules/historico/eventos';
import { registrarEdicaoDoPacote } from './dados-versao';
import { ErroConferencia } from './erros';
import { validarItemV2, type EntradaItemV2 } from './regras-v2';
import { exigirConferente, exigirEdicaoDepoisDoEnvio } from './trava';

export type { EntradaItemV2 } from './regras-v2';

const MENSAGEM_OUTRA_PESSOA = 'Outra pessoa editou esta devolução agora. Confira os dados e edite de novo.';
const NAO_ENCONTRADA = 'Unidade não encontrada nesta devolução.';

/** Os campos que mudaram, para o histórico ("serial:unidade 2", "ausente:unidade 1"…). */
function camposMudados(
  antes: { serial: string | null; loteFabricacao: string | null; validade: string | null; observacao: string | null; motivo: string | null; unidade: number },
  depois: { serial: string | null; loteFabricacao: string | null; validade: string | null; observacao: string | null; motivo: string | null },
): string[] {
  const u = `unidade ${antes.unidade}`;
  const lista: string[] = [];
  if (antes.serial !== depois.serial) lista.push(`serial:${u}`);
  if (antes.loteFabricacao !== depois.loteFabricacao) lista.push(`lote:${u}`);
  if (antes.validade !== depois.validade) lista.push(`validade:${u}`);
  if (antes.observacao !== depois.observacao) lista.push(`observacao:${u}`);
  if ((antes.motivo === 'AUSENTE') !== (depois.motivo === 'AUSENTE')) lista.push(`ausente:${u}`);
  return lista;
}

/**
 * (extra, E34) Dados de uma unidade durante a conferência do fluxo novo (contrato §8.2): S/N, lote, validade, observação e
 * "Ausente", sem destino (o Gestor decide). Mesma trava da v1 (`exigirConferente`); a unidade continua PENDENTE.
 */
export async function salvarItemV2(db: Db, devolucaoId: string, itemId: string, entrada: EntradaItemV2, usuario: UsuarioSessao, agora: Date = new Date()): Promise<void> {
  const { colunas, erros } = validarItemV2(entrada);
  if (!colunas) throw new ErroConferencia(erros.join('; '));
  await db.transaction(async (tx) => {
    const d = await exigirConferente(tx, devolucaoId, usuario);
    if (d.fluxoVersao !== FLUXO_E34) throw new ErroConferencia('Esta devolução segue o fluxo antigo.');
    await exigirAcessoDevolucao(tx, usuario, devolucaoId);
    const [antes] = await tx
      .select({
        serial: itensDevolucao.serial,
        loteFabricacao: itensDevolucao.loteFabricacao,
        validade: itensDevolucao.validade,
        observacao: itensDevolucao.observacao,
        motivo: itensDevolucao.motivo,
        unidade: itensDevolucao.unidade,
      })
      .from(itensDevolucao)
      .where(and(eq(itensDevolucao.id, itemId), eq(itensDevolucao.devolucaoId, devolucaoId), eq(itensDevolucao.status, 'PENDENTE')));
    if (!antes) throw new ErroConferencia(NAO_ENCONTRADA);
    const campos = camposMudados(antes, colunas);
    if (campos.length === 0) return;
    await tx.update(itensDevolucao).set(colunas).where(and(eq(itensDevolucao.id, itemId), eq(itensDevolucao.devolucaoId, devolucaoId)));
    await registrarEdicaoDoPacote(tx, devolucaoId, usuario, campos, agora);
  });
}

/**
 * (extra, E34) O Operador edita uma unidade depois do envio (contrato §2 e §8.2; R9-8 otimista por `dados_versao`):
 * - AGUARDANDO_ANALISE: grava, `dados_versao + 1`, evento `pacote_editado_pelo_operador`;
 * - AGUARDANDO_GUARDAR: também `editada_apos_decisao_em` (o "Guardei" espera o Gestor aceitar); se a edição troca o "Ausente"
 *   de alguma unidade, a devolução volta a AGUARDANDO_ANALISE (a decisão antiga fica no evento `analise_reaberta_por_edicao`)
 *   e os destinos das unidades presentes são apagados (o Gestor decide de novo).
 * `dadosVersao` é a versão que a tela mostrou: diferente da do banco, recusa ("outra pessoa editou").
 */
export async function editarUnidadeDepoisDoEnvio(
  db: Db,
  p: { devolucaoId: string; itemId: string; dadosVersao: number; entrada: EntradaItemV2 },
  usuario: UsuarioSessao,
  agora: Date = new Date(),
): Promise<{ dadosVersao: number; voltouParaAnalise: boolean }> {
  const { colunas, erros } = validarItemV2(p.entrada);
  if (!colunas) throw new ErroConferencia(erros.join('; '));
  return db.transaction(async (tx) => {
    const d = await exigirEdicaoDepoisDoEnvio(tx, p.devolucaoId, usuario);
    if (d.dadosVersao !== p.dadosVersao) throw new ErroConferencia(MENSAGEM_OUTRA_PESSOA);
    const [antes] = await tx
      .select({
        serial: itensDevolucao.serial,
        loteFabricacao: itensDevolucao.loteFabricacao,
        validade: itensDevolucao.validade,
        observacao: itensDevolucao.observacao,
        motivo: itensDevolucao.motivo,
        destino: itensDevolucao.destino,
        unidade: itensDevolucao.unidade,
      })
      .from(itensDevolucao)
      .where(and(eq(itensDevolucao.id, p.itemId), eq(itensDevolucao.devolucaoId, p.devolucaoId), eq(itensDevolucao.status, 'PENDENTE')));
    if (!antes) throw new ErroConferencia(NAO_ENCONTRADA);
    const campos = camposMudados(antes, colunas);
    if (campos.length === 0) return { dadosVersao: d.dadosVersao, voltouParaAnalise: false };
    const trocouAusente = (antes.motivo === 'AUSENTE') !== (colunas.motivo === 'AUSENTE');
    const voltar = d.status === 'AGUARDANDO_GUARDAR' && trocouAusente;

    // Depois da decisão, sem troca do "Ausente", a unidade presente mantém o destino e o motivo que o Gestor deu.
    const manterDecisao = d.status === 'AGUARDANDO_GUARDAR' && !trocouAusente;
    await tx
      .update(itensDevolucao)
      .set(manterDecisao ? { serial: colunas.serial, loteFabricacao: colunas.loteFabricacao, validade: colunas.validade, observacao: colunas.observacao } : colunas)
      .where(and(eq(itensDevolucao.id, p.itemId), eq(itensDevolucao.devolucaoId, p.devolucaoId)));

    if (!voltar) {
      const nova = await registrarEdicaoDoPacote(tx, p.devolucaoId, usuario, campos, agora);
      return { dadosVersao: nova ?? d.dadosVersao, voltouParaAnalise: false };
    }

    // Volta à análise: guarda a decisão antiga no evento e apaga os destinos (o Gestor decide de novo, contrato §2).
    exigirTransicao({ de: 'AGUARDANDO_GUARDAR', para: 'AGUARDANDO_ANALISE', ator: usuario.perfil });
    const decisaoAnterior = await tx
      .select({ itemId: itensDevolucao.id, unidade: itensDevolucao.unidade, destino: itensDevolucao.destino, motivo: itensDevolucao.motivo })
      .from(itensDevolucao)
      .where(eq(itensDevolucao.devolucaoId, p.devolucaoId))
      .orderBy(itensDevolucao.unidade);
    await tx
      .update(itensDevolucao)
      .set({ destino: null, motivo: null })
      .where(and(eq(itensDevolucao.devolucaoId, p.devolucaoId), ne(sql`coalesce(${itensDevolucao.motivo}::text, '')`, 'AUSENTE')));
    const [nova] = await tx
      .update(devolucoes)
      .set({ status: 'AGUARDANDO_ANALISE', dadosVersao: sql`${devolucoes.dadosVersao} + 1`, editadaAposDecisaoEm: null, atualizadaEm: agora })
      .where(eq(devolucoes.id, p.devolucaoId))
      .returning({ dadosVersao: devolucoes.dadosVersao });
    await registrarEvento(tx, {
      entidade: 'devolucao',
      entidadeId: p.devolucaoId,
      acao: 'pacote_editado_pelo_operador',
      usuarioId: usuario.id,
      em: agora,
      dados: { campos, aposDecisao: true, dadosVersao: nova.dadosVersao },
    });
    await registrarEvento(tx, {
      entidade: 'devolucao',
      entidadeId: p.devolucaoId,
      acao: 'analise_reaberta_por_edicao',
      de: 'AGUARDANDO_GUARDAR',
      para: 'AGUARDANDO_ANALISE',
      usuarioId: usuario.id,
      em: agora,
      dados: { decisaoAnterior, decisaoVersao: d.decisaoVersao, dadosVersao: nova.dadosVersao },
    });
    return { dadosVersao: nova.dadosVersao, voltouParaAnalise: true };
  });
}
