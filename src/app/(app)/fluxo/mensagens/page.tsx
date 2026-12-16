import type { Metadata } from 'next';
import Link from 'next/link';
import { ConversaDevolucao } from '@/components/chat/ConversaDevolucao';
import { configSuporte } from '@/modules/suporte/config';
import { ConversaRetirada } from '@/components/chat/ConversaRetirada';
import { quandoNaLista } from '@/components/chat/apresentacao';
import { Paginacao } from '@/components/Paginacao';
import { Selo } from '@/components/Selo';
import { ALERTA_ATENCAO, BOTAO_SECUNDARIO, CAMPO, LINK_VOLTAR, VAZIO } from '@/components/estilos';
import { obterDb } from '@/db';
import { lerPagina, primeiroValor, type ParametrosBusca } from '@/lib/parametros';
import { pode } from '@/modules/auth/permissoes';
import { exigirOuBancada } from '@/modules/auth/servidor';
import { caixaDeEntrada, contagemAbertas, type LinhaCaixa } from '@/modules/chat/caixa';
import { cabecalhoDaConversa, rotuloSituacaoRetirada, type CabecalhoConversa } from '@/modules/chat/cabecalho';
import {
  ABAS_CAIXA,
  ehAbaCaixa,
  LINHAS_POR_PAGINA_CAIXA,
  normalizarCodigoConversa,
  ROTULO_ABA_CAIXA,
  tipoDoCodigoConversa,
  type AbaCaixa,
} from '@/modules/chat/dominio';
import { ROTULO_CANAL } from '@/modules/devolucoes/dominio';
import { obterEscopo } from '@/modules/empresas/escopo-servidor';

export const metadata: Metadata = { title: 'Conversas · Gestão de Devoluções' };

type Filtro = { aba: AbaCaixa; q: string; pagina: number; conversa?: string | null; empresa?: string };

/** Monta o endereço da caixa mantendo a aba, a busca, a página e a empresa pedida. */
function hrefDaCaixa(f: Filtro, mudancas: Partial<Filtro> = {}): string {
  const x = { ...f, ...mudancas };
  const p = new URLSearchParams();
  if (x.aba !== 'ABERTAS') p.set('aba', x.aba);
  if (x.q) p.set('q', x.q);
  if (x.pagina > 1) p.set('pagina', String(x.pagina));
  if (x.empresa) p.set('empresa', x.empresa);
  if (x.conversa) p.set('conversa', x.conversa);
  const qs = p.toString();
  return `/fluxo/mensagens${qs ? `?${qs}` : ''}`;
}

function LinhaDaCaixa({ l, f, aberta, agora }: { l: LinhaCaixa; f: Filtro; aberta: boolean; agora: Date }) {
  // (E35) A conversa da retirada leva o selo "Retirada do Full" no lugar do canal.
  const canal = l.tipo === 'RETIRADA' ? null : l.canal ? ROTULO_CANAL[l.canal] : 'A identificar';
  const rodape =
    l.situacao === 'AGUARDANDO_GESTOR' ? `Operador · ${l.produto ?? 'sem produto'}` : l.situacao === 'RESPONDIDA' ? 'Aguardando o Operador' : (l.produto ?? '');
  return (
    <li>
      <Link
        href={hrefDaCaixa(f, { conversa: l.codigo })}
        aria-current={aberta ? 'true' : undefined}
        data-testid="linha-conversa"
        className={`flex min-h-11 flex-col gap-1 border-t border-borda px-4 py-3 hover:bg-fundo ${aberta ? 'bg-destaque-suave' : ''}`}
      >
        <span className="flex items-start justify-between gap-2">
          <b className="flex items-center gap-2 text-sm">
            {l.naoVistaPeloGestor && (
              <span className="inline-block size-2 shrink-0 rounded-full bg-destaque" aria-label="Não lida" role="img" />
            )}
            <span className="font-mono">{l.codigo}</span>
            {canal ? ` · ${canal}` : <Selo texto="Retirada do Full" tom="neutro" />}
          </b>
          <span className="shrink-0 text-xs text-texto-2">{quandoNaLista(l.ultimaMensagemEm.toISOString(), agora)}</span>
        </span>
        <span className={`text-[13px] [overflow-wrap:anywhere] ${l.naoVistaPeloGestor ? 'text-texto' : 'text-texto-2'}`}>
          {l.ultimaDoPerfil === 'GESTOR' ? 'Você: ' : ''}
          {l.trecho}
        </span>
        <span className="flex items-center justify-between gap-2 text-xs text-texto-2">
          <span className="[overflow-wrap:anywhere]">{rodape}</span>
          {l.situacao === 'RESOLVIDA' && <Selo texto="Resolvida" tom="bom" />}
        </span>
      </Link>
    </li>
  );
}

