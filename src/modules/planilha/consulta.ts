import { sql, type SQL } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { escaparLike } from '@/lib/texto';
import { eanLidoDeVerdadeSql } from '@/modules/catalogo/codigo-lido';
import { ETAPA_DO_STATUS, type Canal } from '@/modules/devolucoes/dominio';
import { devolucaoNoEscopo, retiradaNoEscopo } from '@/modules/empresas/escopo';
import type { Escopo } from '@/modules/empresas/tipos';
import { tituloDoAnuncioSql, titulosDosPedidosSql } from '@/modules/devolucoes/nome-produto';
import { condicaoAfetaReputacao, STATUS_EM_ANDAMENTO } from '@/modules/devolucoes/reputacao';
import { GRUPOS, POR_PAGINA_PADRAO, situacoesDoGrupo, type Grupo, type SituacaoPlanilha, type TipoPlanilha } from './dominio';
import type { ParametrosPlanilha } from './parametros';

/**
 * (extra, E33) A consulta única da Planilha do Gestor: devoluções e Retiradas do Full numa lista só (UNION ALL), com busca,
 * período, filtros, ordenação e paginação no servidor. Todo valor vindo da URL entra como parâmetro ($n) do postgres.js;
 * o único texto escrito à mão vem de constantes do código (status e etapas).
 *
 * Decisões:
 * - Data = quando entrou no sistema: `criada_em` da devolução, `recebida_em` da retirada;
 * - Canal da retirada = Mercado Livre (o Full é o armazém do ML);
 * - Etapa (1 a 5 do quadro): a do status da devolução; a 5 é a Concluída com alguma unidade em lote de remessa; a retirada
 *   não tem etapa (null) e some quando o filtro de etapa está ligado;
 * - (E34) só a empresa do escopo (no balde, também as ainda sem empresa);
 * - a "Busca" olha o código (ref), a NF, os SKUs, o EAN, a descrição (nome do cadastro e título do anúncio do ML), o pedido, o rastreio e a reclamação. O banco não
 *   guarda o nome do cliente, então não há busca por ele;
 * - as apagadas (E29) ficam de fora.
 */

export type LinhaPlanilha = {
  tipo: TipoPlanilha;
  /** DEV-000123 ou RF-000123 (a "Ref"). */
  codigo: string;
  /** Quando entrou no sistema (ISO UTC). */
  data: string;
  canal: Canal | null;
  nf: string | null;
  /** SKUs distintos, na ordem das unidades. A tabela mostra o primeiro e "+N". */
  skus: string[];
  /** (extra) Nome do produto de cada SKU de `skus`, na mesma ordem: o do cadastro; sem ele, o título do anúncio; sem nenhum, null. */
  nomes: (string | null)[];
  quantidade: number;
  etapa: number | null;
  situacao: SituacaoPlanilha;
  troca: boolean;
  /** Endereço do detalhe. */
  href: string;
};

export type ContagemGrupos = Record<Grupo, number> & { total: number };

export type ResultadoPlanilha = {
  linhas: LinhaPlanilha[];
  /** Registros que passam por todos os filtros (inclusive o cartão ativo). */
  total: number;
  /** Os cartões: contam com busca, período e filtros, mas SEM o filtro do próprio cartão. */
  contagem: ContagemGrupos;
  pagina: number;
  porPagina: number;
  totalPaginas: number;
};

function listaSql(valores: readonly (string | number)[]): SQL {
  return sql.join(
    valores.map((v) => sql`${v}`),
    sql`, `,
  );
}

const ETAPA_POR_STATUS = sql.join(
  Object.entries(ETAPA_DO_STATUS).map(([status, etapa]) => sql`when ${sql.raw(`'${status}'`)} then ${sql.raw(String(Number(etapa)))}`),
  sql` `,
);

/** Os SKUs distintos de uma devolução (na ordem das unidades) com o nome do cadastro: o produto esperado do item ou, sem ele, o do SKU. */
const SKUS_DA_DEVOLUCAO = sql`(
      select "it"."sku", min("it"."unidade") as primeira, coalesce(max("pe"."descricao"), max("pk"."descricao")) as cadastro
      from "itens_devolucao" "it"
      left join "produtos" "pe" on "pe"."id" = "it"."produto_esperado_id"
      left join "produtos" "pk" on "pk"."sku" = upper(btrim("it"."sku"))
      where "it"."devolucao_id" = "devolucoes"."id"
      group by "it"."sku"
    )`;

/**
 * As duas fontes com as mesmas colunas, filtradas pelo escopo (E34: a empresa e as não apagadas). Tabelas sem apelido: os
 * filtros de `empresas/escopo.ts` e de `reputacao.ts` as qualificam.
 */
