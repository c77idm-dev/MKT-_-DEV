import type { DbOuTx } from '@/db/client';
import { itensRetiradaFull, retiradasFull } from '@/db/schema';
import type { MotivoItem } from '@/modules/devolucoes/dominio';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { empresaPadraoTeste } from './fabricas';

/**
 * Melhoria 4: retirada do Full gravada direto no banco (o estado que a melhoria 3 deixa), sem a foto da etiqueta.
 * Não importe aqui nada que use a fila, o armazenamento ou o conector (o e2e importa este arquivo).
 */
export type ItemRetiradaTeste = { produtoId?: string | null; eanLido?: string | null; descricao?: string | null; quantidade: number; destino?: 'BOM' | 'PROBLEMA' | null; motivo?: MotivoItem | null; observacao?: string | null };

export async function criarRetiradaTeste(
  db: DbOuTx,
  usuario: UsuarioSessao,
  opcoes: { itens: ItemRetiradaTeste[]; concluidaEm?: Date | null; etiqueta?: string; empresaId?: string },
): Promise<{ id: string; codigo: string }> {
  const concluidaEm = opcoes.concluidaEm ?? null;
  const [r] = await db
    .insert(retiradasFull)
    .values({
      codigoEtiqueta: opcoes.etiqueta ?? `FULL-TESTE-${Date.now().toString(36)}`,
      recebidaPor: usuario.id,
      empresaId: opcoes.empresaId ?? (await empresaPadraoTeste(db)),
      recebidaEm: concluidaEm ?? new Date(),
      situacao: concluidaEm ? 'CONFERIDA' : 'ABERTA',
      concluidaEm,
    })
    .returning({ id: retiradasFull.id, codigo: retiradasFull.codigo });
  for (const item of opcoes.itens) {
    await db.insert(itensRetiradaFull).values({
      retiradaId: r.id,
      produtoId: item.produtoId ?? null,
      eanLido: item.eanLido ?? null,
      // O banco exige descrição quando o item não tem produto (0013): o teste que só informa o EAN ganha uma.
      descricao: item.descricao ?? (item.produtoId ? null : `Item ${item.eanLido ?? 'sem EAN'}`),
      quantidade: item.quantidade,
      // (E30) Sem escolha: a retirada Conferida vale Bom (como o backfill da 0020); a Aberta fica "não decidido".
      destino: item.destino === undefined ? (concluidaEm ? 'BOM' : null) : item.destino,
      motivo: item.motivo ?? null,
      observacao: item.observacao ?? null,
    });
  }
  return r;
}