/** O texto curto abaixo do código: empresa, canal (ou situação da retirada), quantidade e quem recebeu. */
function detalhesDoTopo(c: CabecalhoConversa): string {
  const partes =
    c.tipo === 'RETIRADA'
      ? [c.empresaNome, rotuloSituacaoRetirada(c.situacao), `${c.itens} ${c.itens === 1 ? 'item' : 'itens'}`, `${c.unidades} un.`]
      : [c.empresaNome, c.canal ? ROTULO_CANAL[c.canal] : null, `${c.unidades} un.`];
  return [...partes, c.recebidaPorNome ? `recebido por ${c.recebidaPorNome}` : null].filter(Boolean).join(' · ');
}

function TopoDaConversa({ c, voltar, outraEmpresa }: { c: CabecalhoConversa; voltar: string; outraEmpresa: boolean }) {
  const retirada = c.tipo === 'RETIRADA';
  const detalhes = detalhesDoTopo(c);
  return (
    <div className="flex flex-col gap-2 border-b border-borda pb-3">
      <Link href={voltar} className={`${LINK_VOLTAR} lg:hidden`}>
        ← Conversas
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base font-bold [overflow-wrap:anywhere]">
            <span className="font-mono">{c.codigo}</span>
            {c.produto ? ` · ${c.produto}` : ''}
          </h2>
          {retirada && <Selo texto="Retirada do Full" tom="neutro" />}
          <p className="text-xs text-texto-2">{detalhes}</p>
        </div>
        <Link href={retirada ? `/fluxo/retiradas-full/${c.codigo}` : `/fluxo/devolucoes/${c.codigo}`} className={BOTAO_SECUNDARIO}>
          {retirada ? 'Abrir retirada' : 'Abrir devolução'}
        </Link>
      </div>
      {outraEmpresa && c.empresaNome && (
        <p className={ALERTA_ATENCAO}>
          {retirada ? 'Esta retirada' : 'Esta devolução'} é da empresa {c.empresaNome}.
        </p>
      )}
    </div>
  );
}

/**
 * (extra, E34, Frente C) Caixa de conversas do Gestor (contrato §5.1): por empresa ativa, abas Abertas (o Operador falou
 * por último), Respondidas e Todas, busca por devolução, retirada ou texto. (extra, E35) As conversas das retiradas do Full
 * entram na mesma lista, com o selo "Retirada do Full" e o link para a retirada. No computador, a lista e a conversa lado a lado; no
 * celular, a lista e, ao tocar, a conversa (com "← Conversas"). Ver: `acompanhar`; escrever e resolver: só o Gestor.
 */
