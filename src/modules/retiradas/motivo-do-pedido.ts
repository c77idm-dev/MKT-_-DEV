import { and, eq, isNotNull } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { empresas, itensRetiradaFull, retiradasFull } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { exigirAcessoRetirada } from '@/modules/empresas/acesso';
import { motivosDosPedidos, type MotivoDoCliente } from '@/modules/mercado-livre/motivo-cliente';
import { buscaDosPedidosEmAndamento } from '@/modules/mercado-livre/pedidos-reclamacoes';

/**
 * (extra, 14/12) "Motivo do cliente" no item da Retirada do Full: o item com o pedido da etiqueta amarela mostra a reclamação
 * do cliente desse pedido (o motivo e o que ele disse), como o quadro da conferência. Só reclamação da empresa da retirada
 * (a conta do ML dela; sem conta, a devolução ligada à reclamação na mesma empresa).
 */
export type MotivoDoItem =
  | { tipo: 'achado'; pedido: string; motivo: MotivoDoCliente }
  /**
   * Nenhuma reclamação deste pedido na empresa. `buscando`: a busca do pedido das reclamações antigas ainda não terminou para
   * a conta da empresa (a reclamação pode aparecer depois).
   */
  | { tipo: 'nao_achado'; pedido: string; buscando: boolean };

/** Os itens com pedido, pelo id do item. Confere o acesso à retirada (fora dele, ErroEmpresa, como a tela já trata). */
export async function motivosDosItensDaRetirada(db: DbOuTx, usuario: UsuarioSessao, retiradaId: string): Promise<Record<string, MotivoDoItem>> {
  await exigirAcessoRetirada(db, usuario, retiradaId);
  const itens = await db
    .select({ id: itensRetiradaFull.id, pedido: itensRetiradaFull.pedidoMl })
    .from(itensRetiradaFull)
    .where(and(eq(itensRetiradaFull.retiradaId, retiradaId), isNotNull(itensRetiradaFull.pedidoMl)));
  const resultado: Record<string, MotivoDoItem> = {};
  if (itens.length === 0) return resultado;
  const [dono] = await db
    .select({ empresaId: retiradasFull.empresaId, conta: empresas.contaBitbrain })
    .from(retiradasFull)
    .leftJoin(empresas, eq(empresas.id, retiradasFull.empresaId))
    .where(eq(retiradasFull.id, retiradaId));
  const conta = dono?.conta ?? null;
  const achados = await motivosDosPedidos(
    db,
    itens.map((i) => i.pedido ?? ''),
    { conta, empresaId: dono?.empresaId ?? null },
  );
  let buscando: boolean | null = null;
  for (const i of itens) {
    if (!i.pedido) continue;
    const motivo = achados.get(i.pedido);
    if (motivo) {
      resultado[i.id] = { tipo: 'achado', pedido: i.pedido, motivo };
      continue;
    }
    // Uma vez só por retirada (todos os itens são da mesma empresa).
    buscando ??= await buscaDosPedidosEmAndamento(db, conta);
    resultado[i.id] = { tipo: 'nao_achado', pedido: i.pedido, buscando };
  }
  return resultado;
}

/** A conta do ML da empresa da retirada (null sem conta ou no balde): quem adianta a busca das antigas pela tela. */
export async function contaDaRetirada(db: DbOuTx, usuario: UsuarioSessao, retiradaId: string): Promise<string | null> {
  await exigirAcessoRetirada(db, usuario, retiradaId);
  const [r] = await db
    .select({ conta: empresas.contaBitbrain })
    .from(retiradasFull)
    .leftJoin(empresas, eq(empresas.id, retiradasFull.empresaId))
    .where(eq(retiradasFull.id, retiradaId));
  return r?.conta ?? null;
}
