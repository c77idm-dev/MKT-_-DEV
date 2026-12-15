import type { Metadata } from 'next';
import Link from 'next/link';
import { FilaAnalise } from '@/components/analise/FilaAnalise';
import { LINK_VOLTAR } from '@/components/estilos';
import { obterDb } from '@/db';
import { primeiroValor, type ParametrosBusca } from '@/lib/parametros';
import { contagemParaDecidir, filaDeAnalise } from '@/modules/analise/consultas';
import { filaDeAnaliseRetiradas, retiradaPorCodigoComAcesso } from '@/modules/analise/consultas-retiradas';
import { juntarFilasDeAnalise } from '@/modules/analise/juntar-filas';
import { exigirOuBancada } from '@/modules/auth/servidor';
import { exigirAcessoDevolucaoPorCodigo } from '@/modules/empresas/acesso';
import { escopoDe } from '@/modules/empresas/escopo';
import { empresasEAtiva, obterEscopo } from '@/modules/empresas/escopo-servidor';
import { ErroEmpresa } from '@/modules/empresas/tipos';
import { SecaoAnalise } from '../devolucoes/[codigo]/secoes/SecaoAnalise';
import { SecaoHistorico } from '../devolucoes/[codigo]/secoes/SecaoHistorico';
import { SecaoAnaliseRetirada } from '../retiradas-full/[codigo]/secoes/SecaoAnaliseRetirada';
import { SecaoLinhaDoTempoRetirada } from '../retiradas-full/[codigo]/secoes/SecaoLinhaDoTempoRetirada';

export const metadata: Metadata = { title: 'Análise · Gestão de Devoluções' };

const CODIGO = /^DEV-\d{6,12}$/;
/** (extra, E35) A Retirada do Full do fluxo 2 entra na mesma fila. */
const CODIGO_RETIRADA = /^RF-\d{6,12}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * (extra, E34) Análise do Gestor: a fila "Para decidir", "Revisar" e "Aguardando guardar" da empresa ativa (abas por empresa
 * com a contagem) e, ao lado (embaixo, no celular), o painel de decisão da devolução escolhida. O Fiscal vê, não decide.
 * (extra, E35) As retiradas do Full do fluxo 2 entram nas mesmas listas (selo "Retirada do Full"); `?codigo=RF-…` abre o
 * painel da retirada (etiqueta, 12 fotos por item, decisão por item).
 */
