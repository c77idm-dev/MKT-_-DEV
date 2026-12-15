import type { Db } from '@/db/client';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { exigirGestor, travar } from './correcoes';
import { FLUXO_RETIRADA_E35 } from './dominio';
import { ErroRetirada } from './erros';
import { gravarPedidoDoItem, lerPedidoInformado } from './retiradas';

/**
 * (extra, 14/12) O Gestor informa, troca ou tira o pedido da etiqueta amarela de um item da Retirada do Full em qualquer
 * situação (Aberta, Aguardando análise, Aguardando guardar, Conferida), como o "Mudar de empresa" (`mudar-empresa.ts`).
 * Origem: a RF-000013 já estava decidida (Aguardando guardar) quando o campo do Operador chegou, e o item ficou sem o pedido.
 *
 * - Só o Gestor (`administrar`); sem motivo: o histórico guarda o antes, o depois, a situação e quem mudou.
 * - Mesma validação do Operador (`lerPedidoInformado`): só o ID do pedido (2000 + 12 dígitos), o triage é recusado.
 * - Só o fluxo novo (o antigo não tem o campo). Recusa a apagada (restaure antes). Fora da empresa: "não encontrada" (`travar`).
 * - Não mexe na decisão, nas fotos nem no `dados_versao`: o pedido só mostra o que o cliente reclamou.
 */
export async function corrigirPedidoDoItem(
  db: Db,
  p: { retiradaId: string; itemId: string; pedido: string | null },
  usuario: UsuarioSessao,
  agora: Date = new Date(),
): Promise<boolean> {
  exigirGestor(usuario, 'Só o Gestor muda o pedido do item depois que a retirada sai de Aberta.');
  const pedido = lerPedidoInformado(p.pedido);
  return db.transaction(async (tx) => {
    const r = await travar(tx, p.retiradaId, usuario, { incluirApagada: true });
    if (r.apagadaEm) throw new ErroRetirada('Esta retirada está apagada: restaure-a antes de mudar o pedido do item.');
    if (r.fluxoVersao !== FLUXO_RETIRADA_E35) throw new ErroRetirada('O pedido da etiqueta amarela do item é só do fluxo novo da retirada.');
    return gravarPedidoDoItem(tx, { retiradaId: r.id, itemId: p.itemId, pedido }, usuario, agora, { situacao: r.situacao });
  });
}
