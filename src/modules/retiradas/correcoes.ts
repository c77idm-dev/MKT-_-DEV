import { and, eq } from 'drizzle-orm';
import type { Db, DbOuTx } from '@/db/client';
import { evidencias, itensRetiradaFull, retiradasFull } from '@/db/schema';
import { ehUuid } from '@/lib/uuid';
import { MENSAGEM_PRAZO_VENCIDO, prazoVencido } from '@/modules/apagadas/dominio';
import { retiradaVisivel } from '@/modules/apagadas/filtro';
import { pode } from '@/modules/auth/permissoes';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { empresasPorId, exigirAcessoEmpresa, exigirAcessoRetirada } from '@/modules/empresas/acesso';
import { ErroEmpresa } from '@/modules/empresas/tipos';
import { registrarEvento } from '@/modules/historico/eventos';
import { armazenamentoDoProvedor } from '@/modules/midia/armazenamento';
import { apagarTemporario } from '@/modules/midia/temporarios';
import { ROTULO_DESTINO } from '@/modules/devolucoes/dominio';
import { validarDecisaoItem, type SituacaoRetirada } from './dominio';
import { ErroRetirada } from './erros';
import { exigirTransicaoRetirada } from './transicoes';

/**
 * Corrigir (Gestor) na Retirada do Full (extra, emenda E29, itens 7 e 8). Como na devolução: só o Gestor
 * (`administrar`), numa transação com a retirada travada (FOR UPDATE), com evento `{ antes, depois }` e recusa com a
 * mensagem do motivo.
 */
function exigirGestor(usuario: UsuarioSessao, mensagem: string): void {
  if (!pode(usuario.perfil, 'administrar')) throw new ErroRetirada(mensagem);
}

/** (extra, E34) Fora do acesso à empresa da retirada: "não encontrada", como a que não existe. */
async function travar(tx: DbOuTx, retiradaId: string, usuario: UsuarioSessao, opcoes: { incluirApagada?: boolean } = {}) {
  if (!ehUuid(retiradaId)) throw new ErroRetirada('Retirada não encontrada.');
  const [r] = await tx
    .select({
      id: retiradasFull.id,
      empresaId: retiradasFull.empresaId,
      situacao: retiradasFull.situacao,
      concluidaEm: retiradasFull.concluidaEm,
      apagadaEm: retiradasFull.apagadaEm,
      apagadaPor: retiradasFull.apagadaPor,
    })
    .from(retiradasFull)
    .where(and(eq(retiradasFull.id, retiradaId), opcoes.incluirApagada ? undefined : retiradaVisivel))
    .for('update');
  if (!r) throw new ErroRetirada('Retirada não encontrada.');
  // (R4 da E35) A empresa é conferida com a retirada já travada: um "Mudar de empresa" no meio não passa.
  try {
    await exigirAcessoRetirada(tx, usuario, retiradaId);
  } catch (erro) {
    if (erro instanceof ErroEmpresa) throw new ErroRetirada('Retirada não encontrada.');
    throw erro;
  }
  return r;
}

const iso = (d: Date | null) => d?.toISOString() ?? null;

/**
 * Item 7: Conferida → Aberta, limpando `concluida_em` (CHECK retiradas_full_concluida), para corrigir itens e quantidades.
 * (extra, E35) Na retirada do fluxo 2 também de Aguardando análise e Aguardando guardar: zera o envio, a análise, a edição
 * depois da decisão, o "Guardei", a conclusão, a correção pedida e os destinos e motivos dos itens (o Gestor decide de novo
 * depois do próximo envio). Mantém a 1.ª data da planilha (`entrou_na_planilha_em`, regra da E29) e as versões, que só
 * sobem. O evento `retirada_reaberta` leva o retrato do que foi zerado. No fluxo 1 nada muda (os destinos ficam).
 */
