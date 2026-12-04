import { and, asc, eq, inArray, isNull, ne, or, type SQL } from 'drizzle-orm';
import type { Db, DbOuTx } from '@/db/client';
import { evidencias, itensRetiradaFull, retiradasFull } from '@/db/schema';
import { ehUuid } from '@/lib/uuid';
import { retiradaVisivel } from '@/modules/apagadas/filtro';
import { pode } from '@/modules/auth/permissoes';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import type { DestinoItem, MotivoItem } from '@/modules/devolucoes/dominio';
import { exigirAcessoRetirada } from '@/modules/empresas/acesso';
import { ErroEmpresa, MENSAGEM_RETIRADA_NAO_ENCONTRADA } from '@/modules/empresas/tipos';
import { registrarEvento } from '@/modules/historico/eventos';
import { armazenamentoDoProvedor } from '@/modules/midia/armazenamento';
import { ehFotoDoPacoteV2, FOTOS_DO_PACOTE_V2, ROTULO_EVIDENCIA, type FotoDoPacoteV2, type TipoEvidencia } from '@/modules/midia/dominio';
import { apagarTemporario } from '@/modules/midia/temporarios';
import { FLUXO_RETIRADA_E35, type SituacaoRetirada } from '@/modules/retiradas/dominio';
import { ErroRetirada } from '@/modules/retiradas/erros';
import { destinosFinaisRetirada, fotosExigidasDoItem, validarDecisaoRetirada, type EntradaDecisaoRetirada } from '@/modules/retiradas/regras-v2';
import { exigirTransicaoRetirada } from '@/modules/retiradas/transicoes';
import { LIMITE_MOTIVO_CORRECAO, MINIMO_MOTIVO_CORRECAO } from './dominio';

export type { EntradaDecisaoRetirada } from '@/modules/retiradas/regras-v2';

/**
 * (extra, E35) Ações do Gestor na análise da Retirada do Full do fluxo 2 (plano §5, §11.3, R3, R4, D5, D9), espelho de
 * `decidir.ts` da devolução. Toda ação:
 * - exige `analisar_devolucoes`;
 * - numa transação, trava a retirada (FOR UPDATE; a retirada não tem job do ML, a trava é curta) e, DENTRO dela, revalida a
 *   apagada (`retiradaVisivel`), a empresa (`exigirAcessoRetirada`: fora dela, "Retirada não encontrada.", igual à
 *   inexistente), o fluxo, a situação e as versões; depois trava os itens (ordem: retirada → item).
 */

/** Na retirada, a `FOTO_1_ETIQUETA` é a etiqueta do saco do armazém (D3). */
export const ROTULO_ETIQUETA_RETIRADA = 'Etiqueta da retirada';
export const MENSAGEM_FOTOS_REFEITAS = 'O Operador refez fotos desta retirada. Revise e decida de novo.';
export const MENSAGEM_FLUXO_ANTIGO = 'Esta retirada segue o fluxo antigo: decida o destino e conclua.';

/** A foto recusada no "Pedir correção": a etiqueta da retirada (`itemId` nulo) ou uma das 12 de um item. */
export type FotoRecusadaRetirada = { itemId: string | null; tipo: TipoEvidencia };

function exigirAnalista(usuario: UsuarioSessao): void {
  if (!pode(usuario.perfil, 'analisar_devolucoes')) throw new ErroRetirada('Só o Gestor decide a análise.');
}

async function travar(tx: DbOuTx, retiradaId: string, usuario: UsuarioSessao) {
  if (!ehUuid(retiradaId)) throw new ErroRetirada(MENSAGEM_RETIRADA_NAO_ENCONTRADA);
  const [r] = await tx
    .select({
      id: retiradasFull.id,
      situacao: retiradasFull.situacao,
      fluxoVersao: retiradasFull.fluxoVersao,
      dadosVersao: retiradasFull.dadosVersao,
      decisaoVersao: retiradasFull.decisaoVersao,
      analiseObservacao: retiradasFull.analiseObservacao,
      editadaAposDecisaoEm: retiradasFull.editadaAposDecisaoEm,
    })
    .from(retiradasFull)
    .where(and(eq(retiradasFull.id, retiradaId), retiradaVisivel))
    .for('update');
  if (!r) throw new ErroRetirada(MENSAGEM_RETIRADA_NAO_ENCONTRADA);
  try {
    await exigirAcessoRetirada(tx, usuario, r.id);
  } catch (erro) {
    if (erro instanceof ErroEmpresa) throw new ErroRetirada(MENSAGEM_RETIRADA_NAO_ENCONTRADA);
    throw erro;
  }
  if (r.fluxoVersao !== FLUXO_RETIRADA_E35) throw new ErroRetirada(MENSAGEM_FLUXO_ANTIGO);
  return r;
}

