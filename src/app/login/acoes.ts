'use server';

import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { obterDb } from '@/db';
import { ipDaRequisicao } from '@/lib/limite-taxa';
import { autenticar } from '@/modules/auth/autenticar';
import { limiteLoginPadrao, MENSAGEM_LIMITE_IP } from '@/modules/auth/limite-login';
import { configEntradaBitbrain, entradaBitbrainLigada } from '@/modules/auth/config-bitbrain';
import { opcoesCookieSessao } from '@/modules/auth/cookie-sessao';
import { paginaInicial } from '@/modules/auth/permissoes';
import { COOKIE_SESSAO } from '@/modules/auth/servidor';
import { criarSessao, encerrarSessao, origemDaSessao } from '@/modules/auth/sessoes';

export type EstadoLogin = { erro: string | null };

export async function entrar(_anterior: EstadoLogin, formulario: FormData): Promise<EstadoLogin> {
  const email = String(formulario.get('email') ?? '');
  const senha = String(formulario.get('senha') ?? '');
  if (!email || !senha) return { erro: 'Informe e-mail e senha.' };

  const ip = ipDaRequisicao(await headers());
  if (limiteLoginPadrao().bloqueado(ip)) return { erro: MENSAGEM_LIMITE_IP };

  const db = obterDb();
  const resultado = await autenticar(db, email, senha);
  if (!resultado.ok) {
    limiteLoginPadrao().registrarFalha(ip);
    return {
      erro:
        resultado.motivo === 'bloqueado'
          ? 'Acesso bloqueado por muitas tentativas. Tente de novo em 15 minutos.'
          : 'E-mail ou senha incorretos.',
    };
  }

  const { token, expiraEm } = await criarSessao(db, resultado.usuario.id);
  (await cookies()).set(COOKIE_SESSAO, token, opcoesCookieSessao(expiraEm));
  // (E29) O Operador começa na Bancada; quem acompanha, no Fluxo.
  redirect(paginaInicial(resultado.usuario.perfil));
}

export async function sair(): Promise<void> {
  const loja = await cookies();
  const token = loja.get(COOKIE_SESSAO)?.value;
  const db = obterDb();
  // (extra) Aparelho dividido: quem entrou pelo Bitbrain continua logado lá; o login avisa (a origem é lida antes de encerrar).
  const origem = token ? await origemDaSessao(db, token) : null;
  if (token) await encerrarSessao(db, token);
  loja.delete(COOKIE_SESSAO);
  redirect(origem === 'bitbrain' && entradaBitbrainLigada(configEntradaBitbrain()) ? '/login?aviso=bitbrain' : '/login');
}
