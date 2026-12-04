import { and, asc, desc, eq, gt, gte, sql } from 'drizzle-orm';
import type { Db, DbOuTx } from '@/db/client';
import { ehLockTimeout, ehViolacaoDeUnicidade } from '@/db/erros';
import { conversasRetirada, evidencias, mensagensRetirada, retiradasFull, usuarios } from '@/db/schema';
import { ehUuid } from '@/lib/uuid';
import { retiradaVisivel } from '@/modules/apagadas/filtro';
import { pode } from '@/modules/auth/permissoes';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { exigirAcessoRetirada } from '@/modules/empresas/acesso';
import { ErroEmpresa, MENSAGEM_RETIRADA_NAO_ENCONTRADA } from '@/modules/empresas/tipos';
import { registrarEvento } from '@/modules/historico/eventos';
import { linksDasEvidencias } from '@/modules/midia/links-evidencias';
import {
  ErroChat,
  LIMITE_MENSAGENS_POR_CONSULTA,
  limparTexto,
  MENSAGEM_NAO_CONSEGUI_ENVIAR,
  reabreAConversa,
  situacaoAposMensagem,
  validarMensagem,
  type SituacaoConversa,
} from './dominio';
import {
  CONVERSA_VAZIA,
  exigirLimiteDeMensagens,
  exigirQuemConversa,
  fotosDasLinhas,
  limitarEsperaDoEnvio,
  montarConversaTela,
  podeLerConversa,
  relogioDoBanco,
  type ConversaTela,
  type LinhaMensagem,
} from './nucleo';

/**
 * (extra, E35, Frente C) O chat da retirada do Full (plano D13, §7, R6): as mesmas regras do chat da devolução (E34, R7),
 * nas tabelas `conversas_retirada` e `mensagens_retirada`. Operador e Gestor escrevem; o Fiscal só lê; foto opcional
 * (tipo CHAT da retirada); "visto" por lado; resolver e reabrir (eventos na entidade `retirada_full`).
 * Ordem de travas: o chat NUNCA trava a retirada (lê empresa e apagada sem FOR UPDATE); trava só a linha de
 * `conversas_retirada`. O INSERT com chave estrangeira para a retirada toma FOR KEY SHARE (espera uma escrita curta da
 * retirada): o envio roda com `lock_timeout` curto e, no estouro, diz "Não consegui enviar agora".
 * Inexistente, apagada e fora da empresa: o MESMO 404 ("Retirada não encontrada."). Nunca registra o texto em log.
 */

function naoEncontrada(): ErroChat {
  return new ErroChat(MENSAGEM_RETIRADA_NAO_ENCONTRADA, 404);
}

/** R6: 404 idêntico para retirada inexistente, apagada ou fora da empresa. Devolve a empresa (nula só em dado antigo). */
async function retiradaDoChat(db: DbOuTx, usuario: UsuarioSessao, retiradaId: string): Promise<{ empresaId: string | null }> {
  if (!ehUuid(retiradaId)) throw naoEncontrada();
  try {
    await exigirAcessoRetirada(db, usuario, retiradaId);
  } catch (erro) {
    if (erro instanceof ErroEmpresa) throw naoEncontrada();
    throw erro;
  }
  const [r] = await db
    .select({ empresaId: retiradasFull.empresaId })
    .from(retiradasFull)
    .where(and(eq(retiradasFull.id, retiradaId), retiradaVisivel));
  if (!r) throw naoEncontrada();
  return r;
}

/**
 * A retirada pelo código RF-… (rota do polling e páginas da conversa), com o mesmo acesso. Código que não existe, apagada
 * ou fora da empresa: `ErroChat` 404 com a mesma mensagem.
 */
export async function retiradaDoChatPorCodigo(db: DbOuTx, usuario: UsuarioSessao, codigo: string): Promise<{ retiradaId: string; empresaId: string | null }> {
  const [r] = await db.select({ id: retiradasFull.id }).from(retiradasFull).where(eq(retiradasFull.codigo, codigo));
  if (!r) throw naoEncontrada();
  const { empresaId } = await retiradaDoChat(db, usuario, r.id);
  return { retiradaId: r.id, empresaId };
}

