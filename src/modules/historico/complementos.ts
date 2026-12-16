import { rotuloSituacaoVenda } from '@/modules/mercado-livre/venda';
import { ehCodigoRetirada } from '@/modules/retiradas/dominio';

/**
 * (extra, emenda E25) Complemento do rótulo de um evento, lido dos dados dele, para o histórico da devolução (tela e
 * dossiê). Os rótulos em `rotulos/` continuam congelados; aqui só entra o que depende dos dados.
 * - "recebida" com `voltouDoArmazemML`: o pacote que o ML mandou de volta do armazém dele chegou na recepção.
 * - (extra, E27) "recebida" com `retiradaFull`: a chegada foi dada pela etiqueta amarela na Retirada do Full (RF-…).
 * - (extra, 08/12) "criada" com `pedidoML`: a devolução nasceu pelo pedido lido no ML, na etiqueta amarela da retirada.
 * - (extra, bipar pelo SKU) "item_conferido" com `codigoUsado: 'SKU'`: a unidade foi lida pelo SKU, não pelo EAN; nos produtos
 *   informados do pacote desconhecido, quantos foram lidos pelo SKU. Evento antigo, sem o campo, vale EAN (nada a dizer).
 * - (extra, E40, Suporte nº 132) o pacote registrado pelo botão "Pacote sem nenhum número" (`semNumero`): sem rastreio,
 *   pedido nem etiqueta; o código DEV é o único número dele.
 */
export function complementoDoEvento(acao: string, dados: Record<string, unknown> | null): string | null {
  if (acao === 'criada') return complementoDaCriadaPeloPedidoML(dados);
  if (acao === 'item_conferido') return dados?.codigoUsado === 'SKU' ? '(lido pelo SKU)' : null;
  if (acao === 'criada_nao_identificada') return complementoDoSemNumero(dados);
  if (acao === 'recebimento_sem_cadastro_produtos_informados') return juntar([complementoDoSemNumero(dados), complementoDosProdutosPeloSku(dados)]);
  if (acao !== 'recebida' || !dados) return null;
  const partes: string[] = [];
  if (dados.voltouDoArmazemML === true) partes.push('(voltou do armazém do ML)');
  if (typeof dados.retiradaFull === 'string' && ehCodigoRetirada(dados.retiradaFull)) partes.push(`(pela Retirada do Full ${dados.retiradaFull})`);
  return partes.length > 0 ? partes.join(' ') : null;
}

function juntar(partes: (string | null)[]): string | null {
  const ditas = partes.filter((p): p is string => p !== null);
  return ditas.length > 0 ? ditas.join(' ') : null;
}

function complementoDoSemNumero(dados: Record<string, unknown> | null): string | null {
  return dados?.semNumero === true ? '(pacote sem nenhum número)' : null;
}

function complementoDosProdutosPeloSku(dados: Record<string, unknown> | null): string | null {
  const lista = dados?.produtos;
  if (!Array.isArray(lista)) return null;
  const n = lista.filter((p) => typeof p === 'object' && p !== null && (p as Record<string, unknown>).codigoUsado === 'SKU').length;
  return n === 0 ? null : `(${n} ${n === 1 ? 'produto lido' : 'produtos lidos'} pelo SKU)`;
}

function complementoDaCriadaPeloPedidoML(dados: Record<string, unknown> | null): string | null {
  const p = dados?.pedidoML;
  if (typeof p !== 'object' || p === null) return null;
  const { pedido, retiradaFull, situacao } = p as Record<string, unknown>;
  if (typeof pedido !== 'string' || typeof retiradaFull !== 'string' || !ehCodigoRetirada(retiradaFull)) return null;
  const venda = typeof situacao === 'string' ? rotuloSituacaoVenda(situacao, null) : null;
  return `(pelo pedido ${pedido} do Mercado Livre, na etiqueta amarela da Retirada do Full ${retiradaFull}${venda ? `; venda: ${venda}` : ''})`;
}
