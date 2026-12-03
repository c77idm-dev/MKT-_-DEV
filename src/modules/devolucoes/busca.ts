import { and, asc, count, desc, eq, exists, ilike, inArray, like, or, sql, type SQL } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { devolucoes, fornecedores, itensDevolucao, produtos } from '@/db/schema';
import { escaparLike } from '@/lib/texto';
import { devolucaoVisivel } from '@/modules/apagadas/filtro';
import { somenteDigitos } from '@/modules/catalogo/documentos';
import { devolucaoNoEscopo } from '@/modules/empresas/escopo';
import type { Escopo } from '@/modules/empresas/tipos';
import type { DestinoEstoque, SituacaoNotaFiscal } from '@/modules/fiscal/dominio';
import type { AfetaReputacao } from '@/modules/mercado-livre/dominio';
import type { Canal, StatusDevolucao } from './dominio';
import { POR_PAGINA_DEVOLUCOES, type FiltrosBusca } from './filtros';
import { normalizarRastreio } from './rastreio';
import { condicaoAfetaReputacao } from './reputacao';
import { selosDaDevolucao, type DadosSelo } from './selos';

/** A reclamação do ML mais recente da devolução (extras e conta; integração Bitbrain). Colunas qualificadas à mão, como as outras subconsultas. */
const DA_ULTIMA_RECLAMACAO = sql`from "reclamacoes_ml" where "reclamacoes_ml"."devolucao_id" = "devolucoes"."id" order by "reclamacoes_ml"."sincronizada_em" desc limit 1`;

export type ResumoDevolucao = {
  id: string;
  codigo: string;
  canal: Canal | null;
  status: StatusDevolucao;
  rastreio: string | null;
  pedidos: string[];
  /** Descrição do produto da unidade 1 (ou o SKU, se estiver fora do cadastro). */
  produto: string | null;
  /** Foto do anúncio do ML do produto da unidade 1 (produtos do ML, extra); null sem foto. */
  fotoProduto?: string | null;
  unidades: number;
  naoIdentificada: boolean;
  /** "Motivo do cliente" (do ML, manual ou da planilha); o cartão mostra em uma linha (melhoria 1). */
  motivoCliente?: string | null;
  criadaEm: Date;
  recebidaEm: Date | null;
  selos: DadosSelo[];
  /** Unidades em AGUARDANDO_NF por destino (spec §6.4); zero fora da etapa 4. */
  destinos?: { bom: number; problema: number };
  /** A NF de devolução que não está cancelada (null = nenhuma). */
  situacaoNota?: SituacaoNotaFiscal | null;
  /** Nome da conta do Bitbrain (D18); null no modo api. */
  contaML?: string | null;
};

export type OpcoesBusca = {
  /** Status da etapa da lista. Sem isso, busca em todos. */
  status?: readonly StatusDevolucao[];
  /** "recentes": "Entregue (ML)" no topo e depois as mais novas (spec §5.2). "chegada": quem chegou primeiro. */
  ordem?: 'recentes' | 'chegada';
  pagina?: number;
  porPagina?: number;
  agora?: Date;
  /** Etapa 4: só as devoluções com unidade AGUARDANDO_NF neste destino (abas Estoque Bom e Estoque Problema). */
  destino?: DestinoEstoque;
  /** Só estas devoluções (a página dos alertas). Lista vazia = nenhuma. */
  ids?: readonly string[];
  /** Etapas 2 e 3 (extra): urgentes do ML primeiro. */
  urgentesPrimeiro?: boolean;
};

