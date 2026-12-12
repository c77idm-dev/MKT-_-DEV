import { and, eq } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { itensRetiradaFull, retiradasFull } from '@/db/schema';
import { retiradaVisivel } from '@/modules/apagadas/filtro';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { exigirAcessoRetirada } from '@/modules/empresas/acesso';
import { ErroEmpresa, MENSAGEM_RETIRADA_NAO_ENCONTRADA } from '@/modules/empresas/tipos';
import { LIMITE_FOTO_BYTES, LIMITE_VIDEO_BYTES, TIPOS_FOTO_ACEITOS, tiposAceitosRetiradaPorFluxo } from '@/modules/midia/dominio';
import { ErroEnvio, type MetadadosEnvio } from '@/modules/midia/erros-envio';
import { FLUXO_RETIRADA_E35, type SituacaoRetirada } from './dominio';

/**
 * (extra, E35, R3 e D10) A etiqueta e as 12: na Aberta e, como edição, enquanto o Gestor não decidiu ou falta guardar.
 * (extra, 11/12) O Vídeo de Prova do item, nas mesmas situações.
 */
const ACEITAM_FOTOS: readonly SituacaoRetirada[] = ['ABERTA', 'AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR'];

/**
 * (extra, E35) Autoriza as fotos da retirada do FLUXO 2 (plano R3), chamada pelo despachante `autorizarEnvio`
 * (`midia/recepcao.ts`) ao criar o upload (tus) e de novo ao registrar, já com a retirada travada (`registrarRecebida` trava a
 * linha antes). O despachante já conferiu o perfil, a retirada visível e do acesso, o fluxo, a lista fechada e o item presente
 * só nas 12 e no vídeo. Aqui, deny por padrão (relido dentro da trava, R4):
 * (a) arquivo: JPEG, PNG ou WebP, tamanho conhecido, até 15 MB; (extra, 11/12) só o VIDEO_PROVA (que só vale com item) é
 *     vídeo: `video/*`, até 300 MB, as mesmas mensagens da devolução;
 * (b) retirada visível, do acesso (fora: 404 igual à inexistente) e do fluxo 2, com o tipo na lista do fluxo;
 * (c) situação: a etiqueta e as 12 em ABERTA, AGUARDANDO_ANALISE e AGUARDANDO_GUARDAR (as duas últimas = edição, D10);
 *     o GUARDADO só em AGUARDANDO_GUARDAR;
 * (d) o item é desta retirada (`WHERE id = $ AND retirada_id = $`).
 */
export async function autorizarEnvioRetiradaV2(db: DbOuTx, meta: MetadadosEnvio, tamanho: number | undefined, usuario: UsuarioSessao): Promise<void> {
  // (extra, 11/12) O Vídeo de Prova do item é o único vídeo; todo o resto precisa ser foto.
  const video = meta.tipo === 'VIDEO_PROVA';
  if (video) {
    if (!meta.tipoConteudo.startsWith('video/')) throw new ErroEnvio(415, 'O Vídeo de Prova precisa ser um arquivo de vídeo.');
  } else if (!TIPOS_FOTO_ACEITOS.includes(meta.tipoConteudo)) {
    throw new ErroEnvio(415, 'A foto precisa ser JPEG, PNG ou WebP. Tire a foto de novo pela câmera.');
  }
  if (tamanho === undefined) throw new ErroEnvio(400, 'Tamanho do arquivo não informado.');
  if (tamanho <= 0 || tamanho > (video ? LIMITE_VIDEO_BYTES : LIMITE_FOTO_BYTES)) {
    throw new ErroEnvio(413, video ? 'Vídeo grande demais (máximo 300 MB). Grave em 1080p, com até 2 minutos.' : 'Foto grande demais (máximo 15 MB).');
  }
  const retiradaId = meta.retiradaId;
  if (!retiradaId) throw new ErroEnvio(400, 'Estas fotos são de uma retirada do Full.');

  const [r] = await db
    .select({ situacao: retiradasFull.situacao, fluxoVersao: retiradasFull.fluxoVersao })
    .from(retiradasFull)
    .where(and(eq(retiradasFull.id, retiradaId), retiradaVisivel));
  if (!r) throw new ErroEnvio(404, MENSAGEM_RETIRADA_NAO_ENCONTRADA);
  try {
    await exigirAcessoRetirada(db, usuario, retiradaId);
  } catch (erro) {
    if (erro instanceof ErroEmpresa) throw new ErroEnvio(404, MENSAGEM_RETIRADA_NAO_ENCONTRADA);
    throw erro;
  }
  const { semItem, comItem } = tiposAceitosRetiradaPorFluxo(r.fluxoVersao);
  if (r.fluxoVersao !== FLUXO_RETIRADA_E35 || (!semItem.includes(meta.tipo) && !comItem.includes(meta.tipo))) {
    throw new ErroEnvio(409, 'Este tipo de foto não vale para esta retirada.');
  }

  if (meta.tipo === 'GUARDADO') {
    if (meta.itemId) throw new ErroEnvio(400, 'Esta foto é da retirada, não de um item.');
    if (r.situacao !== 'AGUARDANDO_GUARDAR') throw new ErroEnvio(409, 'A foto do produto guardado só vale quando o Gestor já decidiu e falta guardar.');
    return;
  }
  if (!ACEITAM_FOTOS.includes(r.situacao)) throw new ErroEnvio(409, 'Esta retirada não aceita fotos agora. Peça ao Gestor para corrigir.');
  if (semItem.includes(meta.tipo)) {
    if (meta.itemId) throw new ErroEnvio(400, 'Esta foto é da retirada, não de um item.');
    return;
  }
  if (!meta.itemId) throw new ErroEnvio(400, 'Estas fotos são de um item da retirada: falta dizer qual.');
  const [item] = await db
    .select({ id: itensRetiradaFull.id })
    .from(itensRetiradaFull)
    .where(and(eq(itensRetiradaFull.id, meta.itemId), eq(itensRetiradaFull.retiradaId, retiradaId)));
  if (!item) throw new ErroEnvio(400, 'O item não é desta retirada.');
}