function uniao(escopo: Escopo): SQL {
  return sql`
  select
    "devolucoes"."id"::text as id,
    'DEVOLUCAO'::text as tipo,
    "devolucoes"."codigo" as codigo,
    "devolucoes"."numero" as numero,
    "devolucoes"."criada_em" as data,
    "devolucoes"."canal"::text as canal,
    "devolucoes"."status"::text as situacao,
    ("devolucoes"."tipo" = 'TROCA') as troca,
    case "devolucoes"."status"::text ${ETAPA_POR_STATUS}
      when 'CONCLUIDA' then (case when exists (select 1 from "itens_devolucao" "i5" where "i5"."devolucao_id" = "devolucoes"."id" and "i5"."lote_id" is not null) then 5 end)
    end as etapa,
    (select "notas_fiscais"."numero" from "notas_fiscais" where "notas_fiscais"."devolucao_id" = "devolucoes"."id" and "notas_fiscais"."situacao" <> 'CANCELADA' limit 1) as nf,
    coalesce((
      select array_agg("s"."sku" order by "s"."primeira", "s"."sku")
      from ${SKUS_DA_DEVOLUCAO} "s"
    ), '{}'::text[]) as skus,
    coalesce((
      select array_agg(coalesce("s"."cadastro", ${tituloDoAnuncioSql(sql`"s"."sku"`, sql`"devolucoes"."pedidos_externos"`)}, '') order by "s"."primeira", "s"."sku")
      from ${SKUS_DA_DEVOLUCAO} "s"
    ), '{}'::text[]) as nomes,
    (select count(*) from "itens_devolucao" "iq" where "iq"."devolucao_id" = "devolucoes"."id")::int as quantidade,
    concat_ws(' ',
      "devolucoes"."rastreio",
      array_to_string("devolucoes"."pedidos_externos", ' '),
      "devolucoes"."reclamacao_id",
      (select string_agg(concat_ws(' ', ${eanLidoDeVerdadeSql(sql`"ib"."ean_lido"`, sql`"ib"."codigo_lido_tipo"`)}, "pb"."ean", "pb"."descricao"), ' ')
         from "itens_devolucao" "ib" left join "produtos" "pb" on "pb"."id" = "ib"."produto_esperado_id"
         where "ib"."devolucao_id" = "devolucoes"."id"),
      ${titulosDosPedidosSql(sql`"devolucoes"."pedidos_externos"`)}
    ) as busca,
    coalesce((${condicaoAfetaReputacao(true)}), false) as afeta_reputacao
  from "devolucoes"
  where ${devolucaoNoEscopo(escopo)}
  union all
  select
    "retiradas_full"."id"::text,
    'RETIRADA_FULL'::text,
    "retiradas_full"."codigo",
    "retiradas_full"."numero",
    "retiradas_full"."recebida_em",
    'MERCADO_LIVRE'::text,
    ('RF_' || "retiradas_full"."situacao"::text),
    false,
    null::int,
    null::text,
    coalesce((
      select array_agg("s"."chave" order by "s"."primeira", "s"."chave")
      from (
        select coalesce("pr"."sku", "ir"."ean_lido", "ir"."descricao", '?') as chave, min("ir"."criado_em") as primeira
        from "itens_retirada_full" "ir" left join "produtos" "pr" on "pr"."id" = "ir"."produto_id"
        where "ir"."retirada_id" = "retiradas_full"."id"
        group by 1
      ) "s"
    ), '{}'::text[]),
    coalesce((
      select array_agg("s"."nome" order by "s"."primeira", "s"."chave")
      from (
        select coalesce("pr"."sku", "ir"."ean_lido", "ir"."descricao", '?') as chave, min("ir"."criado_em") as primeira,
          coalesce(max("pr"."descricao"), max(nullif(btrim("ir"."descricao"), '')), '') as nome
        from "itens_retirada_full" "ir" left join "produtos" "pr" on "pr"."id" = "ir"."produto_id"
        where "ir"."retirada_id" = "retiradas_full"."id"
        group by 1
      ) "s"
    ), '{}'::text[]),
    (select coalesce(sum("iq"."quantidade"), 0) from "itens_retirada_full" "iq" where "iq"."retirada_id" = "retiradas_full"."id")::int,
    concat_ws(' ',
      "retiradas_full"."codigo_etiqueta",
      (select string_agg(concat_ws(' ', "ib"."ean_lido", "pb"."ean", "ib"."descricao", "pb"."descricao"), ' ')
         from "itens_retirada_full" "ib" left join "produtos" "pb" on "pb"."id" = "ib"."produto_id"
         where "ib"."retirada_id" = "retiradas_full"."id")
    ),
    false
  from "retiradas_full"
  where ${retiradaNoEscopo(escopo)}
`;
}

