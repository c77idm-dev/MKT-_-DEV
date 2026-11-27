import { ehCodigoRetirada } from '@/modules/retiradas/dominio';
import { normalizarRastreio } from './rastreio';

/**
 * (extra, revisão da E29) Os códigos do próprio sistema: DEV-… (devolução) e RF-… (Retirada do Full). Eles aparecem na
 * tela (cartão verde, fila da Bancada), mas não estão na etiqueta do pacote. Digitados no "Código de Rastreamento", não
 * são um pacote desconhecido: nunca levam a "De onde veio este pacote?", nem viram Retirada do Full ou não identificada.
 */
export type CodigoInterno = { tipo: 'DEV' | 'RF'; codigo: string };

export function codigoInterno(texto: string): CodigoInterno | null {
  const codigo = normalizarRastreio(texto);
  if (/^DEV-\d{6,}$/.test(codigo)) return { tipo: 'DEV', codigo };
  if (ehCodigoRetirada(codigo)) return { tipo: 'RF', codigo };
  return null;
}

/** A recusa no servidor (o formulário escondido pode ser enviado sem passar pela tela). */
export const MENSAGEM_CODIGO_INTERNO =
  'Este é um código do sistema (DEV-… ou RF-…), não da etiqueta do pacote: leia o rastreio ou o número do pedido da etiqueta.';
