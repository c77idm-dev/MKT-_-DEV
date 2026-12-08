import type { Metadata } from 'next';
import Link from 'next/link';
import { BOTAO_SECUNDARIO, CAMPO, CARTAO, LINK_VOLTAR, ROTULO, VAZIO } from '@/components/estilos';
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
import { ehCodigoRetirada, ROTULO_SITUACAO_RETIRADA, SITUACOES_RETIRADA, type SituacaoRetirada } from '@/modules/retiradas/dominio';

export const metadata: Metadata = { title: 'Retiradas do Full · Gestão de Devoluções' };

function lerSituacao(valor: string): SituacaoRetirada | null {
  return (SITUACOES_RETIRADA as readonly string[]).includes(valor) ? (valor as SituacaoRetirada) : null;
}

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
  // (extra, E35) Filtro de situação (inclusive Aguardando análise do Gestor e Aguardando guardar); a paginação o mantém.
  const situacao = lerSituacao(primeiroValor(parametros.situacao));
  const { retiradas, total } = await listarRetiradas(obterDb(), escopo, { pagina, situacao });
  const empresa = primeiroValor(parametros.empresa);
  const hrefDaPagina = (p: number) =>
    `/fluxo/retiradas-full?${new URLSearchParams({ ...(empresa ? { empresa } : {}), ...(situacao ? { situacao } : {}), pagina: String(p) }).toString()}`;
  // (E36, decisão do usuário 03/12) Abrir uma retirada é do Operador: o Gestor vê a lista sem o botão (só gestão).
  const mostraOperar = mostraOperacao(usuario.perfil);
  return (
    // (extra, 08/12) No computador (lg), mais larga e a lista em duas colunas.
    <div className="mx-auto flex w-full max-w-md flex-col gap-3 lg:max-w-5xl">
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
        <Link href="/fluxo/retiradas-full/nova" className={`${BOTAO_SECUNDARIO} min-h-14 w-full lg:w-auto lg:self-start`}>
          Retirada do Full
        </Link>
      )}
      {pode(usuario.perfil, 'acompanhar') && (
        <Link href="/fluxo/retiradas-full/problema" className={`${BOTAO_SECUNDARIO} w-full lg:w-auto lg:self-start`}>
          Estoque Problema das retiradas
        </Link>
      )}
      <form key={situacao ?? ''} method="get" action="/fluxo/retiradas-full" className={`${CARTAO} flex flex-col gap-2 lg:max-w-xl`} aria-label="Filtrar por situação">
        {empresa && <input type="hidden" name="empresa" value={empresa} />}
        <label htmlFor="filtro-situacao" className={ROTULO}>
          Situação (extra)
        </label>
        <div className="flex gap-2">
          <select id="filtro-situacao" name="situacao" defaultValue={situacao ?? ''} className={`${CAMPO} min-w-0 flex-1`}>
            <option value="">Todas</option>
            {SITUACOES_RETIRADA.map((s) => (
              <option key={s} value={s}>
                {ROTULO_SITUACAO_RETIRADA[s]}
              </option>
            ))}
          </select>
          <button type="submit" className={BOTAO_SECUNDARIO}>
            Filtrar
          </button>
        </div>
      </form>
      {retiradas.length === 0 ? (
        <p className={VAZIO}>{situacao ? `Nenhuma retirada em "${ROTULO_SITUACAO_RETIRADA[situacao]}".` : 'Nenhuma retirada do Full registrada.'}</p>
      ) : (
        <ul className="flex flex-col gap-2 lg:grid lg:grid-cols-2">
          {retiradas.map((r) => (
            <li key={r.id}>
              <CartaoRetirada retirada={r} />
            </li>
          ))}
        </ul>
      )}
      <Paginacao pagina={pagina} total={total} porPagina={POR_PAGINA_RETIRADAS} hrefDaPagina={hrefDaPagina} />
    </div>
  );
}