/** A foto anexada: do tipo CHAT, da mesma retirada, enviada pelo próprio autor, sem falha e ainda sem mensagem. */
async function conferirFoto(tx: DbOuTx, retiradaId: string, evidenciaId: string, usuario: UsuarioSessao): Promise<void> {
  const [e] = await tx
    .select({ tipo: evidencias.tipo, enviadoPor: evidencias.enviadoPor, situacao: evidencias.situacaoProcessamento, usadaEm: mensagensRetirada.id })
    .from(evidencias)
    .leftJoin(mensagensRetirada, eq(mensagensRetirada.evidenciaId, evidencias.id))
    .where(and(eq(evidencias.id, evidenciaId), eq(evidencias.retiradaId, retiradaId)));
  const valida = e && e.tipo === 'CHAT' && e.enviadoPor === usuario.id && !e.usadaEm && e.situacao !== 'FALHOU' && e.situacao !== 'APAGADA';
  if (!valida) throw new ErroChat('Esta foto não pode ir nesta mensagem. Anexe a foto de novo.', 409);
}

/**
 * Envia a mensagem na conversa da retirada (texto de 1 a 2000 caracteres e/ou uma foto CHAT já enviada pelo tus). Cria a
 * conversa na primeira mensagem; a do Operador deixa a conversa aguardando o Gestor, a do Gestor a deixa respondida; as
 * duas reabrem a resolvida (evento `conversa_reaberta` na retirada). Limite de 20 por pessoa por minuto, somando as
 * conversas das devoluções e das retiradas (R6).
 */
export async function enviarMensagemRetirada(
  db: Db,
  p: { retiradaId: string; texto: string | null; evidenciaId: string | null },
  usuario: UsuarioSessao,
  agora?: Date,
): Promise<{ mensagemId: string; situacao: SituacaoConversa }> {
  const perfil = exigirQuemConversa(usuario);
  const texto = limparTexto(p.texto);
  const evidenciaId = p.evidenciaId?.trim() || null;
  if (evidenciaId && !ehUuid(evidenciaId)) throw new ErroChat('Esta foto não pode ir nesta mensagem. Anexe a foto de novo.', 409);
  const erro = validarMensagem({ texto, evidenciaId });
  if (erro) throw new ErroChat(erro, 400);
  try {
    return await db.transaction(async (tx) => {
      await limitarEsperaDoEnvio(tx);
      const r = await retiradaDoChat(tx, usuario, p.retiradaId);
      if (!r.empresaId) throw new ErroChat('Esta retirada ainda não tem empresa. Peça ao Gestor para escolher a empresa dela.', 409);
      const quando = agora ?? (await relogioDoBanco(tx));
      await exigirLimiteDeMensagens(tx, usuario.id, quando);
      if (evidenciaId) await conferirFoto(tx, p.retiradaId, evidenciaId, usuario);

      const [anterior] = await tx
        .select({ situacao: conversasRetirada.situacao })
        .from(conversasRetirada)
        .where(eq(conversasRetirada.retiradaId, p.retiradaId))
        .for('update');
      const situacao = situacaoAposMensagem(perfil);
      const quandoIso = quando.toISOString();
      const operadorVisto = perfil === 'OPERADOR' ? quandoIso : null;
      const gestorVisto = perfil === 'GESTOR' ? quandoIso : null;
      const gestorPor = perfil === 'GESTOR' ? usuario.id : null;
      // A empresa vem da retirada (e, na mensagem, da conversa): as chaves compostas garantem que nunca divergem.
      await tx.execute(sql`
        insert into "conversas_retirada" ("retirada_id", "empresa_id", "situacao", "ultima_mensagem_em", "ultima_do_perfil",
                                          "operador_visto_ate", "gestor_visto_ate", "gestor_visto_por")
        select "r"."id", "r"."empresa_id", ${situacao}::text, ${quandoIso}::timestamptz, ${perfil}::text,
               ${operadorVisto}::timestamptz, ${gestorVisto}::timestamptz, ${gestorPor}::uuid
          from "retiradas_full" "r" where "r"."id" = ${p.retiradaId}::uuid
        on conflict ("retirada_id") do update set
          "situacao" = excluded."situacao",
          "ultima_mensagem_em" = excluded."ultima_mensagem_em",
          "ultima_do_perfil" = excluded."ultima_do_perfil",
          "resolvida_em" = null,
          "resolvida_por" = null,
          "operador_visto_ate" = greatest("conversas_retirada"."operador_visto_ate", excluded."operador_visto_ate"),
          "gestor_visto_ate" = greatest("conversas_retirada"."gestor_visto_ate", excluded."gestor_visto_ate"),
          "gestor_visto_por" = coalesce(excluded."gestor_visto_por", "conversas_retirada"."gestor_visto_por")
        where excluded."ultima_mensagem_em" >= "conversas_retirada"."ultima_mensagem_em"`);
      const [nova] = await tx.execute<{ id: string }>(sql`
        insert into "mensagens_retirada" ("retirada_id", "empresa_id", "autor_id", "autor_perfil", "texto", "evidencia_id", "tinha_foto", "criada_em")
        select "c"."retirada_id", "c"."empresa_id", ${usuario.id}::uuid, ${perfil}::text, ${texto}::text, ${evidenciaId}::uuid,
               ${evidenciaId !== null}::boolean, ${quandoIso}::timestamptz
          from "conversas_retirada" "c" where "c"."retirada_id" = ${p.retiradaId}::uuid
        returning "id"`);
      if (reabreAConversa((anterior?.situacao as SituacaoConversa | undefined) ?? null)) {
        await registrarEvento(tx, { entidade: 'retirada_full', entidadeId: p.retiradaId, acao: 'conversa_reaberta', usuarioId: usuario.id, em: quando, dados: {} });
      }
      const [atual] = await tx
        .select({ situacao: conversasRetirada.situacao })
        .from(conversasRetirada)
        .where(eq(conversasRetirada.retiradaId, p.retiradaId));
      return { mensagemId: nova.id, situacao: atual.situacao as SituacaoConversa };
    });
  } catch (erro) {
    if (ehLockTimeout(erro)) throw new ErroChat(MENSAGEM_NAO_CONSEGUI_ENVIAR, 503);
    if (ehViolacaoDeUnicidade(erro)) throw new ErroChat('Esta foto não pode ir nesta mensagem. Anexe a foto de novo.', 409);
    throw erro;
  }
}

