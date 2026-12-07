import { and, count, eq, inArray, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { conversas, conversasRetirada, devolucoes, retiradasFull } from '@/db/schema';
import { devolucaoNoEscopo, retiradaNoEscopo } from '@/modules/empresas/escopo';
import type { Escopo } from '@/modules/empresas/tipos';
import { CANAIS, type Canal } from '@/modules/devolucoes/dominio';
import { LINHAS_POR_PAGINA_CAIXA, situacoesDaAba, trechoDaMensagem, type AbaCaixa, type PerfilConversa, type SituacaoConversa } from './dominio';

/**
 * (extra, E34, Frente C; E35, Frente C) A caixa de conversas do Gestor (`/fluxo/mensagens`) e as contagens dos menus,
 * sempre no escopo da empresa (contrato §3.3, §5.1 e §8.4). Desde a E35 junta as conversas das devoluções e das retiradas
 * do Full (plano §7, D13): uma consulta `UNION ALL` parametrizada, com o filtro de cada dono (`devolucaoNoEscopo` /
 * `retiradaNoEscopo`, que também escondem a apagada) mais a empresa da própria conversa (o índice da caixa). A empresa A
 * nunca vê a conversa da B.
 */

type LinhaCaixaComum = {
  codigo: string;
  /** Descrição do produto da primeira unidade (ou o SKU); na retirada, do primeiro item. */
  produto: string | null;
  /** Unidades da devolução; na retirada, a soma das quantidades dos itens. */
  unidades: number;
  situacao: SituacaoConversa;
  ultimaMensagemEm: Date;
  ultimaDoPerfil: PerfilConversa;
  /** Trecho da última mensagem ("Foto" quando só tem foto). */
  trecho: string;
  /** O Operador falou por último e o Gestor ainda não abriu. */
  naoVistaPeloGestor: boolean;
};

export type LinhaCaixaDevolucao = LinhaCaixaComum & { tipo: 'DEVOLUCAO'; devolucaoId: string; retiradaId?: undefined; canal: Canal | null };
/** (extra, E35) A conversa de uma retirada do Full na caixa (selo "Retirada do Full", link para a retirada). */
export type LinhaCaixaRetirada = LinhaCaixaComum & { tipo: 'RETIRADA'; retiradaId: string; devolucaoId?: undefined; canal: null };
export type LinhaCaixa = LinhaCaixaDevolucao | LinhaCaixaRetirada;

function noEscopoDevolucao(escopo: Escopo): SQL {
  return and(devolucaoNoEscopo(escopo), eq(conversas.empresaId, escopo.empresaId)) as SQL;
}

function noEscopoRetirada(escopo: Escopo): SQL {
  return and(retiradaNoEscopo(escopo), eq(conversasRetirada.empresaId, escopo.empresaId)) as SQL;
}

/** Escapa o curinga do ILIKE (o texto da busca é do usuário). */
function padraoDeBusca(busca: string): string {
  return `%${busca.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

const naoVistaPeloGestorDev = sql`(${conversas.ultimaDoPerfil} = 'OPERADOR' and (${conversas.gestorVistoAte} is null or ${conversas.gestorVistoAte} < ${conversas.ultimaMensagemEm}))`;
const naoVistaPeloGestorRet = sql`(${conversasRetirada.ultimaDoPerfil} = 'OPERADOR' and (${conversasRetirada.gestorVistoAte} is null or ${conversasRetirada.gestorVistoAte} < ${conversasRetirada.ultimaMensagemEm}))`;
const naoVistaPeloOperadorDev = and(
  eq(conversas.ultimaDoPerfil, 'GESTOR'),
  or(isNull(conversas.operadorVistoAte), lt(conversas.operadorVistoAte, conversas.ultimaMensagemEm)),
) as SQL;
const naoVistaPeloOperadorRet = and(
  eq(conversasRetirada.ultimaDoPerfil, 'GESTOR'),
  or(isNull(conversasRetirada.operadorVistoAte), lt(conversasRetirada.operadorVistoAte, conversasRetirada.ultimaMensagemEm)),
) as SQL;

type LinhaBruta = {
  tipo: 'DEVOLUCAO' | 'RETIRADA';
  id: string;
  codigo: string;
  canal: string | null;
  situacao: string;
  ultima_mensagem_em: Date | string;
  ultima_do_perfil: string;
  nao_vista_pelo_gestor: boolean;
  ultimo_texto: string | null;
  ultima_tinha_foto: boolean;
  produto: string | null;
  unidades: number | string;
};

function paraLinha(l: LinhaBruta): LinhaCaixa {
  const comum: LinhaCaixaComum = {
    codigo: l.codigo,
    produto: l.produto,
    unidades: Number(l.unidades),
    situacao: l.situacao as SituacaoConversa,
    ultimaMensagemEm: new Date(l.ultima_mensagem_em),
    ultimaDoPerfil: l.ultima_do_perfil as PerfilConversa,
    trecho: trechoDaMensagem(l.ultimo_texto, Boolean(l.ultima_tinha_foto)),
    naoVistaPeloGestor: Boolean(l.nao_vista_pelo_gestor),
  };
  if (l.tipo === 'RETIRADA') return { ...comum, tipo: 'RETIRADA', retiradaId: l.id, canal: null };
  const canal = (CANAIS as readonly string[]).includes(l.canal ?? '') ? (l.canal as Canal) : null;
  return { ...comum, tipo: 'DEVOLUCAO', devolucaoId: l.id, canal };
}

/**
 * Abas (§5.1): Abertas = o Operador falou por último; Respondidas = o Gestor falou por último ou foi resolvida; Todas.
 * Busca (extra, do desenho aprovado): pelo código da devolução ou da retirada, pelo rastreio (devolução) ou pela etiqueta
 * (retirada), ou por um texto das mensagens. A mais recente primeiro, 20 por página, as duas origens juntas.
 */
export async function caixaDeEntrada(
  db: DbOuTx,
  escopo: Escopo,
  f: { aba: AbaCaixa; pagina: number; busca?: string | null },
): Promise<{ linhas: LinhaCaixa[]; total: number }> {
  const busca = f.busca?.trim().slice(0, 100) ?? '';
  const padrao = padraoDeBusca(busca);
  const situacoes = situacoesDaAba(f.aba);
  const filtroDev = and(
    noEscopoDevolucao(escopo),
    inArray(conversas.situacao, situacoes),
    busca
      ? or(
          sql`${devolucoes.codigo} ilike ${padrao}`,
          sql`${devolucoes.rastreio} ilike ${padrao}`,
          sql`exists (select 1 from "mensagens_devolucao" "mb" where "mb"."devolucao_id" = ${conversas.devolucaoId} and "mb"."texto" ilike ${padrao})`,
        )
      : undefined,
  ) as SQL;
  const filtroRet = and(
    noEscopoRetirada(escopo),
    inArray(conversasRetirada.situacao, situacoes),
    busca
      ? or(
          sql`${retiradasFull.codigo} ilike ${padrao}`,
          sql`${retiradasFull.codigoEtiqueta} ilike ${padrao}`,
          sql`exists (select 1 from "mensagens_retirada" "mb" where "mb"."retirada_id" = ${conversasRetirada.retiradaId} and "mb"."texto" ilike ${padrao})`,
        )
      : undefined,
  ) as SQL;
  const pagina = Number.isInteger(f.pagina) && f.pagina > 0 ? f.pagina : 1;

  const total = (await contarDev(db, filtroDev)) + (await contarRet(db, filtroRet));
  const linhas = await db.execute<LinhaBruta>(sql`
    select * from (
      select 'DEVOLUCAO'::text as "tipo", ${conversas.devolucaoId} as "id", ${devolucoes.codigo} as "codigo", ${devolucoes.canal}::text as "canal",
             ${conversas.situacao} as "situacao", ${conversas.ultimaMensagemEm} as "ultima_mensagem_em", ${conversas.ultimaDoPerfil} as "ultima_do_perfil",
             ${naoVistaPeloGestorDev} as "nao_vista_pelo_gestor",
             (select "m"."texto" from "mensagens_devolucao" "m" where "m"."devolucao_id" = ${conversas.devolucaoId} order by "m"."criada_em" desc, "m"."id" desc limit 1) as "ultimo_texto",
             coalesce((select "m"."tinha_foto" from "mensagens_devolucao" "m" where "m"."devolucao_id" = ${conversas.devolucaoId} order by "m"."criada_em" desc, "m"."id" desc limit 1), false) as "ultima_tinha_foto",
             (select coalesce("p"."descricao", "i"."sku") from "itens_devolucao" "i" left join "produtos" "p" on "p"."id" = "i"."produto_esperado_id" where "i"."devolucao_id" = ${conversas.devolucaoId} order by "i"."unidade" limit 1) as "produto",
             (select count(*) from "itens_devolucao" "i" where "i"."devolucao_id" = ${conversas.devolucaoId}) as "unidades"
        from ${conversas} inner join ${devolucoes} on ${devolucoes.id} = ${conversas.devolucaoId}
       where ${filtroDev}
      union all
      select 'RETIRADA'::text, ${conversasRetirada.retiradaId}, ${retiradasFull.codigo}, null::text,
             ${conversasRetirada.situacao}, ${conversasRetirada.ultimaMensagemEm}, ${conversasRetirada.ultimaDoPerfil},
             ${naoVistaPeloGestorRet},
             (select "m"."texto" from "mensagens_retirada" "m" where "m"."retirada_id" = ${conversasRetirada.retiradaId} order by "m"."criada_em" desc, "m"."id" desc limit 1),
             coalesce((select "m"."tinha_foto" from "mensagens_retirada" "m" where "m"."retirada_id" = ${conversasRetirada.retiradaId} order by "m"."criada_em" desc, "m"."id" desc limit 1), false),
             (select coalesce("p"."descricao", "i"."descricao", "i"."ean_lido") from "itens_retirada_full" "i" left join "produtos" "p" on "p"."id" = "i"."produto_id" where "i"."retirada_id" = ${conversasRetirada.retiradaId} order by "i"."criado_em", "i"."id" limit 1),
             (select coalesce(sum("i"."quantidade"), 0) from "itens_retirada_full" "i" where "i"."retirada_id" = ${conversasRetirada.retiradaId})
        from ${conversasRetirada} inner join ${retiradasFull} on ${retiradasFull.id} = ${conversasRetirada.retiradaId}
       where ${filtroRet}
    ) "caixa"
    order by "caixa"."ultima_mensagem_em" desc, "caixa"."id" desc
    limit ${LINHAS_POR_PAGINA_CAIXA} offset ${(pagina - 1) * LINHAS_POR_PAGINA_CAIXA}`);

  return { total, linhas: linhas.map(paraLinha) };
}

async function contarDev(db: DbOuTx, filtro: SQL): Promise<number> {
  const [{ total }] = await db.select({ total: count() }).from(conversas).innerJoin(devolucoes, eq(devolucoes.id, conversas.devolucaoId)).where(filtro);
  return total;
}

async function contarRet(db: DbOuTx, filtro: SQL): Promise<number> {
  const [{ total }] = await db
    .select({ total: count() })
    .from(conversasRetirada)
    .innerJoin(retiradasFull, eq(retiradasFull.id, conversasRetirada.retiradaId))
    .where(filtro);
  return total;
}

async function idsDasDuas(db: DbOuTx, filtroDev: SQL, filtroRet: SQL): Promise<string[]> {
  const dev = await db.select({ id: conversas.devolucaoId }).from(conversas).innerJoin(devolucoes, eq(devolucoes.id, conversas.devolucaoId)).where(filtroDev);
  const ret = await db
    .select({ id: conversasRetirada.retiradaId })
    .from(conversasRetirada)
    .innerJoin(retiradasFull, eq(retiradasFull.id, conversasRetirada.retiradaId))
    .where(filtroRet);
  return [...dev, ...ret].map((l) => l.id);
}

const abertasDev = (escopo: Escopo) => and(noEscopoDevolucao(escopo), eq(conversas.situacao, 'AGUARDANDO_GESTOR')) as SQL;
const abertasRet = (escopo: Escopo) => and(noEscopoRetirada(escopo), eq(conversasRetirada.situacao, 'AGUARDANDO_GESTOR')) as SQL;
const naoVistasDev = (escopo: Escopo) => and(noEscopoDevolucao(escopo), naoVistaPeloOperadorDev) as SQL;
const naoVistasRet = (escopo: Escopo) => and(noEscopoRetirada(escopo), naoVistaPeloOperadorRet) as SQL;

/**
 * Ids das devoluções e das retiradas com conversa aberta (o Operador falou por último) no escopo. Base de
 * `contagemAbertas` (o mesmo filtro) e do teste de vazamento.
 */
export async function idsConversasAbertas(db: DbOuTx, escopo: Escopo): Promise<string[]> {
  return idsDasDuas(db, abertasDev(escopo), abertasRet(escopo));
}

/** O contador de abertas no menu do Gestor (§5.1): devoluções e retiradas somadas. */
export async function contagemAbertas(db: DbOuTx, escopo: Escopo): Promise<number> {
  return (await contarDev(db, abertasDev(escopo))) + (await contarRet(db, abertasRet(escopo)));
}

/** Ids das devoluções e retiradas em que o Gestor respondeu e o lado do Operador ainda não abriu (base da contagem abaixo). */
export async function idsNaoVistasDoOperador(db: DbOuTx, escopo: Escopo): Promise<string[]> {
  return idsDasDuas(db, naoVistasDev(escopo), naoVistasRet(escopo));
}

/** Respostas do Gestor que o Operador ainda não viu (o selo na Bancada, por empresa: um escopo por aba), das duas origens. */
export async function contagemNaoVistasDoOperador(db: DbOuTx, escopo: Escopo): Promise<number> {
  return (await contarDev(db, naoVistasDev(escopo))) + (await contarRet(db, naoVistasRet(escopo)));
}
