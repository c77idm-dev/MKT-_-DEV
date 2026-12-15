import { and, count, eq, isNull } from 'drizzle-orm';
import type { Db, DbOuTx } from '@/db/client';
import { ehViolacaoDeUnicidade } from '@/db/erros';
import { devolucoes, evidencias, itensDevolucao, retiradasFull } from '@/db/schema';
import { ehUuid } from '@/lib/uuid';
import { devolucaoVisivel, retiradaVisivel } from '@/modules/apagadas/filtro';
import { pode } from '@/modules/auth/permissoes';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { autorizarEnvioChat } from '@/modules/chat/fotos';
import { aoMudarPacote } from '@/modules/conferencia/dados-versao';
import { autorizarEnvioFluxo } from '@/modules/conferencia/fluxo-fotos';
import { exigirAcessoRetirada } from '@/modules/empresas/acesso';
import { ErroEmpresa, MENSAGEM_RETIRADA_NAO_ENCONTRADA } from '@/modules/empresas/tipos';
import { obterFila } from '@/modules/fila/fila';
import { registrarEvento } from '@/modules/historico/eventos';
import { aoMudarRetirada } from '@/modules/retiradas/dados-versao';
import { FLUXO_RETIRADA_ANTIGO, FLUXO_RETIRADA_E35 } from '@/modules/retiradas/dominio';
import { autorizarEnvioRetiradaV2 } from '@/modules/retiradas/fotos';
import { situacaoParaEnvio } from '@/modules/retiradas/retiradas';
import { armazenamentoDoProvedor } from './armazenamento';
import {
  EVIDENCIAS_DO_ITEM,
  LIMITE_EXTRA_POR_UNIDADE,
  LIMITE_FOTO_BYTES,
  LIMITE_VIDEO_BYTES,
  TIPOS_FOTO_ACEITOS,
  ehFoto,
  ehFotoDoChat,
  ehFotoDoPacoteV2,
  tiposAceitosPorFluxo,
  tiposAceitosRetiradaPorFluxo,
  ehTipoEvidencia,
} from './dominio';
import { ErroEnvio, type MetadadosEnvio } from './erros-envio';
import { apagarTemporario } from './temporarios';

export { ErroEnvio, type MetadadosEnvio };

export function lerMetadados(m: Record<string, string | null> | undefined): MetadadosEnvio | string {
  if (!m) return 'Envio sem identificação.';
  const v = (chave: string) => (m[chave] ?? '').trim();
  const idCliente = v('idCliente');
  const devolucaoId = v('devolucaoId');
  const retiradaId = v('retiradaId');
  const itemId = v('itemId');
  const tipo = v('tipo');
  const tipoConteudo = v('tipoConteudo').toLowerCase();
  if (!ehUuid(idCliente)) return 'Envio sem identificação.';
  if (retiradaId ? !ehUuid(retiradaId) : !ehUuid(devolucaoId)) return retiradaId ? 'Retirada inválida.' : 'Devolução inválida.';
  if (itemId && !ehUuid(itemId)) return 'Unidade inválida.';
  if (!ehTipoEvidencia(tipo)) return 'Tipo de evidência inválido.';
  if (!tipoConteudo) return 'Tipo do arquivo não informado.';
  const dono = retiradaId ? { devolucaoId: null, retiradaId } : { devolucaoId };
  return { idCliente, ...dono, itemId: itemId || null, tipo, tipoConteudo, nome: v('nome').slice(0, 120) || 'arquivo' };
}

/**
 * Foto da retirada do Full do FLUXO 1 (melhoria 3): Foto 1 = etiqueta (sem item); Foto 3 = foto opcional de um item da
 * retirada. Só com a retirada Aberta, por quem opera devoluções (perfil e empresa já conferidos pelo despachante).
 */
async function autorizarEnvioRetiradaV1(db: DbOuTx, meta: MetadadosEnvio & { retiradaId: string }): Promise<void> {
  if (meta.tipo !== 'FOTO_1_ETIQUETA' && meta.tipo !== 'FOTO_3_PRODUTO') {
    throw new ErroEnvio(400, 'Na retirada do Full só vão a foto da etiqueta e a foto de cada item.');
  }
  const s = await situacaoParaEnvio(db, meta.retiradaId, meta.itemId);
  if (!s.existe) throw new ErroEnvio(404, 'Retirada não encontrada.');
  if (!s.aberta) throw new ErroEnvio(409, 'Esta retirada já foi conferida.');
  if (meta.itemId && !s.itemDaRetirada) throw new ErroEnvio(400, 'O item não é desta retirada.');
}

