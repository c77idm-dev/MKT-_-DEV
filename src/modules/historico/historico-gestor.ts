import { sql, type SQL } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import type { ResumoDecisao } from '@/modules/analise/dominio';
import { devolucaoNoEscopo, retiradaNoEscopo } from '@/modules/empresas/escopo';
import type { Escopo } from '@/modules/empresas/tipos';

/**
 * (extra, E34) Página Histórico do Gestor (contrato §7.2): o que foi FINALIZADO na empresa do escopo. Devoluções decididas
 * pelo Gestor (ou já em Aguardando NF, Concluída, Cancelada, Extraviada: as do fluxo antigo entram pela conferência) e
 * Retiradas do Full: as do fluxo antigo conferidas (o Operador decide nelas) e, (extra, E35) as do fluxo 2 decididas pelo
 * Gestor, em qualquer situação. SQL parametrizado e escopado (devolucaoNoEscopo/retiradaNoEscopo).
 */
export type LinhaHistorico = {
  tipo: 'DEVOLUCAO' | 'RETIRADA';
  id: string;
  codigo: string;
  status: string;
  /** Data da decisão: a do Gestor; sem ela, a da conferência; na retirada do fluxo antigo, a da conclusão. */
  decididaEm: Date | null;
  decisao: ResumoDecisao | null;
  decidiuNome: string | null;
  guardouNome: string | null;
  /** Do envio para análise (ou da chegada, no fluxo antigo e na retirada) até a decisão. */
  tempoAteDecidirMs: number | null;
};

export type FiltroHistorico = {
  de?: Date;
  ate?: Date;
  decisao?: ResumoDecisao;
  /** Id do usuário que decidiu (o Gestor; na retirada do fluxo antigo, quem recebeu e conferiu). */
  decididoPor?: string;
  pagina: number;
  porPagina: 15 | 30 | 50;
};

const FINALIZADAS = sql`('AGUARDANDO_NF', 'CONCLUIDA', 'CANCELADA', 'EXTRAVIADA')`;

function decisaoSql(tabela: SQL, chave: SQL): SQL {
  return sql`(select case
      when count(*) filter (where i."destino" = 'BOM') > 0 and count(*) filter (where i."destino" = 'PROBLEMA') > 0 then 'MISTA'
      when count(*) filter (where i."destino" = 'BOM') > 0 then 'BOM'
      when count(*) filter (where i."destino" = 'PROBLEMA') > 0 then 'PROBLEMA'
    end from ${tabela} i where ${chave})`;
}

type Bruta = {
  tipo: 'DEVOLUCAO' | 'RETIRADA';
  id: string;
  codigo: string;
  status: string;
  decidida_em: string | Date | null;
  decisao: ResumoDecisao | null;
  decidiu_nome: string | null;
  guardou_nome: string | null;
  tempo_ms: string | number | null;
  total: string | number;
};

