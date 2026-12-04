import type { Metadata } from 'next';
import Link from 'next/link';
import { SELO_RETIRADA } from '@/components/analise/FilaAnalise';
import { Paginacao } from '@/components/Paginacao';
import { Selo } from '@/components/Selo';
import { BOTAO_SECUNDARIO, CAMPO, LINK_VOLTAR, ROTULO, VAZIO } from '@/components/estilos';
import { obterDb } from '@/db';
import { formatarDataHora } from '@/lib/formatar';
import { lerPagina, primeiroValor, type ParametrosBusca } from '@/lib/parametros';
import { retiradaPorCodigoComAcesso } from '@/modules/analise/consultas-retiradas';
import { ROTULO_RESUMO_DECISAO, textoDoTempo, type ResumoDecisao } from '@/modules/analise/dominio';
import { exigirOuBancada } from '@/modules/auth/servidor';
import { exigirAcessoDevolucaoPorCodigo } from '@/modules/empresas/acesso';
import { obterEscopo } from '@/modules/empresas/escopo-servidor';
import { ErroEmpresa } from '@/modules/empresas/tipos';
import { historicoDoGestor, quemDecidiu, type FiltroHistorico, type LinhaHistorico } from '@/modules/historico/historico-gestor';
import { SecaoHistorico } from '../devolucoes/[codigo]/secoes/SecaoHistorico';
import { SecaoLinhaDoTempoRetirada } from '../retiradas-full/[codigo]/secoes/SecaoLinhaDoTempoRetirada';