/**
 * As mensagens da retirada, da mais antiga para a mais nova. Sem `depois`: as 100 mais recentes. Com `depois`: as que
 * chegaram depois (no máximo 100). Lê quem conversa (Operador e Gestor) e quem acompanha (o Fiscal, só leitura).
 */
export async function listarMensagensRetirada(db: DbOuTx, usuario: UsuarioSessao, retiradaId: string, depois?: Date): Promise<ConversaTela> {
  if (!podeLerConversa(usuario)) throw naoEncontrada();
  await retiradaDoChat(db, usuario, retiradaId);
  const [c] = await db
    .select({
      situacao: conversasRetirada.situacao,
      ultimaMensagemEm: conversasRetirada.ultimaMensagemEm,
      operadorVistoAte: conversasRetirada.operadorVistoAte,
      gestorVistoAte: conversasRetirada.gestorVistoAte,
      resolvidaEm: conversasRetirada.resolvidaEm,
    })
    .from(conversasRetirada)
    .where(eq(conversasRetirada.retiradaId, retiradaId));
  if (!c) return { ...CONVERSA_VAZIA };

  const base = db
    .select({
      id: mensagensRetirada.id,
      autorId: mensagensRetirada.autorId,
      autorPerfil: mensagensRetirada.autorPerfil,
      autorNome: usuarios.nome,
      texto: mensagensRetirada.texto,
      criadaEm: mensagensRetirada.criadaEm,
      tinhaFoto: mensagensRetirada.tinhaFoto,
      evidenciaId: evidencias.id,
      situacaoFoto: evidencias.situacaoProcessamento,
      caminho: evidencias.caminho,
      provedor: evidencias.provedor,
    })
    .from(mensagensRetirada)
    .leftJoin(usuarios, eq(usuarios.id, mensagensRetirada.autorId))
    .leftJoin(evidencias, eq(evidencias.id, mensagensRetirada.evidenciaId));
  const linhas: LinhaMensagem[] = depois
    ? await base
        .where(and(eq(mensagensRetirada.retiradaId, retiradaId), gt(mensagensRetirada.criadaEm, depois)))
        .orderBy(asc(mensagensRetirada.criadaEm), asc(mensagensRetirada.id))
        .limit(LIMITE_MENSAGENS_POR_CONSULTA)
    : (
        await base
          .where(eq(mensagensRetirada.retiradaId, retiradaId))
          .orderBy(desc(mensagensRetirada.criadaEm), desc(mensagensRetirada.id))
          .limit(LIMITE_MENSAGENS_POR_CONSULTA + 1)
      ).reverse();
  const links = await linksDasEvidencias(fotosDasLinhas(linhas, depois));
  return montarConversaTela(usuario, c, linhas, depois, links);
}

