/**
 * (extra, E35) Como a lista do que falta chama o item da retirada (no celular e no servidor, o mesmo texto): a posição na lista
 * e o SKU do cadastro, ou a descrição do item sem cadastro. Ex.: "Item 2 (SKU 123)", "Item 1 (Fone sem caixa)".
 */
export function rotuloDoItemRetirada(posicao: number, item: { sku: string | null; descricao: string }): string {
  const nome = item.sku ? `SKU ${item.sku}` : item.descricao.trim() || 'sem descrição';
  return `Item ${posicao} (${nome})`;
}