export const metadata: Metadata = { title: 'Histórico · Gestão de Devoluções' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIA = /^\d{4}-\d{2}-\d{2}$/;
const CODIGO = /^DEV-\d{6,12}$/;
/** (extra, E35) A retirada do Full também abre a linha do tempo aqui. */
const CODIGO_RETIRADA = /^RF-\d{6,12}$/;
const POR_PAGINA = [15, 30, 50] as const;
const TOM: Record<ResumoDecisao, 'bom' | 'erro' | 'atencao'> = { BOM: 'bom', PROBLEMA: 'erro', MISTA: 'atencao' };

/** O dia (AAAA-MM-DD) no fuso da operação: São Paulo não tem horário de verão desde 2019. */
function inicioDoDia(dia: string): Date {
  return new Date(`${dia}T00:00:00.000-03:00`);
}
function fimDoDia(dia: string): Date {
  return new Date(`${dia}T23:59:59.999-03:00`);
}

function Decisao({ l }: { l: LinhaHistorico }) {
  return l.decisao ? <Selo texto={ROTULO_RESUMO_DECISAO[l.decisao]} tom={TOM[l.decisao]} /> : <span className="text-texto-2">—</span>;
}

/** (extra, E35) O selo que separa a retirada do Full da devolução na lista. */
function SeloRetirada({ l }: { l: LinhaHistorico }) {
  return l.tipo === 'RETIRADA' ? <Selo texto={SELO_RETIRADA} tom="destaque" /> : null;
}

/**
 * (extra, E34) Histórico do Gestor: o que foi finalizado na empresa ativa (decididas, concluídas, canceladas e retiradas do
 * Full conferidas ou, (extra, E35) no fluxo 2, decididas pelo Gestor), com filtros por período, decisão e quem decidiu. A linha
 * abre a linha do tempo aqui mesmo (da devolução ou, (extra, E35) da retirada, com o selo "Retirada do Full").
 */
export default async function PaginaHistorico({ searchParams }: { searchParams: Promise<ParametrosBusca> }) {
  const usuario = await exigirOuBancada('acompanhar');
  const p = await searchParams;
  const pedida = primeiroValor(p.empresa);
  const empresa = UUID.test(pedida) ? pedida : null;
  const db = obterDb();
  const escopo = await obterEscopo(usuario, empresa);

  const de = DIA.test(primeiroValor(p.de)) ? primeiroValor(p.de) : '';
  const ate = DIA.test(primeiroValor(p.ate)) ? primeiroValor(p.ate) : '';
  const decisao = primeiroValor(p.decisao);
  const quem = primeiroValor(p.quem);
  const porPaginaPedida = Number(primeiroValor(p.porPagina));
  const porPagina = (POR_PAGINA as readonly number[]).includes(porPaginaPedida) ? (porPaginaPedida as FiltroHistorico['porPagina']) : 15;
  const filtro: FiltroHistorico = {
    ...(de ? { de: inicioDoDia(de) } : {}),
    ...(ate ? { ate: fimDoDia(ate) } : {}),
    ...(decisao === 'BOM' || decisao === 'PROBLEMA' || decisao === 'MISTA' ? { decisao } : {}),
    ...(UUID.test(quem) ? { decididoPor: quem } : {}),
    pagina: lerPagina(p),
    porPagina,
  };
  const [{ linhas, total }, pessoas] = await Promise.all([historicoDoGestor(db, escopo, filtro), quemDecidiu(db, escopo)]);

  const base = {
    ...(empresa ? { empresa } : {}),
    ...(de ? { de } : {}),
    ...(ate ? { ate } : {}),
    ...(filtro.decisao ? { decisao: filtro.decisao } : {}),
    ...(filtro.decididoPor ? { quem: filtro.decididoPor } : {}),
    ...(porPagina !== 15 ? { porPagina: String(porPagina) } : {}),
  };
  const url = (extra: Record<string, string>) => `/fluxo/historico?${new URLSearchParams({ ...base, ...extra }).toString()}`;

  const linha = primeiroValor(p.linha).trim().toUpperCase();
  let aberta: { tipo: LinhaHistorico['tipo']; id: string; codigo: string } | null = null;
  try {
    if (CODIGO.test(linha)) aberta = { tipo: 'DEVOLUCAO', id: (await exigirAcessoDevolucaoPorCodigo(db, usuario, linha)).devolucaoId, codigo: linha };
    else if (CODIGO_RETIRADA.test(linha)) aberta = { tipo: 'RETIRADA', id: (await retiradaPorCodigoComAcesso(db, usuario, linha)).retiradaId, codigo: linha };
  } catch (erro) {
    if (!(erro instanceof ErroEmpresa)) throw erro;
  }
  const destino = (l: LinhaHistorico) => url({ linha: l.codigo, pagina: String(filtro.pagina) });

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
      <div className="flex flex-col">
        <Link href={empresa ? `/fluxo/analise?empresa=${empresa}` : '/fluxo/analise'} className={LINK_VOLTAR}>
          ← Análise
        </Link>
        <h1 className="text-2xl font-bold">Histórico de decisões (extra)</h1>
        <p className="text-sm text-texto-2">O que já foi decidido e finalizado nesta empresa. Toque numa linha para ver a linha do tempo.</p>
      </div>

      <form method="get" action="/fluxo/historico" className="grid grid-cols-2 gap-3 rounded-xl border border-borda bg-superficie p-3 sm:grid-cols-3 lg:grid-cols-6 lg:items-end">
        {empresa && <input type="hidden" name="empresa" value={empresa} />}
        <div className="flex flex-col gap-1">
          <label htmlFor="hist-de" className={ROTULO}>
            De
          </label>
          <input id="hist-de" type="date" name="de" defaultValue={de} className={CAMPO} />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="hist-ate" className={ROTULO}>
            Até
          </label>
          <input id="hist-ate" type="date" name="ate" defaultValue={ate} className={CAMPO} />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="hist-decisao" className={ROTULO}>
            Decisão
          </label>
          <select id="hist-decisao" name="decisao" defaultValue={filtro.decisao ?? ''} className={CAMPO}>
            <option value="">Todas</option>
            <option value="BOM">Bom</option>
            <option value="PROBLEMA">Problema</option>
            <option value="MISTA">Mista</option>
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="hist-quem" className={ROTULO}>
            Quem decidiu
          </label>
          <select id="hist-quem" name="quem" defaultValue={filtro.decididoPor ?? ''} className={CAMPO}>
            <option value="">Todos</option>
            {pessoas.map((u) => (
              <option key={u.id} value={u.id}>
                {u.nome}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="hist-por-pagina" className={ROTULO}>
            Por página
          </label>
          <select id="hist-por-pagina" name="porPagina" defaultValue={String(porPagina)} className={CAMPO}>
            {POR_PAGINA.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className={`${BOTAO_SECUNDARIO} col-span-2 sm:col-span-1`}>
          Filtrar
        </button>
      </form>

      {aberta && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex flex-wrap items-center gap-2">
              <Link
                href={aberta.tipo === 'RETIRADA' ? `/fluxo/retiradas-full/${aberta.codigo}` : `/fluxo/devolucoes/${aberta.codigo}`}
                className="font-mono text-lg font-bold text-destaque"
              >
                {aberta.codigo}
              </Link>
              {aberta.tipo === 'RETIRADA' && <Selo texto={SELO_RETIRADA} tom="destaque" />}
            </span>
            <Link href={url({ pagina: String(filtro.pagina) })} className={LINK_VOLTAR}>
              Fechar a linha do tempo
            </Link>
          </div>
          {aberta.tipo === 'RETIRADA' ? (
            <SecaoLinhaDoTempoRetirada retiradaId={aberta.id} codigo={aberta.codigo} />
          ) : (
            <SecaoHistorico devolucaoId={aberta.id} codigo={aberta.codigo} />
          )}
        </div>
      )}

      <p className="text-sm text-texto-2" role="status">
        {total} {total === 1 ? 'registro' : 'registros'}
      </p>
      {linhas.length === 0 ? (
        <p className={VAZIO}>Nada finalizado com estes filtros.</p>
      ) : (
        <>
          <div className="hidden overflow-x-auto rounded-xl border border-borda bg-superficie md:block">
            <table className="w-full border-collapse text-[13px]">
              <thead>
                <tr className="text-left text-xs font-semibold text-texto-2">
                  {['Ref', 'Data da decisão', 'Decisão', 'Decidiu', 'Guardou', 'Tempo até decidir'].map((c) => (
                    <th key={c} scope="col" className="border-b border-borda px-3 py-2.5 whitespace-nowrap">
                      {c}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {linhas.map((l) => (
                  <tr key={`${l.tipo}-${l.id}`} className={aberta?.codigo === l.codigo ? 'bg-destaque-suave' : ''}>
                    <td className="border-b border-borda px-3 py-2">
                      <span className="flex flex-wrap items-center gap-2">
                        <Link href={destino(l)} className="inline-flex min-h-11 items-center font-mono font-bold text-destaque">
                          {l.codigo}
                        </Link>
                        <SeloRetirada l={l} />
                      </span>
                    </td>
                    <td className="border-b border-borda px-3 py-2 whitespace-nowrap">{l.decididaEm ? formatarDataHora(l.decididaEm) : '—'}</td>
                    <td className="border-b border-borda px-3 py-2">
                      <Decisao l={l} />
                    </td>
                    <td className="border-b border-borda px-3 py-2">{l.decidiuNome ?? '—'}</td>
                    <td className="border-b border-borda px-3 py-2">{l.guardouNome ?? '—'}</td>
                    <td className="border-b border-borda px-3 py-2 whitespace-nowrap">{textoDoTempo(l.tempoAteDecidirMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="flex flex-col gap-2 md:hidden">
            {linhas.map((l) => (
              <li key={`${l.tipo}-${l.id}`}>
                <Link href={destino(l)} className="flex min-h-11 flex-col gap-1 rounded-xl border border-borda bg-superficie p-3 hover:border-destaque">
                  <span className="flex items-center justify-between gap-2">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-bold">{l.codigo}</span>
                      <SeloRetirada l={l} />
                    </span>
                    <Decisao l={l} />
                  </span>
                  <span className="text-xs text-texto-2">
                    {l.decididaEm ? formatarDataHora(l.decididaEm) : '—'} · decidiu {l.decidiuNome ?? '—'} · guardou {l.guardouNome ?? '—'}
                  </span>
                  <span className="text-xs text-texto-2">Tempo até decidir: {textoDoTempo(l.tempoAteDecidirMs)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      <Paginacao pagina={filtro.pagina} total={total} porPagina={porPagina} hrefDaPagina={(n) => url({ pagina: String(n) })} />
    </div>
  );
}