/** Ao abrir a conversa, o lado de quem abriu fica "visto" até a última mensagem. POST, só Operador e Gestor. */
export async function marcarVistoRetirada(db: Db, usuario: UsuarioSessao, retiradaId: string, agora: Date = new Date()): Promise<void> {
  void agora;
  const perfil = exigirQuemConversa(usuario);
  await retiradaDoChat(db, usuario, retiradaId);
  const ultima = sql`(select max("m"."criada_em") from "mensagens_retirada" "m" where "m"."retirada_id" = ${retiradaId}::uuid)`;
  if (perfil === 'OPERADOR') {
    await db
      .update(conversasRetirada)
      .set({ operadorVistoAte: sql`greatest(${conversasRetirada.operadorVistoAte}, ${ultima})` })
      .where(eq(conversasRetirada.retiradaId, retiradaId));
  } else {
    await db
      .update(conversasRetirada)
      .set({ gestorVistoAte: sql`greatest(${conversasRetirada.gestorVistoAte}, ${ultima})`, gestorVistoPor: usuario.id })
      .where(eq(conversasRetirada.retiradaId, retiradaId));
  }
}

/**
 * "Marcar como resolvida" (só o Gestor). Recebe a última mensagem que o Gestor viu na tela; se chegou outra depois, recusa
 * (ele lê antes). Resolvida de novo não faz nada. Evento `conversa_resolvida` na retirada.
 */
export async function resolverConversaRetirada(
  db: Db,
  p: { retiradaId: string; ultimaMensagemEm: Date | null },
  usuario: UsuarioSessao,
  agora?: Date,
): Promise<void> {
  if (!pode(usuario.perfil, 'resolver_conversa')) throw new ErroChat('Só o Gestor marca a conversa como resolvida.', 403);
  await db.transaction(async (tx) => {
    await retiradaDoChat(tx, usuario, p.retiradaId);
    const [c] = await tx
      .select({ situacao: conversasRetirada.situacao, ultimaMensagemEm: conversasRetirada.ultimaMensagemEm })
      .from(conversasRetirada)
      .where(eq(conversasRetirada.retiradaId, p.retiradaId))
      .for('update');
    if (!c) throw new ErroChat('Ainda não há conversa nesta retirada.', 409);
    if (c.situacao === 'RESOLVIDA') return;
    if (p.ultimaMensagemEm && c.ultimaMensagemEm.getTime() > p.ultimaMensagemEm.getTime()) {
      throw new ErroChat('Chegou mensagem nova na conversa. Leia antes de marcar como resolvida.', 409);
    }
    const quando = agora ?? (await relogioDoBanco(tx));
    await tx
      .update(conversasRetirada)
      .set({
        situacao: 'RESOLVIDA',
        resolvidaEm: quando,
        resolvidaPor: usuario.id,
        gestorVistoAte: sql`greatest(${conversasRetirada.gestorVistoAte}, ${conversasRetirada.ultimaMensagemEm})`,
        gestorVistoPor: usuario.id,
      })
      .where(and(eq(conversasRetirada.retiradaId, p.retiradaId), gte(conversasRetirada.ultimaMensagemEm, c.ultimaMensagemEm)));
    await registrarEvento(tx, { entidade: 'retirada_full', entidadeId: p.retiradaId, acao: 'conversa_resolvida', usuarioId: usuario.id, em: quando, dados: {} });
  });
}
