'use server';

import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { obterDb } from '@/db';
import { ipDaRequisicao } from '@/lib/limite-taxa';
import { autenticarGestor } from '@/modules/auth/autenticar';
import { configEntradaBitbrain, soPeloBitbrain } from '@/modules/auth/config-bitbrain';
import { opcoesCookieSessao } from '@/modules/auth/cookie-sessao';
import { limiteLoginPadrao, MENSAGEM_LIMITE_IP } from '@/modules/auth/limite-login';
import { paginaInicial } from '@/modules/auth/permissoes';
import { COOKIE_SESSAO } from '@/modules/auth/servidor';
import { criarSessao } from '@/modules/auth/sessoes';
import { registrarEvento } from '@/modules/historico/eventos';

export type EstadoEmergencia = { erro: string | null };

const ERRO_CREDENCIAIS = 'E-mail ou senha incorretos.';

/**
 * (extra, fase 2) Entrada de emergência: e-mail e senha, só para Gestor, para quando o Bitbrain estiver fora do ar. Só existe com
 * "só pelo Bitbrain" ligado. Mesmo limite por IP e mesmo `autenticar` do login; Operador e Fiscal com a senha certa recebem o
 * mesmo erro genérico (sem revelar o motivo) e nenhuma sessão é criada. Cada uso grava um evento (que vira alerta para os Gestores).
 */
export async function entrarEmergencia(_anterior: EstadoEmergencia, formulario: FormData): Promise<EstadoEmergencia> {
  const email = String(formulario.get('email') ?? '');
  const senha = String(formulario.get('senha') ?? '');
  if (!email || !senha) return { erro: 'Informe e-mail e senha.' };
  if (!soPeloBitbrain(configEntradaBitbrain())) return { erro: ERRO_CREDENCIAIS };

  const ip = ipDaRequisicao(await headers());
  if (limiteLoginPadrao().bloqueado(ip)) return { erro: MENSAGEM_LIMITE_IP };

  const db = obterDb();
  const resultado = await autenticarGestor(db, email, senha);
  if (!resultado.ok) {
    limiteLoginPadrao().registrarFalha(ip);
    // (segurança) Mesmo erro para "credenciais" e "bloqueado": o aviso de bloqueio revelava quais e-mails são Gestores ativos.
    return { erro: ERRO_CREDENCIAIS };
  }
  // Defesa em profundidade: autenticarGestor já recusa quem não é Gestor.
  if (resultado.usuario.perfil !== 'GESTOR') {
    limiteLoginPadrao().registrarFalha(ip);
    return { erro: ERRO_CREDENCIAIS };
  }

  const gestor = resultado.usuario;
  const { token, expiraEm } = await db.transaction(async (tx) => {
    const sessao = await criarSessao(tx, gestor.id, new Date(), 'senha');
    await registrarEvento(tx, { entidade: 'usuario', entidadeId: gestor.id, acao: 'usuario_entrou_emergencia', usuarioId: gestor.id });
    return sessao;
  });
  (await cookies()).set(COOKIE_SESSAO, token, opcoesCookieSessao(expiraEm));
  redirect(paginaInicial(gestor.perfil));
}
