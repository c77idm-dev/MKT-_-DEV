import type { Metadata } from 'next';
import Link from 'next/link';
import { BOTAO_SECUNDARIO, LINK_VOLTAR, VAZIO } from '@/components/estilos';
import { MensagemSucesso } from '@/components/MensagemSucesso';
import { Paginacao } from '@/components/Paginacao';
import { CartaoRetirada } from '@/components/retiradas/CartaoRetirada';
import { obterDb } from '@/db';
import { lerPagina, primeiroValor, type ParametrosBusca } from '@/lib/parametros';
import { mensagemApagada } from '@/modules/apagadas/dominio';
import { mostraOperacao, pode } from '@/modules/auth/permissoes';
import { exigirPermissao } from '@/modules/auth/servidor';
import { obterEscopo } from '@/modules/empresas/escopo-servidor';
import { listarRetiradas, POR_PAGINA_RETIRADAS } from '@/modules/retiradas/consultas';
import { ehCodigoRetirada } from '@/modules/retiradas/dominio';

export const metadata: Metadata = { title: 'Retiradas do Full · Gestão de Devoluções' };

/** Lista "Retiradas do Full" (melhoria 3). Todos veem (ver_listas); (E36) só o Operador vê o botão de abrir uma nova. */
export default async function PaginaRetiradas({ searchParams }: { searchParams: Promise<ParametrosBusca> }) {
  const usuario = await exigirPermissao('ver_listas');
  const parametros = await searchParams;
  const pagina = lerPagina(parametros);
  // (extra, E29) Depois de apagar uma retirada, ela some: a confirmação aparece aqui. Só o código vem da URL.
  const apagada = primeiroValor(parametros.apagada).toUpperCase();
  const confirmacao = ehCodigoRetirada(apagada) ? mensagemApagada(apagada) : null;
  // (extra, E34) Só a empresa ativa.
  const escopo = await obterEscopo(usuario, primeiroValor(parametros.empresa));
  const { retiradas, total } = await listarRetiradas(obterDb(), escopo, { pagina });
  // (E36, decisão do usuário 03/12) Abrir uma retirada é do Operador: o Gestor vê a lista sem o botão (só gestão).
  const mostraOperar = mostraOperacao(usuario.perfil);
  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-3">
      {/* (E29) Quem recebe pacotes volta para a Bancada. */}
      <Link href={mostraOperar ? '/bancada' : '/fluxo'} className={LINK_VOLTAR}>
        ← {mostraOperar ? 'Bancada' : 'Fluxo'}
      </Link>
      <div>
        <h1 className="text-xl font-bold">Retiradas do Full</h1>
        <p className="text-sm text-texto-2">Mercadoria da empresa voltando do armazém do Mercado Livre. Não são devoluções.</p>
      </div>
      {confirmacao && <MensagemSucesso texto={confirmacao} />}
      {mostraOperar && (
        <Link href="/fluxo/retiradas-full/nova" className={`${BOTAO_SECUNDARIO} min-h-14 w-full`}>
          Retirada do Full
        </Link>
      )}
      {pode(usuario.perfil, 'acompanhar') && (
        <Link href="/fluxo/retiradas-full/problema" className={`${BOTAO_SECUNDARIO} w-full`}>
          Estoque Problema das retiradas
        </Link>
      )}
      {retiradas.length === 0 ? (
        <p className={VAZIO}>Nenhuma retirada do Full registrada.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {retiradas.map((r) => (
            <li key={r.id}>
              <CartaoRetirada retirada={r} />
            </li>
          ))}
        </ul>
      )}
      <Paginacao pagina={pagina} total={total} porPagina={POR_PAGINA_RETIRADAS} hrefDaPagina={(p) => `/fluxo/retiradas-full?pagina=${p}`} />
    </div>
  );
}
