import { and, count, eq, gte, isNull, lt, sql, sum } from 'drizzle-orm';
import type { Db, DbOuTx } from '@/db/client';
import { devolucoes, evidencias, mensagensDevolucao } from '@/db/schema';
import { devolucaoVisivel } from '@/modules/apagadas/filtro';
import { pode } from '@/modules/auth/permissoes';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { exigirAcessoDevolucao } from '@/modules/empresas/acesso';
import { ErroEmpresa, MENSAGEM_DEVOLUCAO_NAO_ENCONTRADA } from '@/modules/empresas/tipos';
import { armazenamentoDoProvedor } from '@/modules/midia/armazenamento';
import { LIMITE_CHAT_FOTOS_POR_DEVOLUCAO, LIMITE_FOTO_BYTES, TIPOS_FOTO_ACEITOS } from '@/modules/midia/dominio';
import { ErroEnvio, type MetadadosEnvio } from '@/modules/midia/erros-envio';
import { apagarTemporario } from '@/modules/midia/temporarios';
import { COTA_BYTES_CHAT_POR_DIA, PRAZO_FOTO_ORFA_HORAS } from './dominio';

/**
 * (extra, E34, Frente C) Autoriza a foto do chat (tipo `CHAT`), ao criar o upload no tus e de novo ao registrá-lo (dentro
 * da transação que trava a devolução). Regras (contrato §8.4, R5 e R7):
 * - só quem conversa (Operador e Gestor); só JPEG, PNG ou WebP (nada de SVG), com tamanho conhecido e até 15 MB;
 * - da devolução, nunca de uma unidade nem da retirada;
 * - devolução visível e do acesso do usuário: inexistente, apagada e fora da empresa respondem o MESMO 404;
 * - até 30 fotos de chat por devolução e uma cota de bytes por pessoa em 24 horas, contadas sob a trava consultiva
 *   da pessoa (`chat:<usuario>`), a mesma do limite de mensagens.
 * A foto do chat não substitui a anterior (o registro não procura "anterior" para o tipo CHAT) e não conta nas 12 do
 * pacote. O que o tus guarda é processado pela esteira de sempre (o JPEG final sai sem EXIF, com nome gerado no servidor).
 */
export async function autorizarEnvioChat(db: DbOuTx, meta: MetadadosEnvio, tamanho: number | undefined, usuario: UsuarioSessao): Promise<void> {
  if (!pode(usuario.perfil, 'conversar_devolucoes')) throw new ErroEnvio(403, 'Seu perfil não envia fotos na conversa.');
  if (meta.tipo !== 'CHAT') throw new ErroEnvio(400, 'Tipo de foto inválido para a conversa.');
  if (meta.retiradaId || !meta.devolucaoId) throw new ErroEnvio(400, 'A foto da conversa é de uma devolução.');
  if (meta.itemId) throw new ErroEnvio(400, 'A foto da conversa é da devolução, não de uma unidade.');
  if (!TIPOS_FOTO_ACEITOS.includes(meta.tipoConteudo)) throw new ErroEnvio(415, 'A foto precisa ser JPEG, PNG ou WebP.');
  if (tamanho === undefined) throw new ErroEnvio(400, 'Tamanho do arquivo não informado.');
  if (!Number.isFinite(tamanho) || tamanho <= 0 || tamanho > LIMITE_FOTO_BYTES) throw new ErroEnvio(413, 'Foto grande demais (máximo 15 MB).');

  const devolucaoId = meta.devolucaoId;
  try {
    await exigirAcessoDevolucao(db, usuario, devolucaoId);
  } catch (erro) {
    if (erro instanceof ErroEmpresa) throw new ErroEnvio(404, MENSAGEM_DEVOLUCAO_NAO_ENCONTRADA);
    throw erro;
  }
  const [d] = await db.select({ empresaId: devolucoes.empresaId }).from(devolucoes).where(and(eq(devolucoes.id, devolucaoId), devolucaoVisivel));
  if (!d) throw new ErroEnvio(404, MENSAGEM_DEVOLUCAO_NAO_ENCONTRADA);
  if (!d.empresaId) throw new ErroEnvio(409, 'Esta devolução ainda não tem empresa. Peça ao Gestor para escolher a empresa dela.');

  await db.execute(sql`select pg_advisory_xact_lock(hashtext(${`chat:${usuario.id}`}))`);
  const [{ fotos }] = await db
    .select({ fotos: count() })
    .from(evidencias)
    .where(and(eq(evidencias.devolucaoId, devolucaoId), eq(evidencias.tipo, 'CHAT')));
  if (fotos >= LIMITE_CHAT_FOTOS_POR_DEVOLUCAO) {
    throw new ErroEnvio(409, `A conversa desta devolução já tem ${LIMITE_CHAT_FOTOS_POR_DEVOLUCAO} fotos, o máximo. Descreva por texto.`);
  }
  const [{ bytes }] = await db
    .select({ bytes: sum(evidencias.tamanhoOriginal).mapWith(Number) })
    .from(evidencias)
    .where(and(eq(evidencias.tipo, 'CHAT'), eq(evidencias.enviadoPor, usuario.id), gte(evidencias.enviadoEm, sql`now() - interval '24 hours'`)));
  if ((bytes ?? 0) + tamanho > COTA_BYTES_CHAT_POR_DIA) {
    throw new ErroEnvio(429, 'Você já mandou muitas fotos na conversa nas últimas 24 horas. Tente mais tarde ou descreva por texto.');
  }
}

/**
 * R7: limpeza das fotos do chat que não entraram em nenhuma mensagem (o anexo foi trocado ou a mensagem nunca saiu)
 * depois de `PRAZO_FOTO_ORFA_HORAS`. Tarefa do sistema (sem usuário; feita para rodar junto da `limpeza.temporarios`).
 * Apaga a linha e o arquivo (final e temporário). Devolve quantas apagou.
 */
export async function limparFotosOrfasDoChat(db: Db, agora: Date): Promise<number> {
  const limite = new Date(agora.getTime() - PRAZO_FOTO_ORFA_HORAS * 60 * 60 * 1000);
  const orfas = await db
    .select({ id: evidencias.id, caminho: evidencias.caminho, provedor: evidencias.provedor, temporario: evidencias.caminhoTemporario })
    .from(evidencias)
    .leftJoin(mensagensDevolucao, eq(mensagensDevolucao.evidenciaId, evidencias.id))
    .where(and(eq(evidencias.tipo, 'CHAT'), isNull(mensagensDevolucao.id), lt(evidencias.enviadoEm, limite)));
  let apagadas = 0;
  for (const f of orfas) {
    // Apaga só se continua órfã (uma mensagem pode ter acabado de usá-la).
    const [removida] = await db
      .delete(evidencias)
      .where(and(eq(evidencias.id, f.id), sql`not exists (select 1 from "mensagens_devolucao" "m" where "m"."evidencia_id" = ${f.id}::uuid)`))
      .returning({ id: evidencias.id });
    if (!removida) continue;
    if (f.caminho && f.provedor) await armazenamentoDoProvedor(f.provedor).apagar(f.caminho).catch(() => undefined);
    if (f.temporario) await apagarTemporario(f.temporario);
    apagadas += 1;
  }
  return apagadas;
}