/** O WHERE da lista, sem o do cartão quando `semGrupo` (para contar os cartões). */
function condicoes(p: ParametrosPlanilha, semGrupo: boolean): SQL {
  const lista: SQL[] = [];
  if (!semGrupo && p.grupo) lista.push(sql`u.situacao in (${listaSql(situacoesDoGrupo(p.grupo))})`);
  if (p.q) {
    const padrao = `%${escaparLike(p.q)}%`;
    lista.push(
      sql`(u.codigo ilike ${padrao} or coalesce(u.nf, '') ilike ${padrao} or array_to_string(u.skus, ' ') ilike ${padrao} or u.busca ilike ${padrao})`,
    );
  }
  if (p.tipo) lista.push(sql`u.tipo = ${p.tipo}`);
  if (p.canal) lista.push(sql`u.canal = ${p.canal}`);
  if (p.etapa) lista.push(sql`u.etapa = ${p.etapa}`);
  if (p.status) lista.push(sql`u.situacao = ${p.status}`);
  if (p.reputacao) {
    // Mesma regra do filtro da Busca: sem status escolhido, só as em andamento; só devolução tem reclamação do ML.
    lista.push(
      p.status
        ? sql`(u.tipo = 'DEVOLUCAO' and u.afeta_reputacao)`
        : sql`(u.tipo = 'DEVOLUCAO' and u.afeta_reputacao and u.situacao in (${listaSql(STATUS_EM_ANDAMENTO)}))`,
    );
  }
  if (p.de) lista.push(sql`u.data >= (${p.de}::date::timestamp at time zone 'America/Sao_Paulo')`);
  if (p.ate) lista.push(sql`u.data < ((${p.ate}::date + 1)::timestamp at time zone 'America/Sao_Paulo')`);
  return lista.length > 0 ? sql`where ${sql.join(lista, sql` and `)}` : sql``;
}

type LinhaBruta = {
  tipo: TipoPlanilha;
  codigo: string;
  data_iso: string;
  canal: Canal | null;
  nf: string | null;
  skus: string[];
  nomes: (string | null)[];
  quantidade: number;
  etapa: number | null;
  situacao: SituacaoPlanilha;
  troca: boolean;
};

export function hrefDaLinha(tipo: TipoPlanilha, codigo: string): string {
  return tipo === 'DEVOLUCAO' ? `/fluxo/devolucoes/${encodeURIComponent(codigo)}` : `/fluxo/retiradas-full/${encodeURIComponent(codigo)}`;
}

export async function contarGrupos(db: DbOuTx, escopo: Escopo, p: ParametrosPlanilha): Promise<ContagemGrupos> {
  const filtros = GRUPOS.map(
    (g) => sql`(count(*) filter (where u.situacao in (${listaSql(situacoesDoGrupo(g))})))::int as ${sql.raw(`"${g}"`)}`,
  );
  const linhas = await db.execute<Record<Grupo, number> & { total: number }>(
    sql`select ${sql.join(filtros, sql`, `)}, count(*)::int as total from (${uniao(escopo)}) u ${condicoes(p, true)}`,
  );
  const l = linhas[0];
  return {
    PENDENTES: l?.PENDENTES ?? 0,
    EM_ANDAMENTO: l?.EM_ANDAMENTO ?? 0,
    CONCLUIDAS: l?.CONCLUIDAS ?? 0,
    CANCELADAS: l?.CANCELADAS ?? 0,
    total: l?.total ?? 0,
  };
}

export async function consultarPlanilha(db: DbOuTx, escopo: Escopo, p: ParametrosPlanilha): Promise<ResultadoPlanilha> {
  const contagem = await contarGrupos(db, escopo, p);
  const total = p.grupo ? contagem[p.grupo] : contagem.total;
  const porPagina = p.porPagina || POR_PAGINA_PADRAO;
  const totalPaginas = Math.max(1, Math.ceil(total / porPagina));
  const pagina = Math.min(Math.max(1, p.pagina), totalPaginas);
  const sentido = p.ordem === 'data_asc' ? sql`asc` : sql`desc`;
  const linhas = await db.execute<LinhaBruta>(sql`
    select u.tipo, u.codigo, u.canal, u.nf, u.skus, u.nomes, u.quantidade, u.etapa, u.situacao, u.troca,
      to_char(u.data at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as data_iso
    from (${uniao(escopo)}) u ${condicoes(p, false)}
    order by u.data ${sentido}, u.numero ${sentido}, u.tipo
    limit ${porPagina} offset ${(pagina - 1) * porPagina}
  `);
  return {
    linhas: [...linhas].map((l) => ({
      tipo: l.tipo,
      codigo: l.codigo,
      data: l.data_iso,
      canal: l.canal,
      nf: l.nf,
      skus: l.skus,
      nomes: l.nomes.map((n) => (n && n.trim() ? n.trim() : null)),
      quantidade: l.quantidade,
      etapa: l.etapa,
      situacao: l.situacao,
      troca: l.troca,
      href: hrefDaLinha(l.tipo, l.codigo),
    })),
    total,
    contagem,
    pagina,
    porPagina,
    totalPaginas,
  };
}

/** (E34) Ids das devoluções que a Planilha enxerga no escopo, sem filtros (base do teste de vazamento do manifesto). */
export async function idsDaPlanilha(db: DbOuTx, escopo: Escopo): Promise<string[]> {
  const linhas = await db.execute<{ id: string }>(sql`select u.id from (${uniao(escopo)}) u where u.tipo = 'DEVOLUCAO'`);
  return [...linhas].map((l) => l.id);
}