export async function reabrirRetirada(db: Db, retiradaId: string, usuario: UsuarioSessao, agora: Date = new Date()): Promise<void> {
  exigirGestor(usuario, 'Só o Gestor reabre retiradas.');
  const apagar = await db.transaction(async (tx): Promise<(typeof evidencias.$inferSelect)[]> => {
    const r = await travar(tx, retiradaId, usuario);
    if (r.situacao === 'ABERTA') throw new ErroRetirada('Esta retirada já está Aberta.');
    const de: SituacaoRetirada = r.situacao;
    exigirTransicaoRetirada({ de, para: 'ABERTA', ator: usuario.perfil }, 'Só o Gestor reabre retiradas.');
    const [v] = await tx
      .select({
        fluxoVersao: retiradasFull.fluxoVersao,
        enviadaAnaliseEm: retiradasFull.enviadaAnaliseEm,
        enviadaAnalisePor: retiradasFull.enviadaAnalisePor,
        analisadaEm: retiradasFull.analisadaEm,
        analisadaPor: retiradasFull.analisadaPor,
        analiseObservacao: retiradasFull.analiseObservacao,
        editadaAposDecisaoEm: retiradasFull.editadaAposDecisaoEm,
        guardadaEm: retiradasFull.guardadaEm,
        guardadaPor: retiradasFull.guardadaPor,
        correcaoPedidaMotivo: retiradasFull.correcaoPedidaMotivo,
        correcaoPedidaEm: retiradasFull.correcaoPedidaEm,
      })
      .from(retiradasFull)
      .where(eq(retiradasFull.id, r.id));

    if (v.fluxoVersao !== 2) {
      await tx.update(retiradasFull).set({ situacao: 'ABERTA', concluidaEm: null }).where(eq(retiradasFull.id, r.id));
      await registrarEvento(tx, {
        entidade: 'retirada_full',
        entidadeId: r.id,
        acao: 'retirada_reaberta',
        de,
        para: 'ABERTA',
        usuarioId: usuario.id,
        em: agora,
        dados: { antes: { situacao: de, concluidaEm: iso(r.concluidaEm) }, depois: { situacao: 'ABERTA', concluidaEm: null } },
      });
      return [];
    }

    const itens = await tx
      .select({ id: itensRetiradaFull.id, destino: itensRetiradaFull.destino, motivo: itensRetiradaFull.motivo })
      .from(itensRetiradaFull)
      .where(eq(itensRetiradaFull.retiradaId, r.id))
      .orderBy(itensRetiradaFull.criadoEm, itensRetiradaFull.id)
      .for('update');
    await tx
      .update(retiradasFull)
      .set({
        situacao: 'ABERTA',
        concluidaEm: null,
        enviadaAnaliseEm: null,
        enviadaAnalisePor: null,
        analisadaEm: null,
        analisadaPor: null,
        analiseObservacao: null,
        editadaAposDecisaoEm: null,
        guardadaEm: null,
        guardadaPor: null,
        correcaoPedidaMotivo: null,
        correcaoPedidaEm: null,
      })
      .where(eq(retiradasFull.id, r.id));
    await tx.update(itensRetiradaFull).set({ destino: null, motivo: null }).where(eq(itensRetiradaFull.retiradaId, r.id));
    // (revisão da integração) A foto do guardado era do "Guardei" que a reabertura desfaz: sai (linha agora, arquivo depois
    // do commit), para o próximo "Guardei" pedir uma foto nova. O histórico guarda os hashes (`evidencia_removida`).
    const removidas = await tx
      .delete(evidencias)
      .where(and(eq(evidencias.retiradaId, r.id), eq(evidencias.tipo, 'GUARDADO'), eq(evidencias.origemChat, false)))
      .returning();
    for (const e of removidas) {
      await registrarEvento(tx, {
        entidade: 'retirada_full',
        entidadeId: r.id,
        acao: 'evidencia_removida',
        usuarioId: usuario.id,
        em: agora,
        dados: { evidenciaId: e.id, tipo: e.tipo, itemId: e.itemRetiradaId, sha256_original: e.sha256Original, sha256_final: e.sha256Final, reaberta: true },
      });
    }
    await registrarEvento(tx, {
      entidade: 'retirada_full',
      entidadeId: r.id,
      acao: 'retirada_reaberta',
      de,
      para: 'ABERTA',
      usuarioId: usuario.id,
      em: agora,
      dados: {
        antes: {
          situacao: de,
          concluidaEm: iso(r.concluidaEm),
          enviadaAnaliseEm: iso(v.enviadaAnaliseEm),
          enviadaAnalisePor: v.enviadaAnalisePor,
          analisadaEm: iso(v.analisadaEm),
          analisadaPor: v.analisadaPor,
          analiseObservacao: v.analiseObservacao,
          editadaAposDecisaoEm: iso(v.editadaAposDecisaoEm),
          guardadaEm: iso(v.guardadaEm),
          guardadaPor: v.guardadaPor,
          correcaoPedidaMotivo: v.correcaoPedidaMotivo,
          correcaoPedidaEm: iso(v.correcaoPedidaEm),
          itens: itens.map((i) => ({ itemId: i.id, destino: i.destino, motivo: i.motivo })),
        },
        depois: { situacao: 'ABERTA' },
      },
    });
    return removidas;
  });
  for (const e of apagar) {
    if (e.caminho && e.provedor) await armazenamentoDoProvedor(e.provedor).apagar(e.caminho).catch(() => undefined);
    if (e.caminhoTemporario) await apagarTemporario(e.caminhoTemporario);
  }
}