async function itensTravados(tx: DbOuTx, retiradaId: string) {
  return tx
    .select({ id: itensRetiradaFull.id, destino: itensRetiradaFull.destino, motivo: itensRetiradaFull.motivo, semDefeito: itensRetiradaFull.semDefeito })
    .from(itensRetiradaFull)
    .where(eq(itensRetiradaFull.retiradaId, retiradaId))
    .orderBy(asc(itensRetiradaFull.criadoEm), asc(itensRetiradaFull.id))
    .for('update');
}

type ItemTravado = Awaited<ReturnType<typeof itensTravados>>[number];
type HashesDasFotos = { etiqueta: string; porItem: Record<string, Partial<Record<FotoDoPacoteV2, string>>> };

/**
 * R3 e R4: o Gestor só decide com as fotos prontas: a etiqueta da retirada e, em cada item, as 12 (sem o Defeito se "Sem
 * defeito"); toda foto que existir também precisa estar pronta. Devolve o SHA-256 final de cada foto vista, por item, para o
 * evento: a decisão fica ligada às imagens exatas.
 */
async function fotosVistas(tx: DbOuTx, retiradaId: string, itens: ItemTravado[]): Promise<HashesDasFotos> {
  const fotos = await tx
    .select({ tipo: evidencias.tipo, itemId: evidencias.itemRetiradaId, situacao: evidencias.situacaoProcessamento, sha256Final: evidencias.sha256Final })
    .from(evidencias)
    .where(
      and(
        eq(evidencias.retiradaId, retiradaId),
        inArray(evidencias.tipo, [...FOTOS_DO_PACOTE_V2, 'FOTO_1_ETIQUETA']),
        ne(evidencias.situacaoProcessamento, 'APAGADA'),
      ),
    );
  const faltam: string[] = [];
  const hashes: HashesDasFotos = { etiqueta: '', porItem: {} };
  const nomeDoItem = new Map(itens.map((i, n) => [i.id, `item ${n + 1}`]));
  const etiqueta = fotos.find((f) => f.tipo === 'FOTO_1_ETIQUETA' && f.itemId === null);
  if (!etiqueta || etiqueta.situacao !== 'PRONTA' || !etiqueta.sha256Final) faltam.push(ROTULO_ETIQUETA_RETIRADA);
  else hashes.etiqueta = etiqueta.sha256Final;
  for (const item of itens) {
    const doItem = fotos.filter((f) => f.itemId === item.id);
    const porTipo: Partial<Record<FotoDoPacoteV2, string>> = {};
    const nome = nomeDoItem.get(item.id) ?? 'item';
    for (const f of doItem) {
      if (!ehFotoDoPacoteV2(f.tipo)) continue;
      if (f.situacao !== 'PRONTA' || !f.sha256Final) faltam.push(`${ROTULO_EVIDENCIA[f.tipo]} do ${nome}`);
      else porTipo[f.tipo] = f.sha256Final;
    }
    for (const tipo of fotosExigidasDoItem({ semDefeito: item.semDefeito })) {
      if (!doItem.some((f) => f.tipo === tipo)) faltam.push(`${ROTULO_EVIDENCIA[tipo]} do ${nome}`);
    }
    hashes.porItem[item.id] = porTipo;
  }
  if (faltam.length > 0) {
    throw new ErroRetirada(`Ainda há fotos que não estão prontas (${faltam.join(', ')}). Aguarde o processamento ou peça a correção ao Operador.`);
  }
  return hashes;
}

type RetratoItem = { itemId: string; destino: DestinoItem | null; motivo: MotivoItem | null };
type Retrato = { itens: RetratoItem[]; observacao: string | null };

function limparObservacao(texto: string | null): string | null {
  const t = texto?.trim() ?? '';
  return t === '' ? null : t;
}

/**
 * Decide (Aguardando análise → Aguardando guardar) ou muda a decisão (em Aguardando guardar, até o Operador guardar), por item:
 * o geral ("Todos para o Estoque Bom/Problema") e o ajuste por item, que vence. `dadosVersao` é a versão que o Gestor viu: se
 * o Operador refez foto depois, recusa. Zera o "editada depois da decisão" (a nova decisão já viu as fotos novas).
 */
