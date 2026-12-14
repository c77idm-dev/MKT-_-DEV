import { and, eq, isNotNull } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { empresas, itensRetiradaFull, retiradasFull } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { exigirAcessoRetirada } from '@/modules/empresas/acesso';
import { motivosDosPedidos, type MotivoDoCliente } from '@/modules/mercado-livre/motivo-cliente';
import { lerReclamacaoDoPedidoNaHora, type ResultadoNaHora } from '@/modules/mercado-livre/leitura-na-hora';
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

/**
 * (extra, 14/12) Depois de salvar o pedido do item: lê na hora as mensagens (com a mediação do ML) e o chat do pós-venda da
 * reclamação desse pedido, se ainda faltam (ver leitura-na-hora.ts). Nunca lança e espera no máximo ~8 s; o que não deu fica
 * para a busca das antigas.
 */
export async function lerReclamacaoDoItemNaHora(db: DbOuTx, usuario: UsuarioSessao, retiradaId: string, itemId: string): Promise<ResultadoNaHora> {
  try {
    await exigirAcessoRetirada(db, usuario, retiradaId);
    const [i] = await db
      .select({ pedido: itensRetiradaFull.pedidoMl, empresaId: retiradasFull.empresaId, conta: empresas.contaBitbrain })
      .from(itensRetiradaFull)
      .innerJoin(retiradasFull, eq(retiradasFull.id, itensRetiradaFull.retiradaId))
      .leftJoin(empresas, eq(empresas.id, retiradasFull.empresaId))
      .where(and(eq(itensRetiradaFull.id, itemId), eq(itensRetiradaFull.retiradaId, retiradaId)));
    if (!i?.pedido) return 'sem_reclamacao';
    return await lerReclamacaoDoPedidoNaHora(db, i.pedido, { conta: i.conta ?? null, empresaId: i.empresaId ?? null });
  } catch (erro) {
    console.error(JSON.stringify({ nivel: 'erro', origem: 'retirada', contexto: 'leitura na hora da reclamação', mensagem: erro instanceof Error ? erro.message : String(erro) }));
    return 'falhou';
  }
}