/**
 * Item 8: apagar esconde, não exclui (`apagada_em`, `apagada_por`; filtro `retiradaVisivel`). As devoluções que tiveram
 * chegada pela etiqueta amarela dentro dela não mudam (se precisar, o Gestor usa "Desfazer a chegada" nelas).
 */
export async function apagarRetirada(db: Db, retiradaId: string, usuario: UsuarioSessao, agora: Date = new Date()): Promise<void> {
  exigirGestor(usuario, 'Só o Gestor apaga retiradas.');
  await db.transaction(async (tx) => {
    const r = await travar(tx, retiradaId, usuario, { incluirApagada: true });
    if (r.apagadaEm) throw new ErroRetirada('Esta retirada já está apagada.');
    await tx.update(retiradasFull).set({ apagadaEm: agora, apagadaPor: usuario.id }).where(eq(retiradasFull.id, r.id));
    await registrarEvento(tx, {
      entidade: 'retirada_full',
      entidadeId: r.id,
      acao: 'retirada_apagada',
      usuarioId: usuario.id,
      em: agora,
      dados: {
        antes: { apagadaEm: null, apagadaPor: null },
        depois: { apagadaEm: agora.toISOString(), apagadaPor: usuario.id },
        situacao: r.situacao,
      },
    });
  });
}

/** "Restaurar" da lista Apagadas: limpa a marca; a retirada volta exatamente como estava (Aberta ou Conferida). */
export async function restaurarRetirada(db: Db, retiradaId: string, usuario: UsuarioSessao, agora: Date = new Date()): Promise<void> {
  exigirGestor(usuario, 'Só o Gestor restaura retiradas.');
  await db.transaction(async (tx) => {
    const r = await travar(tx, retiradaId, usuario, { incluirApagada: true });
    if (!r.apagadaEm) throw new ErroRetirada('Esta retirada não está apagada.');
    if (prazoVencido(r.apagadaEm, agora)) throw new ErroRetirada(MENSAGEM_PRAZO_VENCIDO);
    await tx.update(retiradasFull).set({ apagadaEm: null, apagadaPor: null }).where(eq(retiradasFull.id, r.id));
    await registrarEvento(tx, {
      entidade: 'retirada_full',
      entidadeId: r.id,
      acao: 'retirada_restaurada',
      usuarioId: usuario.id,
      em: agora,
      dados: {
        antes: { apagadaEm: r.apagadaEm.toISOString(), apagadaPor: r.apagadaPor },
        depois: { apagadaEm: null, apagadaPor: null },
        situacao: r.situacao,
      },
    });
  });
}

/**
 * (extra, E34; contrato §8.5, "empresaDaRetirada idem") O Gestor corrige a empresa da retirada do Full, com motivo. Recusa
 * a apagada, a mesma empresa e a empresa destino inativa ou o balde "A classificar". Evento `empresa_alterada` na retirada.
 */