export async function historicoDoGestor(db: DbOuTx, escopo: Escopo, f: FiltroHistorico): Promise<{ linhas: LinhaHistorico[]; total: number }> {
  const pagina = Math.max(1, Math.floor(f.pagina));
  const filtros: SQL[] = [];
  if (f.de) filtros.push(sql`h.decidida_em >= ${f.de.toISOString()}::timestamptz`);
  if (f.ate) filtros.push(sql`h.decidida_em <= ${f.ate.toISOString()}::timestamptz`);
  if (f.decisao) filtros.push(sql`h.decisao = ${f.decisao}`);
  if (f.decididoPor) filtros.push(sql`h.decidiu_id = ${f.decididoPor}::uuid`);
  const onde = filtros.length > 0 ? sql`where ${sql.join(filtros, sql` and `)}` : sql``;

  const resultado = await db.execute<Bruta>(sql`
    with h as (
      select 'DEVOLUCAO'::text as tipo, "devolucoes"."id", "devolucoes"."codigo", "devolucoes"."status"::text as status,
        coalesce("devolucoes"."analisada_em", "devolucoes"."conferida_em", "devolucoes"."atualizada_em") as decidida_em,
        ${decisaoSql(sql`"itens_devolucao"`, sql`i."devolucao_id" = "devolucoes"."id"`)} as decisao,
        coalesce("devolucoes"."analisada_por", "devolucoes"."conferente_id") as decidiu_id,
        ua."nome" as decidiu_nome, ug."nome" as guardou_nome,
        (extract(epoch from (coalesce("devolucoes"."analisada_em", "devolucoes"."conferida_em")
          - coalesce("devolucoes"."enviada_analise_em", "devolucoes"."recebida_em"))) * 1000)::bigint as tempo_ms
      from "devolucoes"
      left join "usuarios" ua on ua."id" = coalesce("devolucoes"."analisada_por", "devolucoes"."conferente_id")
      left join "usuarios" ug on ug."id" = "devolucoes"."guardada_por"
      where ${devolucaoNoEscopo(escopo)}
        and ("devolucoes"."analisada_em" is not null or "devolucoes"."status"::text in ${FINALIZADAS})
      union all
      select 'RETIRADA'::text, "retiradas_full"."id", "retiradas_full"."codigo", "retiradas_full"."situacao"::text,
        coalesce("retiradas_full"."analisada_em", "retiradas_full"."concluida_em"),
        ${decisaoSql(sql`"itens_retirada_full"`, sql`i."retirada_id" = "retiradas_full"."id"`)},
        coalesce("retiradas_full"."analisada_por", "retiradas_full"."recebida_por"), ua."nome", ug."nome",
        (extract(epoch from (coalesce("retiradas_full"."analisada_em", "retiradas_full"."concluida_em")
          - coalesce("retiradas_full"."enviada_analise_em", "retiradas_full"."recebida_em"))) * 1000)::bigint
      from "retiradas_full"
      left join "usuarios" ua on ua."id" = coalesce("retiradas_full"."analisada_por", "retiradas_full"."recebida_por")
      left join "usuarios" ug on ug."id" = case when "retiradas_full"."fluxo_versao" = 1 then "retiradas_full"."recebida_por" else "retiradas_full"."guardada_por" end
      where ${retiradaNoEscopo(escopo)}
        and (("retiradas_full"."fluxo_versao" = 1 and "retiradas_full"."situacao" = 'CONFERIDA')
          or ("retiradas_full"."fluxo_versao" = 2 and "retiradas_full"."analisada_em" is not null))
    )
    select h.tipo, h.id, h.codigo, h.status, h.decidida_em, h.decisao, h.decidiu_nome, h.guardou_nome, h.tempo_ms, count(*) over () as total
    from h ${onde}
    order by h.decidida_em desc nulls last, h.codigo desc
    limit ${f.porPagina} offset ${(pagina - 1) * f.porPagina}
  `);
  const linhas = [...resultado] as Bruta[];
  return {
    total: linhas.length > 0 ? Number(linhas[0].total) : 0,
    linhas: linhas.map((l) => ({
      tipo: l.tipo,
      id: l.id,
      codigo: l.codigo,
      status: l.status,
      decididaEm: l.decidida_em ? new Date(l.decidida_em) : null,
      decisao: l.decisao,
      decidiuNome: l.decidiu_nome,
      guardouNome: l.guardou_nome,
      tempoAteDecidirMs: l.tempo_ms === null ? null : Number(l.tempo_ms),
    })),
  };
}

/** Quem decidiu alguma coisa na empresa (para o filtro "Quem decidiu"): id e nome, por nome. */
export async function quemDecidiu(db: DbOuTx, escopo: Escopo): Promise<{ id: string; nome: string }[]> {
  const r = await db.execute<{ id: string; nome: string }>(sql`
    select u."id", u."nome" from "devolucoes"
    join "usuarios" u on u."id" = "devolucoes"."analisada_por"
    where ${devolucaoNoEscopo(escopo)}
    union
    select u."id", u."nome" from "retiradas_full"
    join "usuarios" u on u."id" = "retiradas_full"."analisada_por"
    where ${retiradaNoEscopo(escopo)}
    order by 2
  `);
  return [...r] as { id: string; nome: string }[];
}