/** O arquivo (tipo e tamanho) e a regra "do pacote ou da unidade" dos tipos da spec (fluxo 1 da devolução e da retirada). */
function validarArquivoEUnidade(meta: MetadadosEnvio, tamanho: number | undefined): void {
  const foto = ehFoto(meta.tipo);
  if (foto && !TIPOS_FOTO_ACEITOS.includes(meta.tipoConteudo)) {
    throw new ErroEnvio(415, 'A foto precisa ser JPEG, PNG ou WebP. Tire a foto de novo pela câmera.');
  }
  if (!foto && !meta.tipoConteudo.startsWith('video/')) throw new ErroEnvio(415, 'O Vídeo de Prova precisa ser um arquivo de vídeo.');
  if (tamanho === undefined) throw new ErroEnvio(400, 'Tamanho do arquivo não informado.');
  if (tamanho <= 0 || tamanho > (foto ? LIMITE_FOTO_BYTES : LIMITE_VIDEO_BYTES)) {
    throw new ErroEnvio(413, foto ? 'Foto grande demais (máximo 15 MB).' : 'Vídeo grande demais (máximo 300 MB). Grave em 1080p, com até 2 minutos.');
  }
  const daUnidade = (EVIDENCIAS_DO_ITEM as readonly string[]).includes(meta.tipo);
  if (daUnidade && !meta.itemId) throw new ErroEnvio(400, 'Fotos 3 e 4 são de uma unidade: falta dizer qual.');
  if (!daUnidade && meta.tipo !== 'EXTRA' && meta.itemId) throw new ErroEnvio(400, 'Fotos 1 e 2 e o Vídeo de Prova são do pacote, não de uma unidade.');
}

/**
 * (extra, E35) DESPACHANTE das fotos da retirada do Full (plano R3, D18; arquivo congelado da Frente 0). Para os dois fluxos:
 * retirada existente e visível, e do acesso do usuário (fora do acesso = 404, a mesma resposta da inexistente). Depois, a
 * lista fechada do `fluxo_versao` da retirada (`tiposAceitosRetiradaPorFluxo`): fora dela, 409.
 * - fluxo 1: as regras de hoje (`validarArquivoEUnidade` + `autorizarEnvioRetiradaV1`);
 * - fluxo 2: a etiqueta e o GUARDADO sem item, as 12 e (extra, 11/12) o Vídeo de Prova com item; o resto (arquivo, situação,
 *   item da retirada) no autorizador da Frente A (`autorizarEnvioRetiradaV2`).
 */