export default async function PaginaAnalise({ searchParams }: { searchParams: Promise<ParametrosBusca> }) {
  const usuario = await exigirOuBancada('acompanhar');
  const parametros = await searchParams;
  const pedida = primeiroValor(parametros.empresa);
  const empresa = UUID.test(pedida) ? pedida : null;
  const db = obterDb();
  const escopo = await obterEscopo(usuario, empresa);
  const { permitidas } = await empresasEAtiva(usuario, empresa);
  const abas = permitidas.length > 1 ? await Promise.all(permitidas.map(async (e) => ({ e, n: await contagemParaDecidir(db, escopoDe(e, usuario)) }))) : [];
  const [devolucoes, retiradas] = await Promise.all([filaDeAnalise(db, escopo), filaDeAnaliseRetiradas(db, escopo)]);
  const fila = juntarFilasDeAnalise(devolucoes, retiradas);

  const codigo = primeiroValor(parametros.codigo).trim().toUpperCase();
  let selecionada: { tipo: 'DEVOLUCAO' | 'RETIRADA'; id: string; codigo: string } | null = null;
  try {
    if (CODIGO.test(codigo)) selecionada = { tipo: 'DEVOLUCAO', id: (await exigirAcessoDevolucaoPorCodigo(db, usuario, codigo)).devolucaoId, codigo };
    else if (CODIGO_RETIRADA.test(codigo)) selecionada = { tipo: 'RETIRADA', id: (await retiradaPorCodigoComAcesso(db, usuario, codigo)).retiradaId, codigo };
  } catch (erro) {
    if (!(erro instanceof ErroEmpresa)) throw erro;
  }
  const comEmpresa = (extra: Record<string, string>) => {
    const p = new URLSearchParams({ ...(empresa ? { empresa } : {}), ...extra });
    const texto = p.toString();
    return `/fluxo/analise${texto ? `?${texto}` : ''}`;
  };
  const href = (c: string) => comEmpresa({ codigo: c });

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col">
          <Link href="/fluxo" className={LINK_VOLTAR}>
            ← Fluxo
          </Link>
          <h1 className="text-2xl font-bold">Análise: Estoque Bom ou Estoque Problema (extra)</h1>
        </div>
        <Link href={empresa ? `/fluxo/historico?empresa=${empresa}` : '/fluxo/historico'} className="inline-flex min-h-11 items-center text-sm font-semibold text-destaque">
          Histórico de decisões
        </Link>
      </div>

      {abas.length > 0 && (
        <nav aria-label="Empresa" className="flex flex-wrap gap-1.5 self-start rounded-xl border border-borda bg-superficie p-1">
          {abas.map(({ e, n }) => {
            const ativa = e.id === escopo.empresaId;
            return (
              <Link
                key={e.id}
                href={`/fluxo/analise?empresa=${e.id}`}
                aria-current={ativa ? 'page' : undefined}
                className={`inline-flex min-h-11 items-center rounded-lg px-4 text-sm font-semibold ${ativa ? 'bg-acao text-sobre-acao' : 'text-texto-2 hover:bg-fundo'}`}
              >
                {e.nome} · {n} para decidir
              </Link>
            );
          })}
        </nav>
      )}

      <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,460px)] lg:items-start">
        <div className={`flex min-w-0 flex-col gap-4 ${selecionada ? 'order-2 lg:order-none' : ''}`}>
          <FilaAnalise
            titulo="Para decidir"
            id="titulo-para-decidir"
            cartoes={fila.paraDecidir}
            selecionado={selecionada?.codigo ?? null}
            href={href}
            vazio="Nada para decidir nesta empresa."
          />
          <FilaAnalise titulo="Revisar: o Operador editou depois da decisão" id="titulo-revisar" cartoes={fila.revisar} selecionado={selecionada?.codigo ?? null} href={href} />
          <FilaAnalise
            titulo="Decididas, aguardando o Operador guardar"
            id="titulo-aguardando-guardar"
            cartoes={fila.aguardandoGuardar}
            selecionado={selecionada?.codigo ?? null}
            href={href}
          />
        </div>
        {selecionada ? (
          <aside aria-label={`Decisão da ${selecionada.codigo}`} className="order-1 flex min-w-0 flex-col gap-3 lg:order-none">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Link
                href={selecionada.tipo === 'RETIRADA' ? `/fluxo/retiradas-full/${selecionada.codigo}` : `/fluxo/devolucoes/${selecionada.codigo}`}
                className="font-mono text-lg font-bold text-destaque"
              >
                {selecionada.codigo}
              </Link>
              <Link href={comEmpresa({})} className={`${LINK_VOLTAR} lg:hidden`}>
                ← Voltar à fila
              </Link>
            </div>
            {selecionada.tipo === 'RETIRADA' ? (
              <>
                <SecaoAnaliseRetirada retiradaId={selecionada.id} codigo={selecionada.codigo} />
                <SecaoLinhaDoTempoRetirada retiradaId={selecionada.id} codigo={selecionada.codigo} />
              </>
            ) : (
              <>
                <SecaoAnalise devolucaoId={selecionada.id} codigo={selecionada.codigo} comDossie />
                <SecaoHistorico devolucaoId={selecionada.id} codigo={selecionada.codigo} />
              </>
            )}
          </aside>
        ) : (
          <p className="hidden rounded-xl border border-dashed border-borda-forte p-6 text-center text-sm text-texto-2 lg:block">
            Escolha uma devolução ou retirada na fila para ver as fotos e decidir.
          </p>
        )}
      </div>
    </div>
  );
}