export async function decidirAnaliseRetirada(
  db: Db,
  e: EntradaDecisaoRetirada,
  usuario: UsuarioSessao,
  agora: Date = new Date(),
): Promise<{ decisaoVersao: number; alterada: boolean }> {
  exigirAnalista(usuario);
  const entrada: EntradaDecisaoRetirada = { ...e, observacao: limparObservacao(e.observacao) };
  return db.transaction(async (tx) => {
    const r = await travar(tx, entrada.retiradaId, usuario);
    const de: SituacaoRetirada = r.situacao;
    if (de !== 'AGUARDANDO_ANALISE' && de !== 'AGUARDANDO_GUARDAR') {
      throw new ErroRetirada(de === 'CONFERIDA' ? 'O Operador já guardou esta retirada. Para mudar o estoque, use Corrigir.' : 'Esta retirada não está aguardando a análise.');
    }
    if (entrada.dadosVersao !== r.dadosVersao) throw new ErroRetirada(MENSAGEM_FOTOS_REFEITAS);
    const itens = await itensTravados(tx, r.id);
    const { erros } = validarDecisaoRetirada(entrada, itens);
    if (erros.length > 0) throw new ErroRetirada(erros.join(' '));
    const fotos = await fotosVistas(tx, r.id, itens);

    const antes: Retrato = { itens: itens.map((i) => ({ itemId: i.id, destino: i.destino, motivo: i.motivo })), observacao: r.analiseObservacao };
    const finais = destinosFinaisRetirada(entrada, itens);
    for (const i of itens) {
      const f = finais.get(i.id);
      if (!f) continue;
      // Filho sempre pelo par (id, retirada): R4.
      await tx
        .update(itensRetiradaFull)
        .set({ destino: f.destino, motivo: f.motivo })
        .where(and(eq(itensRetiradaFull.id, i.id), eq(itensRetiradaFull.retiradaId, r.id)));
    }
    const alterada = de === 'AGUARDANDO_GUARDAR';
    if (!alterada) {
      exigirTransicaoRetirada({ de, para: 'AGUARDANDO_GUARDAR', ator: usuario.perfil }, 'Só o Gestor decide a análise.');
    }
    const decisaoVersao = r.decisaoVersao + 1;
    await tx
      .update(retiradasFull)
      .set({
        situacao: 'AGUARDANDO_GUARDAR',
        decisaoVersao,
        analisadaEm: agora,
        analisadaPor: usuario.id,
        analiseObservacao: entrada.observacao,
        editadaAposDecisaoEm: null,
      })
      .where(eq(retiradasFull.id, r.id));
    const depois: Retrato = {
      itens: itens.map((i) => ({ itemId: i.id, destino: finais.get(i.id)?.destino ?? null, motivo: finais.get(i.id)?.motivo ?? null })),
      observacao: entrada.observacao,
    };
    await registrarEvento(tx, {
      entidade: 'retirada_full',
      entidadeId: r.id,
      acao: alterada ? 'retirada_full_analise_decisao_alterada' : 'retirada_full_analise_decidida',
      ...(alterada ? {} : { de, para: 'AGUARDANDO_GUARDAR' }),
      usuarioId: usuario.id,
      em: agora,
      dados: alterada
        ? { antes, depois, observacao: entrada.observacao, dadosVersao: r.dadosVersao, decisaoVersao, fotos: fotos.porItem, etiqueta: fotos.etiqueta }
        : {
            geral: entrada.geral,
            porItem: depois.itens,
            observacao: entrada.observacao,
            dadosVersao: r.dadosVersao,
            decisaoVersao,
            fotos: fotos.porItem,
            etiqueta: fotos.etiqueta,
          },
    });
    return { decisaoVersao, alterada };
  });
}

/**
 * "Manter a decisão" no Revisar: o Operador refez foto depois da decisão e o Gestor aceita, o que libera o "Guardei" (zera
 * `editada_apos_decisao_em`). Sobre a versão que o Gestor viu; toque repetido (já confirmada) não faz nada.
 */
export async function confirmarDecisaoRetiradaAposEdicao(
  db: Db,
  p: { retiradaId: string; dadosVersao: number },
  usuario: UsuarioSessao,
  agora: Date = new Date(),
): Promise<void> {
  exigirAnalista(usuario);
  await db.transaction(async (tx) => {
    const r = await travar(tx, p.retiradaId, usuario);
    if (r.situacao !== 'AGUARDANDO_GUARDAR') throw new ErroRetirada('Esta retirada não está aguardando guardar.');
    if (!r.editadaAposDecisaoEm) return;
    if (p.dadosVersao !== r.dadosVersao) throw new ErroRetirada(MENSAGEM_FOTOS_REFEITAS);
    const itens = await itensTravados(tx, r.id);
    const fotos = await fotosVistas(tx, r.id, itens);
    await tx.update(retiradasFull).set({ editadaAposDecisaoEm: null }).where(eq(retiradasFull.id, r.id));
    await registrarEvento(tx, {
      entidade: 'retirada_full',
      entidadeId: r.id,
      acao: 'retirada_full_analise_decisao_confirmada',
      usuarioId: usuario.id,
      em: agora,
      dados: { dadosVersao: r.dadosVersao, decisaoVersao: r.decisaoVersao, fotos: fotos.porItem, etiqueta: fotos.etiqueta },
    });
  });
}

