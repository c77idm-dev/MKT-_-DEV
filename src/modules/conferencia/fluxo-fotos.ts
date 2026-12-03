import type { DbOuTx } from '@/db/client';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { ErroEnvio, type MetadadosEnvio } from '@/modules/midia/erros-envio';

/**
 * ESQUELETO (E34, Frente 0). Dona: Frente A.
 * Autoriza o envio das 12 fotos do fluxo novo (`PROD_*`, `ETIQ_*`, `CODIGO_BARRAS`) e do `GUARDADO`:
 * (a) o tipo está em `tiposAceitosPorFluxo(2)`; (b) devolução do fluxo 2; (c) EM_CONFERENCIA com a trava do usuário, ou
 * AGUARDANDO_ANALISE / AGUARDANDO_GUARDAR por quem acessa a empresa (`exigirAcessoDevolucao`); `GUARDADO` só em
 * AGUARDANDO_GUARDAR; (d) sem `itemId`. Revalida status e empresa dentro da trava da devolução (contrato R4).
 */
/* eslint-disable-next-line @typescript-eslint/no-unused-vars */
export async function autorizarEnvioFluxo(_db: DbOuTx, _meta: MetadadosEnvio, _tamanho: number | undefined, _usuario: UsuarioSessao): Promise<void> {
  throw new ErroEnvio(501, 'As fotos do novo fluxo ainda não estão disponíveis.');
}