export default async function PaginaMensagens({ searchParams }: { searchParams: Promise<ParametrosBusca> }) {
  const usuario = await exigirOuBancada('acompanhar');
  const parametros = await searchParams;
  const empresaPedida = primeiroValor(parametros.empresa);
  const escopo = await obterEscopo(usuario, empresaPedida || null);
  const abaPedida = primeiroValor(parametros.aba);
  const filtro: Filtro = {
    aba: ehAbaCaixa(abaPedida) ? abaPedida : 'ABERTAS',
    q: primeiroValor(parametros.q).slice(0, 100),
    pagina: lerPagina(parametros),
    empresa: empresaPedida || undefined,
  };
  const db = obterDb();
  const [{ linhas, total }, abertas] = await Promise.all([
    caixaDeEntrada(db, escopo, { aba: filtro.aba, pagina: filtro.pagina, busca: filtro.q }),
    contagemAbertas(db, escopo),
  ]);
  const codigoAberto = normalizarCodigoConversa(primeiroValor(parametros.conversa));
  const aberta = codigoAberto ? await cabecalhoDaConversa(db, usuario, codigoAberto) : null;
  const agora = new Date();
  const comFiltro = { ...filtro, conversa: aberta?.codigo ?? null };

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
      <div className={aberta ? 'hidden lg:block' : ''}>
        <Link href="/fluxo" className={LINK_VOLTAR}>
          ← Fluxo
        </Link>
        <h1 className="text-xl font-bold md:text-2xl">Conversas com o Operador</h1>
      </div>

      <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
        <section
          aria-label="Lista de conversas"
          className={`${aberta ? 'hidden lg:flex' : 'flex'} min-w-0 flex-col overflow-hidden rounded-2xl border border-borda bg-superficie lg:w-[420px] lg:shrink-0`}
        >
          <nav aria-label="Abas da caixa" className="flex border-b border-borda px-2">
            {ABAS_CAIXA.map((aba) => (
              <Link
                key={aba}
                href={hrefDaCaixa(filtro, { aba, pagina: 1, conversa: null })}
                aria-current={filtro.aba === aba ? 'page' : undefined}
                className={`inline-flex min-h-11 items-center border-b-2 px-3 text-sm font-semibold ${
                  filtro.aba === aba ? 'border-destaque text-texto' : 'border-transparent text-texto-2'
                }`}
              >
                {ROTULO_ABA_CAIXA[aba]}
                {aba === 'ABERTAS' ? ` · ${abertas}` : ''}
              </Link>
            ))}
          </nav>
          <form action="/fluxo/mensagens" className="flex gap-2 px-4 py-3" role="search">
            {filtro.aba !== 'ABERTAS' && <input type="hidden" name="aba" value={filtro.aba} />}
            {filtro.empresa && <input type="hidden" name="empresa" value={filtro.empresa} />}
            <label htmlFor="busca-conversas" className="sr-only">
              Buscar por devolução, retirada ou texto
            </label>
            <input id="busca-conversas" name="q" type="search" defaultValue={filtro.q} placeholder="Buscar por devolução, retirada ou texto…" maxLength={100} className={CAMPO} />
            <button type="submit" className={BOTAO_SECUNDARIO}>
              Buscar
            </button>
          </form>
          {linhas.length === 0 ? (
            <p className={`${VAZIO} mx-4 mb-4`}>
              {filtro.q ? 'Nenhuma conversa encontrada.' : filtro.aba === 'ABERTAS' ? 'Nenhuma conversa esperando você.' : 'Nenhuma conversa ainda.'}
            </p>
          ) : (
            <ul aria-label="Conversas">
              {linhas.map((l) => (
                <LinhaDaCaixa key={l.codigo} l={l} f={comFiltro} aberta={l.codigo === aberta?.codigo} agora={agora} />
              ))}
            </ul>
          )}
          <div className="px-4 pb-3">
            <Paginacao pagina={filtro.pagina} total={total} porPagina={LINHAS_POR_PAGINA_CAIXA} hrefDaPagina={(pagina) => hrefDaCaixa(comFiltro, { pagina })} />
          </div>
        </section>

        <section aria-label="Conversa" className={`${aberta ? 'flex' : 'hidden lg:flex'} min-w-0 flex-1 flex-col gap-3 rounded-2xl border border-borda bg-superficie p-4`}>
          {aberta ? (
            <>
              <TopoDaConversa c={aberta} voltar={hrefDaCaixa(comFiltro, { conversa: null })} outraEmpresa={aberta.empresaId !== escopo.empresaId} />
              {aberta.tipo === 'RETIRADA' ? (
                <ConversaRetirada key={aberta.retiradaId} retiradaId={aberta.retiradaId} codigo={aberta.codigo} podeResolver={pode(usuario.perfil, 'resolver_conversa')} suporte={configSuporte().ligado} />
              ) : (
                <ConversaDevolucao key={aberta.devolucaoId} devolucaoId={aberta.devolucaoId} codigo={aberta.codigo} podeResolver={pode(usuario.perfil, 'resolver_conversa')} suporte={configSuporte().ligado} />
              )}
            </>
          ) : codigoAberto ? (
            <p className={VAZIO}>{tipoDoCodigoConversa(codigoAberto) === 'retirada' ? 'Retirada não encontrada.' : 'Devolução não encontrada.'}</p>
          ) : (
            <p className="py-10 text-center text-sm text-texto-2">Escolha uma conversa na lista.</p>
          )}
        </section>
      </div>
    </div>
  );
}