export async function mudarEmpresaDaRetirada(
  db: Db,
  p: { retiradaId: string; empresaId: string; motivo: string },
  usuario: UsuarioSessao,
  agora: Date = new Date(),
): Promise<void> {
  exigirGestor(usuario, 'Só o Gestor muda a empresa de uma retirada.');
  const motivo = p.motivo.trim();
  if (motivo.length < 3) throw new ErroRetirada('Explique o motivo (pelo menos 3 letras).');
  if (motivo.length > 500) throw new ErroRetirada('Motivo: no máximo 500 caracteres.');
  await db.transaction(async (tx) => {
    const r = await travar(tx, p.retiradaId, usuario, { incluirApagada: true });
    if (r.apagadaEm) throw new ErroRetirada('Esta retirada está apagada: restaure-a antes de mudar a empresa.');
    const destino = await exigirAcessoEmpresa(tx, usuario, p.empresaId, { escrita: true }).catch((erro: unknown) => {
      if (erro instanceof ErroEmpresa) throw new ErroRetirada(erro.message);
      throw erro;
    });
    if (r.empresaId === destino.id) throw new ErroRetirada(`A retirada já é da empresa ${destino.nome}.`);
    const [antes] = r.empresaId ? await empresasPorId(tx, [r.empresaId]) : [];
    await tx.update(retiradasFull).set({ empresaId: destino.id }).where(eq(retiradasFull.id, r.id));
    await registrarEvento(tx, {
      entidade: 'retirada_full',
      entidadeId: r.id,
      acao: 'empresa_alterada',
      usuarioId: usuario.id,
      em: agora,
      dados: { antes: { empresaId: r.empresaId, nome: antes?.nome ?? null }, depois: { empresaId: destino.id, nome: destino.nome }, motivo },
    });
  });
}

/**
 * (extra, E30) O Gestor troca o destino de um item da retirada já Conferida (Bom ↔ Problema, com motivo e observação).
 * Retirada apagada não é achada (a trava só vê as visíveis); a Aberta é decidida pelo Operador na própria tela. Para Bom,
 * o item entra na planilha Volta ao armazém com a data da conclusão (a primeira, se já a tinha); para Problema, sai dela
 * e a data zera, como na devolução. Problema não vai a lote nem a NF: só fica marcado para os gestores.
 */
export async function trocarDestinoItemRetirada(
  db: Db,
  retiradaId: string,
  itemId: string,
  escolha: { destino: unknown; motivo?: unknown; observacao?: unknown },
  usuario: UsuarioSessao,
  agora: Date = new Date(),
): Promise<void> {
  exigirGestor(usuario, 'Só o Gestor troca o destino de um item da retirada.');
  const decisao = validarDecisaoItem(escolha);
  if ('erro' in decisao) throw new ErroRetirada(decisao.erro);
  if (!ehUuid(itemId)) throw new ErroRetirada('Item não encontrado nesta retirada.');
  await db.transaction(async (tx) => {
    const r = await travar(tx, retiradaId, usuario);
    if (r.situacao !== 'CONFERIDA') throw new ErroRetirada('Esta retirada está Aberta: o destino do item é decidido na própria tela da retirada.');
    const [item] = await tx
      .select({
        destino: itensRetiradaFull.destino,
        motivo: itensRetiradaFull.motivo,
        observacao: itensRetiradaFull.observacao,
        entrouNaPlanilhaEm: itensRetiradaFull.entrouNaPlanilhaEm,
      })
      .from(itensRetiradaFull)
      .where(and(eq(itensRetiradaFull.id, itemId), eq(itensRetiradaFull.retiradaId, r.id)))
      .for('update');
    if (!item) throw new ErroRetirada('Item não encontrado nesta retirada.');
    if (item.destino === decisao.destino && item.motivo === decisao.motivo && item.observacao === decisao.observacao) {
      throw new ErroRetirada('Nada mudou: o item já está assim.');
    }
    const entrouNaPlanilhaEm = decisao.destino === 'BOM' ? (item.entrouNaPlanilhaEm ?? r.concluidaEm) : null;
    await tx
      .update(itensRetiradaFull)
      .set({ destino: decisao.destino, motivo: decisao.motivo, observacao: decisao.observacao, entrouNaPlanilhaEm })
      .where(eq(itensRetiradaFull.id, itemId));
    await registrarEvento(tx, {
      entidade: 'retirada_full',
      entidadeId: r.id,
      acao: 'retirada_destino_trocado',
      de: item.destino ? ROTULO_DESTINO[item.destino] : null,
      para: ROTULO_DESTINO[decisao.destino],
      usuarioId: usuario.id,
      em: agora,
      dados: {
        itemId,
        antes: { destino: item.destino, motivo: item.motivo, observacao: item.observacao },
        depois: { destino: decisao.destino, motivo: decisao.motivo, observacao: decisao.observacao },
      },
    });
  });
}
