import type { DbOuTx } from '@/db/client';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { ErroEnvio, type MetadadosEnvio } from '@/modules/midia/erros-envio';

/**
 * ESQUELETO (E34, Frente 0). Dona: Frente C.
 * Autoriza a foto do chat (tipo `CHAT`): devolução visível e da empresa do usuário (`exigirAcessoDevolucao`), limite de
 * `LIMITE_CHAT_FOTOS_POR_DEVOLUCAO` sob lock, cota de bytes (contrato R7). 404 idêntico para inexistente, apagada e fora da empresa.
 */
/* eslint-disable-next-line @typescript-eslint/no-unused-vars */
export async function autorizarEnvioChat(_db: DbOuTx, _meta: MetadadosEnvio, _tamanho: number | undefined, _usuario: UsuarioSessao): Promise<void> {
  throw new ErroEnvio(501, 'O chat ainda não está disponível.');
}
