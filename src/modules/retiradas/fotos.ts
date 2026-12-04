import type { DbOuTx } from '@/db/client';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { ErroEnvio, type MetadadosEnvio } from '@/modules/midia/erros-envio';

/**
 * (extra, E35) ESQUELETO da Frente 0; dona: Frente A (assinatura congelada, plano §11.2).
 *
 * Autoriza as fotos da retirada do FLUXO 2, chamada pelo despachante `autorizarEnvio` (`midia/recepcao.ts`) ao criar o upload
 * (tus) e de novo ao registrar, já com a retirada travada (`registrarRecebida` trava a linha antes). Quando chega aqui, o
 * despachante JÁ conferiu: perfil `operar_devolucoes`; retirada existente, visível (não apagada) e do acesso do usuário
 * (fora do acesso = 404 igual a inexistente); `fluxo_versao = 2`; o tipo na lista fechada `tiposAceitosRetiradaPorFluxo(2)`;
 * `itemId` presente só nos tipos `comItem` (as 12) e ausente nos `semItem` (`FOTO_1_ETIQUETA`, `GUARDADO`).
 * Falta à Frente A (R3): arquivo (JPEG/PNG/WebP, tamanho conhecido, até 15 MB); situação (`FOTO_1_ETIQUETA` e as 12 em
 * ABERTA, AGUARDANDO_ANALISE, AGUARDANDO_GUARDAR; `GUARDADO` só em AGUARDANDO_GUARDAR); item da retirada
 * (`WHERE id = $ AND retirada_id = $`). Deny por padrão: enquanto esqueleto, recusa tudo com 501.
 */
export async function autorizarEnvioRetiradaV2(db: DbOuTx, meta: MetadadosEnvio, tamanho: number | undefined, usuario: UsuarioSessao): Promise<void> {
  void db;
  void meta;
  void tamanho;
  void usuario;
  throw new ErroEnvio(501, 'As fotos do fluxo novo da retirada ainda não estão disponíveis.');
}
