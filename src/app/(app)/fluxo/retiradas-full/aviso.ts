/**
 * (extra, pedido do Nathan em 11/12/2026) O aviso da Retirada do Full. Antes dizia "Isto não é devolução", o que confundia:
 * boa parte do que volta numa retirada são devoluções de clientes que tinham ido para o Full. A regra não muda: a retirada
 * continua sem NF, sem lote e sem ML.
 */
export const AVISO_RETIRADA =
  'Retirada do Full: produtos voltando do armazém do Mercado Livre (pode incluir devoluções de clientes). Não tem reclamação nem NF de devolução.';

/** Para o Operador no fluxo novo (E35): bipa, fotografa, (extra, 11/12) grava o Vídeo de Prova de cada item e envia para a Análise do Gestor. */
export const AVISO_RETIRADA_FLUXO_NOVO = `${AVISO_RETIRADA} Bipe os itens, fotografe, grave o vídeo e envie para o Gestor analisar.`;

/** Para quem confere no fluxo antigo: confere e guarda. */
export const AVISO_RETIRADA_FLUXO_ANTIGO = `${AVISO_RETIRADA} Confira os itens e guarde no estoque.`;
