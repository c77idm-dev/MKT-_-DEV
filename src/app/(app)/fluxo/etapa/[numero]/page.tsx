import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { ListaDevolucoes } from '@/components/ListaDevolucoes';
import { BOTAO_PRIMARIO, BOTAO_SECUNDARIO, LINK_VOLTAR, VAZIO } from '@/components/estilos';
import { obterDb } from '@/db';
import { lerPagina, primeiroValor, type ParametrosBusca } from '@/lib/parametros';
import { obterEscopo } from '@/modules/empresas/escopo-servidor';
import type { Perfil } from '@/modules/auth/perfis';
import { pode } from '@/modules/auth/permissoes';
import { exigirOuBancada } from '@/modules/auth/servidor';
import { buscarDevolucoes } from '@/modules/devolucoes/busca';
import { statusDaEtapa } from '@/modules/devolucoes/dominio';
import { ETAPAS } from '@/modules/devolucoes/etapas';
import { lerFiltros } from '@/modules/devolucoes/filtros';
import { NOTA_ETAPA_LOTES, ordemDaEtapa } from '@/modules/devolucoes/quadro';

type Props = { params: Promise<{ numero: string }>; searchParams: Promise<ParametrosBusca> };

export async function generateMetadata({ params }: Pick<Props, 'params'>): Promise<Metadata> {
  const { numero } = await params;
  const etapa = ETAPAS.find((e) => String(e.numero) === numero);
  return { title: `${etapa?.titulo ?? 'Etapa'} · Gestão de Devoluções` };
}

/**
 * Botões do topo de cada etapa (só para quem opera devoluções). (E29) Criar e importar exigem `cadastrar_devolucoes`, e o
 * "Recebimento" abre a Bancada.
 */
function acoesDaEtapa(numero: number, perfil: Perfil): ReactNode {
  if (numero === 1) {
    if (!pode(perfil, 'cadastrar_devolucoes')) return null;
    return (
      <>
        <Link href="/fluxo/devolucoes/nova" className={BOTAO_PRIMARIO}>
          Nova devolução
        </Link>
        <Link href="/importacoes/devolucoes" className={BOTAO_SECUNDARIO}>
          Importar planilha
        </Link>
      </>
    );
  }
  if (!pode(perfil, 'operar_devolucoes')) return null;
  if (numero === 2) {
    return (
      <>
        <Link href="/bancada" className={BOTAO_PRIMARIO}>
          Recebimento
        </Link>
        <Link href="/fluxo/conferencia" className={BOTAO_SECUNDARIO}>
          Conferir pacote
        </Link>
      </>
    );
  }
  if (numero === 3) {
    return (
      <Link href="/fluxo/conferencia" className={BOTAO_PRIMARIO}>
        Conferir pacote
      </Link>
    );
  }
  return null;
}

export default async function PaginaEtapa({ params, searchParams }: Props) {
  const usuario = await exigirOuBancada('acompanhar'); // (E29) o Operador vai para a Bancada
  const { numero } = await params;
  const etapa = ETAPAS.find((e) => String(e.numero) === numero);
  if (!etapa) notFound();
  // Etapa 5: os lotes por fornecedor (remessas) chegam numa fase posterior; até lá não há lista de devoluções aqui.
  if (etapa.numero === 5) {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
        <Link href="/fluxo" className={`${LINK_VOLTAR} -mb-2 self-start`}>
          ← Fluxo
        </Link>
        <h1 className="text-xl font-bold">{etapa.titulo}</h1>
        <p className={VAZIO}>{NOTA_ETAPA_LOTES}</p>
      </div>
    );
  }
  const parametros = await searchParams;
  // (extra, E34) Só a empresa ativa.
  const escopo = await obterEscopo(usuario, primeiroValor(parametros.empresa));
  const filtros = lerFiltros(parametros);
  const pagina = lerPagina(parametros);
  const { devolucoes, total } = await buscarDevolucoes(obterDb(), escopo, filtros, {
    status: statusDaEtapa(etapa.numero),
    ...ordemDaEtapa(etapa.numero),
    pagina,
  });
  return (
    <ListaDevolucoes
      titulo={etapa.titulo}
      acaoBusca={`/fluxo/etapa/${etapa.numero}`}
      filtros={filtros}
      devolucoes={devolucoes}
      total={total}
      pagina={pagina}
      nota={etapa.numero === 2 || etapa.numero === 3 ? 'Urgentes do ML primeiro (extra).' : undefined}
      acoes={acoesDaEtapa(etapa.numero, usuario.perfil)}
    />
  );
}
