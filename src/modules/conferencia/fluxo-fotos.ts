import { and, eq } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { devolucoes } from '@/db/schema';
import { devolucaoVisivel } from '@/modules/apagadas/filtro';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { FLUXO_E34 } from '@/modules/devolucoes/dominio';
import { exigirAcessoDevolucao } from '@/modules/empresas/acesso';
import { ErroEmpresa } from '@/modules/empresas/tipos';
import { LIMITE_FOTO_BYTES, TIPOS_FOTO_ACEITOS, ehFotoDoPacoteV2, tiposAceitosPorFluxo } from '@/modules/midia/dominio';
import { ErroEnvio, type MetadadosEnvio } from '@/modules/midia/erros-envio';

/**
 * (extra, E34) Autoriza o envio das 12 fotos do fluxo novo (`PROD_*`, `ETIQ_*`, `CODIGO_BARRAS`) e do `GUARDADO` (contrato
 * §8.2 e R11-a). Conferido ao criar o upload (tus) e de novo ao registrar, já com a devolução travada (`registrarRecebida`
 * trava a linha antes de chamar): status e empresa são relidos aqui dentro (contrato R4). Deny por padrão:
 * (a) o tipo é uma das 12 ou o `GUARDADO`, foto JPEG, PNG ou WebP de até 15 MB, com tamanho conhecido (R5);
 * (b) da devolução (não da retirada do Full), do pacote (sem `itemId`), do fluxo 2;
 * (c) as 12: EM_CONFERENCIA com a trava do usuário, ou AGUARDANDO_ANALISE / AGUARDANDO_GUARDAR (edição depois do envio) por
 *     quem acessa a empresa; o `GUARDADO`: só em AGUARDANDO_GUARDAR, por quem acessa a empresa.
 * Fora do acesso responde como devolução inexistente (404), sem vazar a existência.
 */
export async function autorizarEnvioFluxo(db: DbOuTx, meta: MetadadosEnvio, tamanho: number | undefined, usuario: UsuarioSessao): Promise<void> {
  const guardado = meta.tipo === 'GUARDADO';
  if (!guardado && !ehFotoDoPacoteV2(meta.tipo)) throw new ErroEnvio(400, 'Tipo de evidência inválido.');
  if (meta.retiradaId || !meta.devolucaoId) throw new ErroEnvio(400, 'Estas fotos são de uma devolução.');
  if (meta.itemId) throw new ErroEnvio(400, 'Estas fotos são do pacote, não de uma unidade.');
  if (!TIPOS_FOTO_ACEITOS.includes(meta.tipoConteudo)) {
    throw new ErroEnvio(415, 'A foto precisa ser JPEG, PNG ou WebP. Tire a foto de novo pela câmera.');
  }
  if (tamanho === undefined) throw new ErroEnvio(400, 'Tamanho do arquivo não informado.');
  if (tamanho <= 0 || tamanho > LIMITE_FOTO_BYTES) throw new ErroEnvio(413, 'Foto grande demais (máximo 15 MB).');

  const devolucaoId = meta.devolucaoId;
  const [d] = await db
    .select({ status: devolucoes.status, conferenteId: devolucoes.conferenteId, fluxoVersao: devolucoes.fluxoVersao })
    .from(devolucoes)
    .where(and(eq(devolucoes.id, devolucaoId), devolucaoVisivel));
  if (!d) throw new ErroEnvio(404, 'Devolução não encontrada.');
  try {
    await exigirAcessoDevolucao(db, usuario, devolucaoId);
  } catch (erro) {
    if (erro instanceof ErroEmpresa) throw new ErroEnvio(404, 'Devolução não encontrada.');
    throw erro;
  }
  if (d.fluxoVersao !== FLUXO_E34 || !tiposAceitosPorFluxo(d.fluxoVersao).includes(meta.tipo)) {
    throw new ErroEnvio(409, 'Este tipo de foto não vale para esta devolução.');
  }
  if (guardado) {
    if (d.status !== 'AGUARDANDO_GUARDAR') throw new ErroEnvio(409, 'A foto do produto guardado só vale quando o Gestor já decidiu e falta guardar.');
    return;
  }
  if (d.status === 'EM_CONFERENCIA') {
    if (d.conferenteId !== usuario.id) throw new ErroEnvio(409, 'A conferência desta devolução não está aberta por você.');
    return;
  }
  if (d.status === 'AGUARDANDO_ANALISE' || d.status === 'AGUARDANDO_GUARDAR') return;
  throw new ErroEnvio(409, 'Esta devolução não aceita fotos agora. Peça ao Gestor para corrigir.');
}
