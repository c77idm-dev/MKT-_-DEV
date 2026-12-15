/** Melhoria 3 (retirada do Full). Chave nova: prefixo retirada_full_. As fotos usam as chaves evidencia_* da conferência. */
export const ROTULOS_RETIRADAS: Record<string, string> = {
  retirada_full_criada: 'Retirada do Full registrada',
  retirada_full_item_incluido: 'Item incluído na retirada',
  retirada_full_quantidade_alterada: 'Quantidade do item alterada',
  retirada_full_item_removido: 'Item removido da retirada',
  retirada_full_concluida: 'Retirada conferida',
  // (extra, E30) O Operador decide Estoque Bom ou Estoque Problema para cada item.
  retirada_full_destino_decidido: 'Destino do item decidido',
  // (extra, E30) Dividir o item em duas linhas (uma por destino) e juntar de volta.
  retirada_full_item_dividido: 'Item da retirada dividido',
  retirada_full_itens_juntados: 'Linhas do item da retirada juntadas',
  // (extra, E35) A retirada no mesmo processo da devolução (fluxo 2): envio, análise do Gestor, edição do Operador, guardar.
  retirada_full_enviada_para_analise: 'Retirada enviada para o Gestor analisar',
  retirada_full_analise_decidida: 'Gestor decidiu o estoque dos itens da retirada',
  retirada_full_analise_decisao_alterada: 'Gestor mudou a decisão da retirada',
  retirada_full_analise_decisao_confirmada: 'Gestor manteve a decisão da retirada depois da edição',
  retirada_full_editada_pelo_operador: 'Operador refez fotos da retirada',
  retirada_full_correcao_pedida: 'Gestor pediu correção da retirada ao Operador',
  retirada_full_guardada: 'Operador guardou a retirada no estoque',
  // (extra, 14/12) O pedido da etiqueta amarela do item (liga o item à reclamação do cliente).
  retirada_full_pedido_ml_alterado: 'Pedido da etiqueta amarela do item',
};