function condicoes(db: DbOuTx, f: FiltrosBusca): SQL[] {
  const lista: SQL[] = [];
  if (f.rastreio) lista.push(ilike(devolucoes.rastreio, `%${escaparLike(normalizarRastreio(f.rastreio))}%`));
  if (f.pedido) lista.push(sql`array_to_string(${devolucoes.pedidosExternos}, ' ') ilike ${`%${escaparLike(f.pedido.trim())}%`}`);
  if (f.reclamacao) lista.push(ilike(devolucoes.reclamacaoId, `%${escaparLike(f.reclamacao.trim())}%`));
  if (f.canal) lista.push(eq(devolucoes.canal, f.canal));
  if (f.status) lista.push(eq(devolucoes.status, f.status));
  if (f.de) lista.push(sql`${devolucoes.criadaEm} >= (${f.de}::date::timestamp at time zone 'America/Sao_Paulo')`);
  if (f.ate) lista.push(sql`${devolucoes.criadaEm} < ((${f.ate}::date + 1)::timestamp at time zone 'America/Sao_Paulo')`);
  if (f.reputacao) lista.push(condicaoAfetaReputacao(Boolean(f.status)));
  if (f.fornecedor) {
    const termo = `%${escaparLike(f.fornecedor.trim())}%`;
    const documento = f.fornecedor.toUpperCase().replace(/[^0-9A-Z]/g, '');
    lista.push(
      exists(
        db
          .select({ um: sql`1` })
          .from(itensDevolucao)
          .innerJoin(produtos, eq(produtos.id, itensDevolucao.produtoEsperadoId))
          .innerJoin(fornecedores, eq(fornecedores.id, produtos.fornecedorId))
          .where(
            and(
              eq(itensDevolucao.devolucaoId, devolucoes.id),
              or(ilike(fornecedores.razaoSocial, termo), documento ? like(fornecedores.cnpj, `${documento}%`) : undefined),
            ),
          ),
      ),
    );
  }
  if (f.codigo) {
    const codigo = f.codigo.trim();
    const ean = /^[0-9]+$/.test(codigo) ? somenteDigitos(codigo) : '';
    lista.push(
      exists(
        db
          .select({ um: sql`1` })
          .from(itensDevolucao)
          .leftJoin(produtos, eq(produtos.id, itensDevolucao.produtoEsperadoId))
          .where(
            and(
              eq(itensDevolucao.devolucaoId, devolucoes.id),
              or(
                ean ? eq(produtos.ean, ean) : undefined,
                sql`upper(${itensDevolucao.serial}) = upper(${codigo})`,
                sql`upper(${itensDevolucao.eanLido}) = upper(${codigo})`,
                sql`upper(${itensDevolucao.sku}) = upper(${codigo})`,
              ),
            ),
          ),
      ),
    );
  }
  return lista;
}

/**
 * (extra, E34) TRANSIÇÃO DA INTEGRAÇÃO: distingue a chamada nova (com `Escopo`) da assinatura antiga, que só os arquivos de
 * OUTRAS frentes ainda usam no branch da Frente E (`bancada/fila.ts`, Frente A; `fluxo/page.tsx`, Frente D). O integrador
 * remove as assinaturas marcadas `@deprecated TRANSICAO_E34` depois do merge de A e D; o compilador aponta o que sobrar.
 */
export function ehEscopo(x: unknown): x is Escopo {
  return typeof x === 'object' && x !== null && 'empresaId' in x && 'usuario' in x && 'aClassificar' in x;
}

type ResultadoBusca = { devolucoes: ResumoDevolucao[]; total: number };

/**
 * A busca de devoluções que serve a Busca, as etapas, o quadro, os alertas e a Bancada. (extra, E34) Com o escopo, só a
 * empresa ativa aparece (contrato §3.3).
 */
