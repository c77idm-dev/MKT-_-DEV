import type { Metadata } from 'next';
import { ListaDevolucoes } from '@/components/ListaDevolucoes';
import { obterDb } from '@/db';
import { lerPagina, primeiroValor, type ParametrosBusca } from '@/lib/parametros';
import { exigirOuBancada } from '@/modules/auth/servidor';
import { buscarDevolucoes } from '@/modules/devolucoes/busca';
import { lerFiltros } from '@/modules/devolucoes/filtros';
import { obterEscopo } from '@/modules/empresas/escopo-servidor';

export const metadata: Metadata = { title: 'Busca Avançada · Gestão de Devoluções' };

/** Resultado da Busca Avançada feita no quadro: todas as etapas e status. (extra, E34) Só a empresa ativa. */
export default async function PaginaBusca({ searchParams }: { searchParams: Promise<ParametrosBusca> }) {
  const usuario = await exigirOuBancada('acompanhar'); // (E29) o Operador vai para a Bancada
  const parametros = await searchParams;
  const escopo = await obterEscopo(usuario, primeiroValor(parametros.empresa));
  const filtros = lerFiltros(parametros);
  const pagina = lerPagina(parametros);
  const { devolucoes, total } = await buscarDevolucoes(obterDb(), escopo, filtros, { pagina });
  return (
    <ListaDevolucoes titulo="Busca Avançada" acaoBusca="/fluxo/busca" filtros={filtros} devolucoes={devolucoes} total={total} pagina={pagina} />
  );
}
