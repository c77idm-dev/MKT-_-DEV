import { NextResponse, type NextRequest } from 'next/server';
import { obterDb } from '@/db';
import { lerEnv } from '@/lib/env';
import { criarLimitador, ipDaRequisicao } from '@/lib/limite-taxa';
import { origemPublica } from '@/lib/origem-publica';
import { configEntradaBitbrain, entradaBitbrainLigada } from '@/modules/auth/config-bitbrain';
import { opcoesCookieSessao } from '@/modules/auth/cookie-sessao';
import { entrarPeloBitbrain } from '@/modules/auth/entrada-bitbrain';
import { destinoInterno } from '@/modules/auth/passe-bitbrain';
import { paginaInicial } from '@/modules/auth/permissoes';
import { COOKIE_SESSAO } from '@/modules/auth/servidor';

export const dynamic = 'force-dynamic';

const FALHOU = '/entrar/falhou';
const SEM_ACESSO = '/entrar/sem-acesso';

// (extra) 30 pedidos por minuto por IP: o passe vale uma vez e 60 s, então isso só segura quem fica tentando.
const limitador = criarLimitador({ maximo: 30, janelaMs: 60_000 });

/**
 * (extra) Entrada pelo Bitbrain: GET /entrar?passe=...&destino=... abre a sessão sem segunda senha.
 * Toda resposta é um 303 para um caminho do próprio site (nunca para valor do passe), sem cache e sem Referer.
 * O Location é absoluto, na origem pública do pedido; sem origem válida, vai o caminho relativo.
 * O Cache-Control vem da própria resposta. O Referrer-Policy da rota perde para a regra geral do next.config.ts (visto no
 * next dev), por isso o next.config.ts tem uma regra só para /entrar, depois da geral; o da resposta fica como reforço.
 */
export async function GET(requisicao: NextRequest): Promise<NextResponse> {
  const origem = origemPublica(requisicao.headers, lerEnv());
  const resposta = (caminho: string): NextResponse => {
    const r = new NextResponse(null, { status: 303, headers: { location: origem ? `${origem}${caminho}` : caminho } });
    r.headers.set('cache-control', 'no-store');
    r.headers.set('referrer-policy', 'no-referrer');
    return r;
  };
  const recusar = (caminho: string, motivo: string, detalhe?: string): NextResponse => {
    // Nunca o passe, o e-mail ou o sub.
    console.warn('[entrada-bitbrain]', motivo, detalhe ?? '');
    return resposta(caminho);
  };

  const config = configEntradaBitbrain();
  // O limitador vem antes: pedido anônimo com a entrada desligada não gera linha de log (nem sem limite).
  const dentroDoLimite = limitador.permitir(ipDaRequisicao(requisicao.headers));
  if (!entradaBitbrainLigada(config)) return resposta(FALHOU);
  if (!dentroDoLimite) return recusar(FALHOU, 'limite');
  const parametros = requisicao.nextUrl.searchParams;
  const passe = parametros.get('passe');
  if (!passe) return recusar(FALHOU, 'sem_passe');

  let resultado;
  try {
    resultado = await entrarPeloBitbrain(obterDb(), {
      passe,
      segredo: config.segredo,
      tokenSessaoAtual: requisicao.cookies.get(COOKIE_SESSAO)?.value ?? null,
      agora: new Date(),
    });
  } catch (erro) {
    // Só o tipo do erro: a mensagem pode trazer valores da consulta.
    return recusar(FALHOU, 'erro', erro instanceof Error ? erro.name : 'desconhecido');
  }

  if (!resultado.ok) {
    return recusar(resultado.motivo === 'sem_acesso' || resultado.motivo === 'conflito' ? SEM_ACESSO : FALHOU, resultado.motivo, resultado.detalhe);
  }
  const r = resposta(destinoInterno(parametros.get('destino')) ?? paginaInicial(resultado.usuario.perfil));
  r.cookies.set(COOKIE_SESSAO, resultado.token, opcoesCookieSessao(resultado.expiraEm));
  return r;
}
