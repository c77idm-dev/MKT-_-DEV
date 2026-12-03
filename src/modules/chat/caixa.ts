import { and, count, desc, eq, inArray, isNull, lt, or, sql, type SQL } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { conversas, devolucoes } from '@/db/schema';
import { devolucaoNoEscopo } from '@/modules/empresas/escopo';
import type { Escopo } from '@/modules/empresas/tipos';
import type { Canal } from '@/modules/devolucoes/dominio';
import { LINHAS_POR_PAGINA_CAIXA, situacoesDaAba, trechoDaMensagem, type AbaCaixa, type PerfilConversa, type SituacaoConversa } from './dominio';

/**
 * (extra, E34, Frente C) A caixa de conversas do Gestor (`/fluxo/mensagens`) e as contagens dos menus, sempre no escopo da
 * empresa (contrato §3.3, §5.1 e §8.4). A empresa A nunca vê a conversa da B: o filtro é o da devolução
 * (`devolucaoNoEscopo`, que também esconde a apagada) mais a empresa da própria conversa (o índice da caixa).
 */

export type LinhaCaixa = {
  devolucaoId: string;
  codigo: string;
  canal: Canal | null;
  /** Descrição do produto da primeira unidade (ou o SKU). */
  produto: string | null;
  unidades: number;
  situacao: SituacaoConversa;
  ultimaMensagemEm: Date;
  ultimaDoPerfil: PerfilConversa;
  /** Trecho da última mensagem ("Foto" quando só tem foto). */
  trecho: string;
  /** O Operador falou por último e o Gestor ainda não abriu. */
  naoVistaPeloGestor: boolean;
};

function noEscopo(escopo: Escopo): SQL {
  return and(devolucaoNoEscopo(escopo), eq(conversas.empresaId, escopo.empresaId)) as SQL;
}