async function autorizarEnvioRetirada(
  db: DbOuTx,
  meta: MetadadosEnvio & { retiradaId: string },
  tamanho: number | undefined,
  usuario: UsuarioSessao,
): Promise<void> {
  const [r] = await db
    .select({ fluxoVersao: retiradasFull.fluxoVersao })
    .from(retiradasFull)
    .where(and(eq(retiradasFull.id, meta.retiradaId), retiradaVisivel));
  if (!r) throw new ErroEnvio(404, MENSAGEM_RETIRADA_NAO_ENCONTRADA);
  try {
    await exigirAcessoRetirada(db, usuario, meta.retiradaId);
  } catch (erro) {
    if (erro instanceof ErroEmpresa) throw new ErroEnvio(404, MENSAGEM_RETIRADA_NAO_ENCONTRADA);
    throw erro;
  }
  const { semItem, comItem } = tiposAceitosRetiradaPorFluxo(r.fluxoVersao);
  if (r.fluxoVersao === FLUXO_RETIRADA_E35) {
    if (!semItem.includes(meta.tipo) && !comItem.includes(meta.tipo)) throw new ErroEnvio(409, 'Este tipo de foto não vale para esta retirada.');
    if (comItem.includes(meta.tipo) && !meta.itemId) throw new ErroEnvio(400, 'Estas fotos são de um item da retirada: falta dizer qual.');
    if (semItem.includes(meta.tipo) && meta.itemId) throw new ErroEnvio(400, 'Esta foto é da retirada, não de um item.');
    return autorizarEnvioRetiradaV2(db, meta, tamanho, usuario);
  }
  // Fluxo 1: os tipos que só o fluxo 2 aceita (as 12 e o GUARDADO) são recusados como fora da lista; os demais seguem as
  // regras de hoje, com as mesmas mensagens. (extra, 11/12) O vídeo, que o fluxo 2 passou a aceitar por item, continua recusado
  // no fluxo 1 pela regra de hoje (`autorizarEnvioRetiradaV1`, 400), sem mudar a resposta.
  const soDoFluxo2 = tiposAceitosRetiradaPorFluxo(FLUXO_RETIRADA_E35);
  if (
    r.fluxoVersao === FLUXO_RETIRADA_ANTIGO &&
    meta.tipo !== 'VIDEO_PROVA' &&
    (soDoFluxo2.semItem.includes(meta.tipo) || soDoFluxo2.comItem.includes(meta.tipo)) &&
    !semItem.includes(meta.tipo)
  ) {
    throw new ErroEnvio(409, 'Este tipo de foto não vale para esta retirada.');
  }
  validarArquivoEUnidade(meta, tamanho);
  return autorizarEnvioRetiradaV1(db, meta);
}

/**
 * Quem pode mandar o quê (conferido ao criar o upload e de novo ao registrar):
 * - na conferência, só quem está com a trava (qualquer evidência; até 6 fotos da avaria por unidade, melhoria 2);
 * - no Recebimento, Fotos 1 e 2 do pacote não identificado (spec §6.2), por quem opera devoluções.
 */
export async function autorizarEnvio(db: DbOuTx, meta: MetadadosEnvio, tamanho: number | undefined, usuario: UsuarioSessao): Promise<void> {
  if (meta.tipo === 'CHAT') {
    // O chat tem o próprio autorizador e a própria regra de perfil (`conversar_devolucoes`).
    if (!pode(usuario.perfil, 'conversar_devolucoes')) throw new ErroEnvio(403, 'Seu perfil não envia fotos na conversa.');
    return autorizarEnvioChat(db, meta, tamanho, usuario);
  }
  if (!pode(usuario.perfil, 'operar_devolucoes')) throw new ErroEnvio(403, 'Seu perfil não envia evidências.');
  // (extra, E35) Retirada do Full: despachante por fluxo da retirada (antes das regras da devolução).
  if (meta.retiradaId) return autorizarEnvioRetirada(db, { ...meta, retiradaId: meta.retiradaId }, tamanho, usuario);
  // As 12 fotos do fluxo novo e o comprovante do "Guardei": autorizador da Frente A (deny por padrão enquanto é esqueleto).
  if (ehFotoDoPacoteV2(meta.tipo) || meta.tipo === 'GUARDADO') return autorizarEnvioFluxo(db, meta, tamanho, usuario);
  validarArquivoEUnidade(meta, tamanho);

  if (!meta.devolucaoId) throw new ErroEnvio(400, 'Devolução inválida.');
  const devolucaoId = meta.devolucaoId;
  const [d] = await db
    .select({
      status: devolucoes.status,
      conferenteId: devolucoes.conferenteId,
      naoIdentificada: devolucoes.naoIdentificada,
      fluxoVersao: devolucoes.fluxoVersao,
    })
    .from(devolucoes)
    .where(and(eq(devolucoes.id, devolucaoId), devolucaoVisivel));
  if (!d) throw new ErroEnvio(404, 'Devolução não encontrada.');
  const naConferencia = d.status === 'EM_CONFERENCIA' && d.conferenteId === usuario.id;
  const noRecebimento =
    d.status === 'AGUARDANDO_CONFERENCIA' && d.naoIdentificada && (meta.tipo === 'FOTO_1_ETIQUETA' || meta.tipo === 'FOTO_2_EMBALAGEM');
  // Lista fechada por versão do fluxo (revisão de segurança): fora da lista, recusa. No fluxo 2 as Fotos 1 e 2 só valem no
  // recebimento do pacote não identificado.
  if (!tiposAceitosPorFluxo(d.fluxoVersao).includes(meta.tipo) && !noRecebimento) {
    throw new ErroEnvio(409, 'Este tipo de foto não vale para esta devolução.');
  }
  if (!naConferencia && !noRecebimento) throw new ErroEnvio(409, 'A conferência desta devolução não está aberta por você.');
  if (meta.itemId) {
    const [item] = await db
      .select({ id: itensDevolucao.id })
      .from(itensDevolucao)
      .where(and(eq(itensDevolucao.id, meta.itemId), eq(itensDevolucao.devolucaoId, devolucaoId)));
    if (!item) throw new ErroEnvio(400, 'A unidade não é desta devolução.');
  }
  if (meta.tipo === 'EXTRA') {
    const [{ total }] = await db
      .select({ total: count() })
      .from(evidencias)
      .where(
        and(
          eq(evidencias.devolucaoId, devolucaoId),
          eq(evidencias.tipo, 'EXTRA'),
          meta.itemId ? eq(evidencias.itemId, meta.itemId) : isNull(evidencias.itemId),
        ),
      );
    if (total >= LIMITE_EXTRA_POR_UNIDADE) {
      throw new ErroEnvio(409, `Limite de ${LIMITE_EXTRA_POR_UNIDADE} fotos da avaria por unidade. Remova uma para tirar outra.`);
    }
  }
}