export async function buscarDevolucoes(db: DbOuTx, escopo: Escopo, filtros: FiltrosBusca, opcoes?: OpcoesBusca): Promise<ResultadoBusca>;
/** @deprecated TRANSICAO_E34: sem escopo (todas as empresas). Só para `bancada/fila.ts` (Frente A) até a integração. */
export async function buscarDevolucoes(db: DbOuTx, filtros: FiltrosBusca, opcoes?: OpcoesBusca): Promise<ResultadoBusca>;
export async function buscarDevolucoes(
  db: DbOuTx,
  a: Escopo | FiltrosBusca,
  b: FiltrosBusca | OpcoesBusca = {},
  c: OpcoesBusca = {},
): Promise<ResultadoBusca> {
  const escopo = ehEscopo(a) ? a : null;
  const filtros = (escopo ? b : a) as FiltrosBusca;
  const opcoes = (escopo ? c : b) as OpcoesBusca;
  const porPagina = opcoes.porPagina ?? POR_PAGINA_DEVOLUCOES;
  const pagina = Math.max(1, opcoes.pagina ?? 1);
  const lista = condicoes(db, filtros);
  // (extra, E29) A apagada não aparece na busca, nas etapas, no quadro nem nos alertas (que buscam pelos ids).
  // (extra, E34) E só a empresa do escopo (o filtro central já embute o das apagadas).
  lista.push(escopo ? devolucaoNoEscopo(escopo) : devolucaoVisivel);
  if (opcoes.status) lista.push(opcoes.status.length > 0 ? inArray(devolucoes.status, [...opcoes.status]) : sql`false`);
  if (opcoes.ids) lista.push(opcoes.ids.length > 0 ? inArray(devolucoes.id, [...opcoes.ids]) : sql`false`);
  if (opcoes.destino) {
    lista.push(
      sql`exists (select 1 from "itens_devolucao" where "itens_devolucao"."devolucao_id" = "devolucoes"."id" and "itens_devolucao"."status" = 'AGUARDANDO_NF' and "itens_devolucao"."destino" = ${opcoes.destino}::destino_item)`,
    );
  }
  const onde = and(...lista);

  const [{ total }] = await db.select({ total: count() }).from(devolucoes).where(onde);
  const base =
    opcoes.ordem === 'chegada'
      ? [asc(devolucoes.recebidaEm), asc(devolucoes.numero)]
      : [sql`${devolucoes.entregueSegundoCanalEm} is null`, desc(devolucoes.numero)];
  const ordem = opcoes.urgentesPrimeiro ? [sql`coalesce((select "reclamacoes_ml"."urgente" ${DA_ULTIMA_RECLAMACAO}), false) desc`, ...base] : base;

  const linhas = await db
    .select({
      id: devolucoes.id,
      codigo: devolucoes.codigo,
      canal: devolucoes.canal,
      status: devolucoes.status,
      rastreio: devolucoes.rastreio,
      pedidos: devolucoes.pedidosExternos,
      naoIdentificada: devolucoes.naoIdentificada,
      motivoCliente: devolucoes.motivoCliente,
      criadaEm: devolucoes.criadaEm,
      recebidaEm: devolucoes.recebidaEm,
      entregueSegundoCanalEm: devolucoes.entregueSegundoCanalEm,
      prazoConferenciaCanal: devolucoes.prazoConferenciaCanal,
      analisadaEm: devolucoes.analisadaEm,
      // Colunas qualificadas à mão: o drizzle omite o nome da tabela nas subconsultas correlacionadas e o "id" ficaria ambíguo.
      produto: sql<string | null>`(
        select coalesce("produtos"."descricao", "itens_devolucao"."sku")
        from "itens_devolucao"
        left join "produtos" on "produtos"."id" = "itens_devolucao"."produto_esperado_id"
        where "itens_devolucao"."devolucao_id" = "devolucoes"."id"
        order by "itens_devolucao"."unidade"
        limit 1
      )`,
      fotoProduto: sql<string | null>`(
        select "produtos"."foto_url"
        from "itens_devolucao"
        left join "produtos" on "produtos"."id" = "itens_devolucao"."produto_esperado_id"
        where "itens_devolucao"."devolucao_id" = "devolucoes"."id"
        order by "itens_devolucao"."unidade"
        limit 1
      )`,
      unidades: sql<number>`(select count(*) from "itens_devolucao" where "itens_devolucao"."devolucao_id" = "devolucoes"."id")::int`,
      estoqueBom: sql<number>`(select count(*) from "itens_devolucao" where "itens_devolucao"."devolucao_id" = "devolucoes"."id" and "itens_devolucao"."status" = 'AGUARDANDO_NF' and "itens_devolucao"."destino" = 'BOM')::int`,
      estoqueProblema: sql<number>`(select count(*) from "itens_devolucao" where "itens_devolucao"."devolucao_id" = "devolucoes"."id" and "itens_devolucao"."status" = 'AGUARDANDO_NF' and "itens_devolucao"."destino" = 'PROBLEMA')::int`,
      mlUrgente: sql<boolean | null>`(select "reclamacoes_ml"."urgente" ${DA_ULTIMA_RECLAMACAO})`,
      mlAfetaReputacao: sql<AfetaReputacao | null>`(select "reclamacoes_ml"."afeta_reputacao" ${DA_ULTIMA_RECLAMACAO})`,
      mlFull: sql<boolean | null>`(select "reclamacoes_ml"."eh_full" ${DA_ULTIMA_RECLAMACAO})`,
      contaML: sql<string | null>`(
        select coalesce("contas_bitbrain"."nome", "reclamacoes_ml"."conta")
        from "reclamacoes_ml"
        left join "contas_bitbrain" on "contas_bitbrain"."empresa" = "reclamacoes_ml"."conta"
        where "reclamacoes_ml"."devolucao_id" = "devolucoes"."id" and "reclamacoes_ml"."conta" is not null
        order by "reclamacoes_ml"."sincronizada_em" desc
        limit 1
      )`,
      situacaoNota: sql<SituacaoNotaFiscal | null>`(select "notas_fiscais"."situacao" from "notas_fiscais" where "notas_fiscais"."devolucao_id" = "devolucoes"."id" and "notas_fiscais"."situacao" <> 'CANCELADA' limit 1)`,
    })
    .from(devolucoes)
    .where(onde)
    .orderBy(...ordem)
    .limit(porPagina)
    .offset((pagina - 1) * porPagina);

  const agora = opcoes.agora ?? new Date();
  return {
    total,
    devolucoes: linhas.map(({ entregueSegundoCanalEm, prazoConferenciaCanal, analisadaEm, estoqueBom, estoqueProblema, mlUrgente, mlAfetaReputacao, mlFull, ...resto }) => ({
      ...resto,
      destinos: { bom: estoqueBom, problema: estoqueProblema },
      selos: selosDaDevolucao(
        {
          canal: resto.canal,
          status: resto.status,
          naoIdentificada: resto.naoIdentificada,
          entregueSegundoCanalEm,
          prazoConferenciaCanal,
          analisadaEm,
          situacaoNota: resto.situacaoNota,
          ml: { urgente: mlUrgente, afetaReputacao: mlAfetaReputacao, ehFull: mlFull },
        },
        agora,
      ),
    })),
  };
}