/** Escapa o curinga do ILIKE (o texto da busca é do usuário). */
function padraoDeBusca(busca: string): string {
  return `%${busca.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

const naoVistaPeloGestor = sql<boolean>`(${conversas.ultimaDoPerfil} = 'OPERADOR' and (${conversas.gestorVistoAte} is null or ${conversas.gestorVistoAte} < ${conversas.ultimaMensagemEm}))`;
const naoVistaPeloOperador = and(
  eq(conversas.ultimaDoPerfil, 'GESTOR'),
  or(isNull(conversas.operadorVistoAte), lt(conversas.operadorVistoAte, conversas.ultimaMensagemEm)),
) as SQL;

/**
 * Abas (§5.1): Abertas = o Operador falou por último; Respondidas = o Gestor falou por último ou foi resolvida; Todas.
 * Busca (extra, do desenho aprovado): pelo código da devolução, pelo rastreio ou por um texto das mensagens.
 * A mais recente primeiro, 20 por página.
 */
export async function caixaDeEntrada(
  db: DbOuTx,
  escopo: Escopo,
  f: { aba: AbaCaixa; pagina: number; busca?: string | null },
): Promise<{ linhas: LinhaCaixa[]; total: number }> {
  const busca = f.busca?.trim().slice(0, 100) ?? '';
  const padrao = padraoDeBusca(busca);
  const filtro = and(
    noEscopo(escopo),
    inArray(conversas.situacao, situacoesDaAba(f.aba)),
    busca
      ? or(
          sql`${devolucoes.codigo} ilike ${padrao}`,
          sql`${devolucoes.rastreio} ilike ${padrao}`,
          sql`exists (select 1 from "mensagens_devolucao" "mb" where "mb"."devolucao_id" = ${conversas.devolucaoId} and "mb"."texto" ilike ${padrao})`,
        )
      : undefined,
  );
  const pagina = Number.isInteger(f.pagina) && f.pagina > 0 ? f.pagina : 1;
  const [{ total }] = await db
    .select({ total: count() })
    .from(conversas)
    .innerJoin(devolucoes, eq(devolucoes.id, conversas.devolucaoId))
    .where(filtro);
  const linhas = await db
    .select({
      devolucaoId: conversas.devolucaoId,
      codigo: devolucoes.codigo,
      canal: devolucoes.canal,
      situacao: conversas.situacao,
      ultimaMensagemEm: conversas.ultimaMensagemEm,
      ultimaDoPerfil: conversas.ultimaDoPerfil,
      naoVistaPeloGestor,
      ultimoTexto: sql<string | null>`(select "m"."texto" from "mensagens_devolucao" "m" where "m"."devolucao_id" = ${conversas.devolucaoId} order by "m"."criada_em" desc, "m"."id" desc limit 1)`,
      ultimaTinhaFoto: sql<boolean>`coalesce((select "m"."tinha_foto" from "mensagens_devolucao" "m" where "m"."devolucao_id" = ${conversas.devolucaoId} order by "m"."criada_em" desc, "m"."id" desc limit 1), false)`,
      produto: sql<string | null>`(select coalesce("p"."descricao", "i"."sku") from "itens_devolucao" "i" left join "produtos" "p" on "p"."id" = "i"."produto_esperado_id" where "i"."devolucao_id" = ${conversas.devolucaoId} order by "i"."unidade" limit 1)`,
      unidades: sql<number>`(select count(*) from "itens_devolucao" "i" where "i"."devolucao_id" = ${conversas.devolucaoId})`.mapWith(Number),
    })
    .from(conversas)
    .innerJoin(devolucoes, eq(devolucoes.id, conversas.devolucaoId))
    .where(filtro)
    .orderBy(desc(conversas.ultimaMensagemEm), desc(conversas.devolucaoId))
    .limit(LINHAS_POR_PAGINA_CAIXA)
    .offset((pagina - 1) * LINHAS_POR_PAGINA_CAIXA);
  return {
    total,
    linhas: linhas.map((l) => ({
      devolucaoId: l.devolucaoId,
      codigo: l.codigo,
      canal: l.canal,
      produto: l.produto,
      unidades: l.unidades,
      situacao: l.situacao as SituacaoConversa,
      ultimaMensagemEm: l.ultimaMensagemEm,
      ultimaDoPerfil: l.ultimaDoPerfil as PerfilConversa,
      trecho: trechoDaMensagem(l.ultimoTexto, l.ultimaTinhaFoto),
      naoVistaPeloGestor: Boolean(l.naoVistaPeloGestor),
    })),
  };
}

/** Ids das devoluções com conversa aberta (o Operador falou por último) no escopo. Base de `contagemAbertas` e do teste de vazamento. */
export async function idsConversasAbertas(db: DbOuTx, escopo: Escopo): Promise<string[]> {
  const linhas = await db
    .select({ id: conversas.devolucaoId })
    .from(conversas)
    .innerJoin(devolucoes, eq(devolucoes.id, conversas.devolucaoId))
    .where(and(noEscopo(escopo), eq(conversas.situacao, 'AGUARDANDO_GESTOR')));
  return linhas.map((l) => l.id);
}

/** O contador de abertas no menu do Gestor (§5.1). */
export async function contagemAbertas(db: DbOuTx, escopo: Escopo): Promise<number> {
  const [{ total }] = await db
    .select({ total: count() })
    .from(conversas)
    .innerJoin(devolucoes, eq(devolucoes.id, conversas.devolucaoId))
    .where(and(noEscopo(escopo), eq(conversas.situacao, 'AGUARDANDO_GESTOR')));
  return total;
}

/** Ids das devoluções em que o Gestor respondeu e o lado do Operador ainda não abriu. Base de `contagemNaoVistasDoOperador`. */
export async function idsNaoVistasDoOperador(db: DbOuTx, escopo: Escopo): Promise<string[]> {
  const linhas = await db
    .select({ id: conversas.devolucaoId })
    .from(conversas)
    .innerJoin(devolucoes, eq(devolucoes.id, conversas.devolucaoId))
    .where(and(noEscopo(escopo), naoVistaPeloOperador));
  return linhas.map((l) => l.id);
}

/** Respostas do Gestor que o Operador ainda não viu (o selo na Bancada, por empresa: um escopo por aba). */
export async function contagemNaoVistasDoOperador(db: DbOuTx, escopo: Escopo): Promise<number> {
  const [{ total }] = await db
    .select({ total: count() })
    .from(conversas)
    .innerJoin(devolucoes, eq(devolucoes.id, conversas.devolucaoId))
    .where(and(noEscopo(escopo), naoVistaPeloOperador));
  return total;
}