/** A devolução ou a retirada do Full (melhoria 3) de que a evidência é. */
function donoDoEnvio(meta: MetadadosEnvio): { id: string; retiradaId: string | null } {
  if (meta.retiradaId) return { id: meta.retiradaId, retiradaId: meta.retiradaId };
  if (meta.devolucaoId) return { id: meta.devolucaoId, retiradaId: null };
  throw new ErroEnvio(400, 'Devolução inválida.');
}

export type EvidenciaRecebida = {
  meta: MetadadosEnvio;
  /** Caminho absoluto do arquivo do tus (decisão 4). */
  caminhoTemporario: string;
  tamanho: number;
  sha256: string;
  usuario: UsuarioSessao;
  agora?: Date;
};

/**
 * Grava a evidência e enfileira o processamento, numa transação. Idempotente pelo id_cliente: o mesmo envio repetido
 * devolve a evidência que já existe (`repetida`). Refazer (contrato D6): a anterior da mesma vaga é apagada (linha e
 * arquivo), e o evento evidencia_refeita guarda os hashes das duas.
 */
export async function registrarRecebida(db: Db, e: EvidenciaRecebida): Promise<{ evidenciaId: string; repetida: boolean }> {
  const agora = e.agora ?? new Date();
  const [jaExiste] = await db.select({ id: evidencias.id }).from(evidencias).where(eq(evidencias.idCliente, e.meta.idCliente));
  if (jaExiste) return { evidenciaId: jaExiste.id, repetida: true };

  const dono = donoDoEnvio(e.meta);
  const apagarDepois: { caminho: string | null; provedor: string | null; temporario: string | null }[] = [];
  let resultado: { evidenciaId: string; repetida: boolean };
  try {
    resultado = await db.transaction(async (tx) => {
      // Trava o dono (devolução ou retirada do Full): dois envios da mesma vaga ao mesmo tempo esperam um pelo outro.
      let fluxoDaRetirada: number | null = null;
      if (dono.retiradaId) {
        const [travada] = await tx
          .select({ fluxoVersao: retiradasFull.fluxoVersao })
          .from(retiradasFull)
          .where(eq(retiradasFull.id, dono.retiradaId))
          .for('update');
        fluxoDaRetirada = travada?.fluxoVersao ?? null;
      } else await tx.select({ id: devolucoes.id }).from(devolucoes).where(eq(devolucoes.id, dono.id)).for('update');
      // O mesmo envio registrado ao mesmo tempo: o segundo esperou a trava e acha o primeiro aqui. Sem isso, a 6ª foto
      // da avaria repetida bateria no limite (409) em vez de voltar como "repetida".
      const [registrado] = await tx.select({ id: evidencias.id }).from(evidencias).where(eq(evidencias.idCliente, e.meta.idCliente));
      if (registrado) return { evidenciaId: registrado.id, repetida: true };
      await autorizarEnvio(tx, e.meta, e.tamanho, e.usuario);
      const [anterior] =
        e.meta.tipo === 'EXTRA' || ehFotoDoChat(e.meta.tipo)
          ? []
          : await tx
              .select()
              .from(evidencias)
              .where(
                and(
                  dono.retiradaId ? eq(evidencias.retiradaId, dono.retiradaId) : eq(evidencias.devolucaoId, dono.id),
                  eq(evidencias.tipo, e.meta.tipo),
                  dono.retiradaId
                    ? e.meta.itemId
                      ? eq(evidencias.itemRetiradaId, e.meta.itemId)
                      : isNull(evidencias.itemRetiradaId)
                    : e.meta.itemId
                      ? eq(evidencias.itemId, e.meta.itemId)
                      : isNull(evidencias.itemId),
                ),
              );
      if (anterior) {
        await tx.delete(evidencias).where(eq(evidencias.id, anterior.id));
        apagarDepois.push({ caminho: anterior.caminho, provedor: anterior.provedor, temporario: anterior.caminhoTemporario });
      }
      const [nova] = await tx
        .insert(evidencias)
        .values({
          devolucaoId: dono.retiradaId ? null : dono.id,
          itemId: dono.retiradaId ? null : e.meta.itemId,
          retiradaId: dono.retiradaId,
          itemRetiradaId: dono.retiradaId ? e.meta.itemId : null,
          tipo: e.meta.tipo,
          tipoConteudo: e.meta.tipoConteudo,
          caminhoTemporario: e.caminhoTemporario,
          tamanhoOriginal: e.tamanho,
          sha256Original: e.sha256,
          idCliente: e.meta.idCliente,
          enviadoPor: e.usuario.id,
          enviadoEm: agora,
          origemChat: ehFotoDoChat(e.meta.tipo),
        })
        .returning({ id: evidencias.id });
      const dados = { evidenciaId: nova.id, tipo: e.meta.tipo, itemId: e.meta.itemId, sha256_original: e.sha256 };
      await registrarEvento(tx, {
        entidade: dono.retiradaId ? 'retirada_full' : 'devolucao',
        entidadeId: dono.id,
        acao: anterior ? 'evidencia_refeita' : 'evidencia_enviada',
        usuarioId: e.usuario.id,
        em: agora,
        dados: anterior
          ? { ...dados, evidenciaAnteriorId: anterior.id, sha256_original_anterior: anterior.sha256Original, sha256_final_anterior: anterior.sha256Final }
          : dados,
      });
      if (!dono.retiradaId && !ehFotoDoChat(e.meta.tipo)) await aoMudarPacote(tx, dono.id, e.usuario, { campo: `foto:${e.meta.tipo}` });
      // (extra, E35) Retirada do fluxo 2: a etiqueta e as 12 são edição depois do envio (o GUARDADO e o CHAT não são).
      if (dono.retiradaId && fluxoDaRetirada === FLUXO_RETIRADA_E35 && e.meta.tipo !== 'GUARDADO' && !ehFotoDoChat(e.meta.tipo)) {
        const campo = e.meta.itemId ? `foto:${e.meta.tipo}:item ${e.meta.itemId}` : `foto:${e.meta.tipo}`;
        await aoMudarRetirada(tx, dono.retiradaId, e.usuario, { campo, agora });
      }
      await obterFila().enviar(ehFoto(e.meta.tipo) ? 'midia.processar-foto' : 'midia.transcodificar', { evidenciaId: nova.id }, { tx, chaveUnica: nova.id });
      return { evidenciaId: nova.id, repetida: false };
    });
  } catch (erro) {
    // Dois pedidos de registro do mesmo envio ao mesmo tempo: o segundo encontra o primeiro.
    if (ehViolacaoDeUnicidade(erro)) {
      const [r] = await db.select({ id: evidencias.id }).from(evidencias).where(eq(evidencias.idCliente, e.meta.idCliente));
      if (r) return { evidenciaId: r.id, repetida: true };
    }
    throw erro;
  }
  for (const a of apagarDepois) {
    if (a.caminho && a.provedor) await armazenamentoDoProvedor(a.provedor).apagar(a.caminho).catch(() => undefined);
    if (a.temporario) await apagarTemporario(a.temporario);
  }
  return resultado;
}