/**
 * D9: o Gestor devolve a retirada ao Operador (Aguardando análise → Aberta) com o motivo e as fotos recusadas (a etiqueta da
 * retirada e/ou qualquer das 12 de um item). Cada foto recusada sai (linha, arquivo depois do commit e o evento
 * `evidencia_removida` com os hashes) para a vaga reabrir. O motivo fica na retirada até o próximo envio.
 */
export async function pedirCorrecaoRetirada(
  db: Db,
  p: { retiradaId: string; motivo: string; fotosRecusadas: FotoRecusadaRetirada[] },
  usuario: UsuarioSessao,
  agora: Date = new Date(),
): Promise<void> {
  exigirAnalista(usuario);
  const motivo = p.motivo.trim();
  if (motivo.length < MINIMO_MOTIVO_CORRECAO || motivo.length > LIMITE_MOTIVO_CORRECAO) {
    throw new ErroRetirada(`Escreva o que o Operador precisa corrigir (de ${MINIMO_MOTIVO_CORRECAO} a ${LIMITE_MOTIVO_CORRECAO} caracteres).`);
  }
  const vistas = new Set<string>();
  const recusadas: FotoRecusadaRetirada[] = [];
  for (const f of p.fotosRecusadas) {
    const valida = f.itemId === null ? f.tipo === 'FOTO_1_ETIQUETA' : ehUuid(f.itemId) && ehFotoDoPacoteV2(f.tipo);
    if (!valida) throw new ErroRetirada('Foto recusada inválida.');
    const chave = `${f.itemId ?? ''}|${f.tipo}`;
    if (vistas.has(chave)) continue;
    vistas.add(chave);
    recusadas.push(f);
  }
  const apagar = await db.transaction(async (tx) => {
    const r = await travar(tx, p.retiradaId, usuario);
    if (r.situacao !== 'AGUARDANDO_ANALISE') throw new ErroRetirada('Só dá para pedir correção de uma retirada aguardando a análise.');
    exigirTransicaoRetirada({ de: 'AGUARDANDO_ANALISE', para: 'ABERTA', ator: usuario.perfil }, 'Só o Gestor pede correção.');
    const itens = await itensTravados(tx, r.id);
    const ids = new Set(itens.map((i) => i.id));
    if (recusadas.some((f) => f.itemId !== null && !ids.has(f.itemId))) throw new ErroRetirada('Item não encontrado nesta retirada.');
    const condicoes: SQL[] = recusadas.map(
      (f) =>
        and(
          eq(evidencias.tipo, f.tipo),
          f.itemId === null ? isNull(evidencias.itemRetiradaId) : eq(evidencias.itemRetiradaId, f.itemId),
        ) as SQL,
    );
    const removidas = condicoes.length === 0 ? [] : await tx.delete(evidencias).where(and(eq(evidencias.retiradaId, r.id), or(...condicoes))).returning();
    for (const e of removidas) {
      await registrarEvento(tx, {
        entidade: 'retirada_full',
        entidadeId: r.id,
        acao: 'evidencia_removida',
        usuarioId: usuario.id,
        em: agora,
        dados: {
          evidenciaId: e.id,
          tipo: e.tipo,
          itemId: e.itemRetiradaId,
          sha256_original: e.sha256Original,
          sha256_final: e.sha256Final,
          correcaoPedida: true,
        },
      });
    }
    const dadosVersao = r.dadosVersao + (removidas.length > 0 ? 1 : 0);
    await tx
      .update(retiradasFull)
      .set({ situacao: 'ABERTA', correcaoPedidaMotivo: motivo, correcaoPedidaEm: agora, dadosVersao })
      .where(eq(retiradasFull.id, r.id));
    await registrarEvento(tx, {
      entidade: 'retirada_full',
      entidadeId: r.id,
      acao: 'retirada_full_correcao_pedida',
      de: 'AGUARDANDO_ANALISE',
      para: 'ABERTA',
      usuarioId: usuario.id,
      em: agora,
      dados: { motivo, fotosRecusadas: recusadas, dadosVersao },
    });
    return removidas;
  });
  // Os arquivos só saem depois do commit (como na devolução).
  for (const e of apagar) {
    if (e.caminho && e.provedor) await armazenamentoDoProvedor(e.provedor).apagar(e.caminho).catch(() => undefined);
    if (e.caminhoTemporario) await apagarTemporario(e.caminhoTemporario);
  }
}
