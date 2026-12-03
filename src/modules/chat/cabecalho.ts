import { and, eq, sql } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { devolucoes, empresas, usuarios } from '@/db/schema';
import { devolucaoVisivel } from '@/modules/apagadas/filtro';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import type { Canal } from '@/modules/devolucoes/dominio';
import { exigirAcessoDevolucaoPorCodigo } from '@/modules/empresas/acesso';
import { ErroEmpresa } from '@/modules/empresas/tipos';

/** (extra, E34, Frente C) O topo da conversa: a devolução ligada (código, produto, canal, empresa, quem recebeu). */
export type CabecalhoConversa = {
  devolucaoId: string;
  codigo: string;
  canal: Canal | null;
  produto: string | null;
  unidades: number;
  empresaId: string | null;
  empresaNome: string | null;
  recebidaPorNome: string | null;
};

/** null = não encontrada (inexistente, apagada ou fora do acesso: a página mostra o mesmo 404). */
export async function cabecalhoDaConversa(db: DbOuTx, usuario: UsuarioSessao, codigo: string): Promise<CabecalhoConversa | null> {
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
  return d ?? null;
}
