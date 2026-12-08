import { rotuloSituacaoVenda } from '@/modules/mercado-livre/venda';
import { ehCodigoRetirada } from '@/modules/retiradas/dominio';

/**
 * (extra, emenda E25) Complemento do rótulo de um evento, lido dos dados dele, para o histórico da devolução (tela e
 * dossiê). Os rótulos em `rotulos/` continuam congelados; aqui só entra o que depende dos dados.
 * - "recebida" com `voltouDoArmazemML`: o pacote que o ML mandou de volta do armazém dele chegou na recepção.
 * - (extra, E27) "recebida" com `retiradaFull`: a chegada foi dada pela etiqueta amarela na Retirada do Full (RF-…).
 * - (extra, 08/12) "criada" com `pedidoML`: a devolução nasceu pelo pedido lido no ML, na etiqueta amarela da retirada.
 */
export function complementoDoEvento(acao: string, dados: Record<string, unknown> | null): string | null {
  if (acao === 'criada') return complementoDaCriadaPeloPedidoML(dados);
  if (acao !== 'recebida' || !dados) return null;
  const partes: string[] = [];
  if (dados.voltouDoArmazemML === true) partes.push('(voltou do armazém do ML)');
  if (typeof dados.retiradaFull === 'string' && ehCodigoRetirada(dados.retiradaFull)) partes.push(`(pela Retirada do Full ${dados.retiradaFull})`);
  return partes.length > 0 ? partes.join(' ') : null;
}

function complementoDaCriadaPeloPedidoML(dados: Record<string, unknown> | null): string | null {
  const p = dados?.pedidoML;
  if (typeof p !== 'object' || p === null) return null;
  const { pedido, retiradaFull, situacao } = p as Record<string, unknown>;
  if (typeof pedido !== 'string' || typeof retiradaFull !== 'string' || !ehCodigoRetirada(retiradaFull)) return null;
  const venda = typeof situacao === 'string' ? rotuloSituacaoVenda(situacao, null) : null;
  return `(pelo pedido ${pedido} do Mercado Livre, na etiqueta amarela da Retirada do Full ${retiradaFull}${venda ? `; venda: ${venda}` : ''})`;
}
