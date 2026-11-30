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
};
