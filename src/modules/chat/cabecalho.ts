import { and, eq, sql } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { devolucoes, empresas, retiradasFull, usuarios } from '@/db/schema';
import { devolucaoVisivel, retiradaVisivel } from '@/modules/apagadas/filtro';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import type { Canal } from '@/modules/devolucoes/dominio';
import { exigirAcessoDevolucaoPorCodigo } from '@/modules/empresas/acesso';
import { ErroEmpresa } from '@/modules/empresas/tipos';
import { ROTULO_SITUACAO_RETIRADA, type SituacaoRetirada } from '@/modules/retiradas/dominio';
import { ErroChat, tipoDoCodigoConversa } from './dominio';
import { retiradaDoChatPorCodigo } from './retirada';

/** (extra, E34, Frente C) O topo da conversa: a devolução ligada (código, produto, canal, empresa, quem recebeu). */
export type CabecalhoConversaDevolucao = {
  tipo: 'DEVOLUCAO';
  devolucaoId: string;
  codigo: string;
  canal: Canal | null;
  produto: string | null;
  unidades: number;
  empresaId: string | null;
  empresaNome: string | null;
  recebidaPorNome: string | null;
};

/** (extra, E35, Frente C) O topo da conversa da retirada do Full: código RF, etiqueta, itens, situação, empresa, quem recebeu. */
export type CabecalhoConversaRetirada = {
  tipo: 'RETIRADA';
  retiradaId: string;
  codigo: string;
  codigoEtiqueta: string;
  situacao: string;
  produto: string | null;
  itens: number;
  unidades: number;
  empresaId: string | null;
  empresaNome: string | null;
  recebidaPorNome: string | null;
};

export type CabecalhoConversa = CabecalhoConversaDevolucao | CabecalhoConversaRetirada;

/** O rótulo da situação da retirada no topo da conversa. */
export function rotuloSituacaoRetirada(situacao: string): string {
  return ROTULO_SITUACAO_RETIRADA[situacao as SituacaoRetirada] ?? situacao;
}

/**
 * O topo da conversa pelo código (DEV-… ou RF-…, já normalizado). null = não encontrada (inexistente, apagada ou fora do
 * acesso: a página mostra o mesmo 404).
 */
export async function cabecalhoDaConversa(db: DbOuTx, usuario: UsuarioSessao, codigo: string): Promise<CabecalhoConversa | null> {
  return tipoDoCodigoConversa(codigo) === 'retirada' ? cabecalhoDaRetirada(db, usuario, codigo) : cabecalhoDaDevolucao(db, usuario, codigo);
}

async function cabecalhoDaRetirada(db: DbOuTx, usuario: UsuarioSessao, codigo: string): Promise<CabecalhoConversaRetirada | null> {
  let retiradaId: string;
  try {
    ({ retiradaId } = await retiradaDoChatPorCodigo(db, usuario, codigo));
  } catch (erro) {
    if (erro instanceof ErroChat && erro.status === 404) return null;
    throw erro;
  }
  const [r] = await db
    .select({
      retiradaId: retiradasFull.id,
      codigo: retiradasFull.codigo,
      codigoEtiqueta: retiradasFull.codigoEtiqueta,
      situacao: retiradasFull.situacao,
      empresaId: retiradasFull.empresaId,
      empresaNome: empresas.nome,
      recebidaPorNome: usuarios.nome,
      produto: sql<string | null>`(select coalesce("p"."descricao", "i"."descricao", "i"."ean_lido") from "itens_retirada_full" "i" left join "produtos" "p" on "p"."id" = "i"."produto_id" where "i"."retirada_id" = ${retiradasFull.id} order by "i"."criado_em", "i"."id" limit 1)`,
      itens: sql<number>`(select count(*) from "itens_retirada_full" "i" where "i"."retirada_id" = ${retiradasFull.id})`.mapWith(Number),
      unidades: sql<number>`(select coalesce(sum("i"."quantidade"), 0) from "itens_retirada_full" "i" where "i"."retirada_id" = ${retiradasFull.id})`.mapWith(Number),
    })
    .from(retiradasFull)
    .leftJoin(empresas, eq(empresas.id, retiradasFull.empresaId))
    .leftJoin(usuarios, eq(usuarios.id, retiradasFull.recebidaPor))
    .where(and(eq(retiradasFull.id, retiradaId), retiradaVisivel));
  return r ? { tipo: 'RETIRADA', ...r } : null;
}

async function cabecalhoDaDevolucao(db: DbOuTx, usuario: UsuarioSessao, codigo: string): Promise<CabecalhoConversaDevolucao | null> {
  let devolucaoId: string;
  try {
    ({ devolucaoId } = await exigirAcessoDevolucaoPorCodigo(db, usuario, codigo));
  } catch (erro) {
    if (erro instanceof ErroEmpresa) return null;
    throw erro;
  }
  const [d] = await db
    .select({
      devolucaoId: devolucoes.id,
      codigo: devolucoes.codigo,
      canal: devolucoes.canal,
      empresaId: devolucoes.empresaId,
      empresaNome: empresas.nome,
      recebidaPorNome: usuarios.nome,
      produto: sql<string | null>`(select coalesce("p"."descricao", "i"."sku") from "itens_devolucao" "i" left join "produtos" "p" on "p"."id" = "i"."produto_esperado_id" where "i"."devolucao_id" = ${devolucoes.id} order by "i"."unidade" limit 1)`,
      unidades: sql<number>`(select count(*) from "itens_devolucao" "i" where "i"."devolucao_id" = ${devolucoes.id})`.mapWith(Number),
    })
    .from(devolucoes)
    .leftJoin(empresas, eq(empresas.id, devolucoes.empresaId))
    .leftJoin(usuarios, eq(usuarios.id, devolucoes.recebidaPor))
    .where(and(eq(devolucoes.id, devolucaoId), devolucaoVisivel));
  return d ? { tipo: 'DEVOLUCAO', ...d } : null;
}
