import type { Metadata } from 'next';
import Link from 'next/link';
import { BOTAO_PRIMARIO, BOTAO_SECUNDARIO, CAMPO, CARTAO, LINK_VOLTAR, ROTULO, VAZIO } from '@/components/estilos';
import { Paginacao } from '@/components/Paginacao';
import { Selo } from '@/components/Selo';
import { obterDb } from '@/db';
import { formatarDataHora } from '@/lib/formatar';
import { lerPagina, primeiroValor, type ParametrosBusca } from '@/lib/parametros';
import { exigirOuBancada } from '@/modules/auth/servidor';
import { obterEscopo } from '@/modules/empresas/escopo-servidor';
import { ROTULO_MOTIVO } from '@/modules/devolucoes/dominio';
import { listarProblemasDeRetiradas, POR_PAGINA_RETIRADAS } from '@/modules/retiradas/consultas';
import { MOTIVOS_PROBLEMA_RETIRADA, ROTULO_SITUACAO_RETIRADA } from '@/modules/retiradas/dominio';

export const metadata: Metadata = { title: 'Estoque Problema das retiradas · Gestão de Devoluções' };

/**
 * (extra, emenda E30) Os itens que o Operador mandou para o Estoque Problema nas retiradas do Full, para os gestores
 * decidirem depois. Só leitura (Fiscal e Gestor); a troca de destino fica no Corrigir da retirada.
 */
export default async function PaginaProblemaRetiradas({ searchParams }: { searchParams: Promise<ParametrosBusca> }) {
  const usuario = await exigirOuBancada('acompanhar');
  const parametros = await searchParams;
  // (extra, E34) Só a empresa ativa.
  const escopo = await obterEscopo(usuario, primeiroValor(parametros.empresa));
  const pagina = lerPagina(parametros);
  const motivoBruto = primeiroValor(parametros.motivo);
  const motivo = MOTIVOS_PROBLEMA_RETIRADA.find((m) => m === motivoBruto) ?? null;
  const codigo = primeiroValor(parametros.codigo).slice(0, 20);
  const { itens, total } = await listarProblemasDeRetiradas(obterDb(), escopo, { pagina, motivo, codigo });
  const filtros: Record<string, string> = {};
  if (motivo) filtros.motivo = motivo;
  if (codigo) filtros.codigo = codigo;
  const filtrado = Boolean(motivo || codigo);
  return (
    // (extra, 08/12) No computador (lg), mais larga: o filtro numa linha e a lista em duas colunas.
    <div className="mx-auto flex w-full max-w-md flex-col gap-3 lg:max-w-5xl">
      <Link href="/fluxo/retiradas-full" className={LINK_VOLTAR}>
        ← Retiradas do Full
      </Link>
      <div>
        <h1 className="text-xl font-bold">Estoque Problema das retiradas</h1>
        <p className="text-sm text-texto-2">
          Itens que foram para o Estoque Problema numa retirada do Full: os que o Operador mandou ao conferir e, no processo novo, os que o Gestor
          decidiu, depois de o Operador guardar. Ficam só marcados: não vão a lote nem a NF. (extra)
        </p>
      </div>
      {/* A chave refaz os campos quando o filtro muda (o "Limpar" é navegação do cliente: sem ela os campos guardariam o valor antigo). */}
      <form key={`${motivo}|${codigo}`} method="get" className={`${CARTAO} flex flex-col gap-3 lg:grid lg:grid-cols-[1fr_1fr_auto] lg:items-end`} aria-label="Filtrar">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="filtro-motivo" className={ROTULO}>
            Motivo
          </label>
          <select id="filtro-motivo" name="motivo" defaultValue={motivo ?? ''} className={CAMPO}>
            <option value="">Todos os motivos</option>
            {MOTIVOS_PROBLEMA_RETIRADA.map((m) => (
              <option key={m} value={m}>
                {ROTULO_MOTIVO[m]}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="filtro-codigo" className={ROTULO}>
            Código da retirada
          </label>
          <input id="filtro-codigo" name="codigo" defaultValue={codigo} placeholder="RF-000001" autoComplete="off" autoCapitalize="characters" className={CAMPO} />
        </div>
        <div className="flex gap-2">
          <button type="submit" className={`${BOTAO_PRIMARIO} flex-1`}>
            Filtrar
          </button>
          {filtrado && (
            <Link href="/fluxo/retiradas-full/problema" className={BOTAO_SECUNDARIO}>
              Limpar
            </Link>
          )}
        </div>
      </form>
      <p className="text-sm text-texto-2" role="status">
        {total} {total === 1 ? 'item' : 'itens'}
      </p>
      {itens.length === 0 ? (
        <p className={VAZIO}>{filtrado ? 'Nenhum item com esse filtro.' : 'Nenhum item no Estoque Problema das retiradas.'}</p>
      ) : (
        <ul className="flex flex-col gap-2 lg:grid lg:grid-cols-2">
          {itens.map((i) => (
            <li key={i.itemId}>
              <article aria-labelledby={`problema-${i.itemId}`} className={`${CARTAO} flex flex-col gap-1.5 p-3`}>
                <div className="flex items-start justify-between gap-2">
                  <h2 id={`problema-${i.itemId}`} className="min-w-0 break-words text-base font-bold">
                    {i.descricao}
                  </h2>
                  <span className="shrink-0">
                    <Selo texto={ROTULO_MOTIVO[i.motivo]} tom="erro" />
                  </span>
                </div>
                <p className="break-all font-mono text-[13px] text-texto-2">
                  {i.sku ? `${i.sku} · ` : ''}EAN {i.eanLido ?? '—'}
                </p>
                <p className="text-sm">
                  Quantidade: <strong>{i.quantidade}</strong>
                </p>
                {i.observacao && <p className="break-words text-sm text-texto-2">Observação: {i.observacao}</p>}
                <div className="flex flex-wrap items-center justify-between gap-x-3 text-xs text-texto-2">
                  <Link href={`/fluxo/retiradas-full/${i.retiradaCodigo}`} className="inline-flex min-h-11 items-center font-mono text-sm font-semibold text-destaque underline">
                    {i.retiradaCodigo}
                  </Link>
                  <span>
                    {ROTULO_SITUACAO_RETIRADA[i.retiradaSituacao]} · {formatarDataHora(i.recebidaEm)}
                  </span>
                </div>
              </article>
            </li>
          ))}
        </ul>
      )}
      <Paginacao
        pagina={pagina}
        total={total}
        porPagina={POR_PAGINA_RETIRADAS}
        hrefDaPagina={(p) => `/fluxo/retiradas-full/problema?${new URLSearchParams({ ...filtros, pagina: String(p) })}`}
      />
    </div>
  );
}
