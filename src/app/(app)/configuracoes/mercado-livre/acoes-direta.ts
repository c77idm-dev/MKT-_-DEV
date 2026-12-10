'use server';

import { eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { urlAutorizacaoFalsa } from '@/conectores/marketplace/mercadolivre/falso';
import { montarUrlAutorizacao } from '@/conectores/marketplace/mercadolivre/oauth';
import { obterDb } from '@/db';
import { contasBitbrain } from '@/db/schema';
import { exigirPermissao } from '@/modules/auth/servidor';
import { chaveCriptografia, configML, ErroConfiguracaoML, faltasConexaoDireta, podeConectarDireto, usaMLFalso } from '@/modules/mercado-livre/config';
import { MENSAGEM_ERRO_CONEXAO } from '@/modules/mercado-livre/conexao';
import { contasComVendedorRepetido, voltarAoBitbrain } from '@/modules/mercado-livre/contas-diretas';
import { CAMINHO_RETORNO_ML, COOKIE_OAUTH_ML, criarEstadoOAuth, VALIDADE_ESTADO_MS } from '@/modules/mercado-livre/oauth-estado';
import type { EstadoConta } from './acoes';

function empresaDe(dados: FormData): string {
  const valor = dados.get('empresa');
  return typeof valor === 'string' ? valor.trim().slice(0, 100) : '';
}

/**
 * (extra) "Conectar direto no ML" / "Reconectar": liga uma conta do Bitbrain direto ao ML. Grava o state no cookie cifrado,
 * com a conta pedida, e manda o navegador ao ML (como conectarAcao). Só o Gestor.
 */
export async function conectarDiretoAcao(dados: FormData): Promise<EstadoConta> {
  const usuario = await exigirPermissao('administrar');
  const config = configML();
  if (config.modo !== 'bitbrain') return { erros: ['Esta ação só vale com ML_CONECTOR=bitbrain.'] };
  if (!podeConectarDireto(config))
    return {
      erros: [`Faltam no servidor: ${faltasConexaoDireta(config).join(', ')}.`],
    };
  const empresa = empresaDe(dados);
  const db = obterDb();
  const [existe] = await db.select({ empresa: contasBitbrain.empresa }).from(contasBitbrain).where(eq(contasBitbrain.empresa, empresa));
  if (!existe) return { erros: [MENSAGEM_ERRO_CONEXAO.conta_desconhecida] };
  if ((await contasComVendedorRepetido(db)).has(empresa)) return { erros: [MENSAGEM_ERRO_CONEXAO.vendedor_repetido] };
  let destino: string;
  try {
    const { cookie, state, challenge } = criarEstadoOAuth({
      usuarioId: usuario.id,
      usarPkce: config.usarPkce,
      chave: chaveCriptografia(config),
      agora: new Date(),
      conta: empresa,
    });
    (await cookies()).set(COOKIE_OAUTH_ML, cookie, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      path: CAMINHO_RETORNO_ML,
      maxAge: VALIDADE_ESTADO_MS / 1000,
    });
    destino = usaMLFalso(config)
      ? urlAutorizacaoFalsa(state)
      : montarUrlAutorizacao({
          clientId: config.clientId,
          redirectUri: config.redirectUri,
          state,
          codeChallenge: challenge ?? undefined,
        });
  } catch (erro) {
    if (erro instanceof ErroConfiguracaoML) return { erros: [erro.message] };
    throw erro;
  }
  redirect(destino);
}

/** (extra) "Voltar ao Bitbrain": apaga a conexão direta da conta; ela volta a ser lida pelo Bitbrain. Só o Gestor. */
export async function voltarAoBitbrainAcao(dados: FormData): Promise<EstadoConta> {
  const usuario = await exigirPermissao('administrar');
  const apagou = await voltarAoBitbrain(obterDb(), empresaDe(dados), usuario, new Date());
  if (!apagou) return { erros: ['Esta conta já está no Bitbrain.'] };
  revalidatePath('/configuracoes/mercado-livre');
  redirect('/configuracoes/mercado-livre?ok=voltou_bitbrain');
}
