'use server';

import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { obterDb } from '@/db';
import { ipDaRequisicao } from '@/lib/limite-taxa';
import { autenticar } from '@/modules/auth/autenticar';
import { limiteLoginPadrao, MENSAGEM_LIMITE_IP } from '@/modules/auth/limite-login';
import { configEntradaBitbrain, soPeloBitbrain, urlDeSaidaDoBitbrain } from '@/modules/auth/config-bitbrain';
import { opcoesCookieSessao } from '@/modules/auth/cookie-sessao';
import { paginaInicial } from '@/modules/auth/permissoes';
import { COOKIE_SESSAO } from '@/modules/auth/servidor';
import { criarSessao, encerrarSessao, origemDaSessao } from '@/modules/auth/sessoes';

export type EstadoLogin = { erro: string | null };

export async function entrar(_anterior: EstadoLogin, formulario: FormData): Promise<EstadoLogin> {
  const email = String(formulario.get('email') ?? '');
  const senha = String(formulario.get('senha') ?? '');
  if (!email || !senha) return { erro: 'Informe e-mail e senha.' };
  // (extra, fase 2) Só pelo Bitbrain: o login com senha não existe, nem por requisição montada à mão (a emergência tem ação própria).
  if (soPeloBitbrain(configEntradaBitbrain())) return { erro: 'E-mail ou senha incorretos.' };

  const ip = ipDaRequisicao(await headers());
  if (limiteLoginPadrao().bloqueado(ip)) return { erro: MENSAGEM_LIMITE_IP };

  const db = obterDb();
  const resultado = await autenticar(db, email, senha);
  if (!resultado.ok) {
    limiteLoginPadrao().registrarFalha(ip);
    // (segurança) Mesmo erro para "credenciais" e "bloqueado": a mensagem de bloqueio revelava quais e-mails existem
    // (e-mail falso = "credenciais"; e-mail real após 5 erros = "bloqueado"), o que permitia enumerar contas e Gestores.
    return { erro: 'E-mail ou senha incorretos.' };
  }

  const loja = await cookies();
  // (segurança, B6) Rotação de sessão: o login com senha encerra a sessão que o cookie trazia antes de abrir a nova (como o /entrar).
  const sessaoAnterior = loja.get(COOKIE_SESSAO)?.value;
  if (sessaoAnterior) await encerrarSessao(db, sessaoAnterior).catch(() => undefined);
  const { token, expiraEm } = await criarSessao(db, resultado.usuario.id);
  loja.set(COOKIE_SESSAO, token, opcoesCookieSessao(expiraEm));
  // (E29) O Operador começa na Bancada; quem acompanha, no Fluxo.
  redirect(paginaInicial(resultado.usuario.perfil));
}

export async function sair(): Promise<void> {
  const loja = await cookies();
  const token = loja.get(COOKIE_SESSAO)?.value;
  const db = obterDb();
  // (extra) Quem entrou pelo Bitbrain sai também de lá: a origem é lida antes de encerrar e, se a leitura falhar, a sessão
  // e o cookie são encerrados do mesmo jeito (a origem vira desconhecida e vai para o /login).
  const origem = token ? await origemDaSessao(db, token).catch(() => null) : null;
  try {
    if (token) await encerrarSessao(db, token);
  } finally {
    // O cookie sai mesmo que o banco falhe ao encerrar a sessão.
    loja.delete(COOKIE_SESSAO);
  }
  // O endereço externo vem só da configuração do servidor; nada do pedido entra nele.
  // Só pelo Bitbrain (fase 2): qualquer sessão, de senha ou do Bitbrain, sai pelo Bitbrain.
  const config = configEntradaBitbrain();
  const saidaDoBitbrain = origem === 'bitbrain' || soPeloBitbrain(config) ? urlDeSaidaDoBitbrain(config) : null;
  redirect(saidaDoBitbrain ?? '/login');
}
