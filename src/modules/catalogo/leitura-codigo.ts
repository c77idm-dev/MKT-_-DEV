/**
 * (extra) Bipar pelo EAN ou pelo SKU: a coluna `itens_devolucao.ean_lido` guarda o texto lido no campo de bipar e
 * `itens_devolucao.codigo_lido_tipo` diz o que ele é:
 * - nulo ou 'EAN': um EAN (linhas antigas, nulas, valem EAN);
 * - 'SKU': o SKU lido (não é um EAN);
 * - 'DESCONHECIDO': texto que não é só dígitos e não é EAN nem SKU de ninguém (não é um EAN).
 * Quem lê `ean_lido` para uma coisa que supõe EAN (NF, planilhas, busca por EAN) usa SEMPRE estes auxiliares (em SQL:
 * `eanLidoDeVerdadeSql`, em `codigo-lido.ts`). Sem importar banco nem schema: as telas também usam.
 *
 * A Retirada do Full segue a mesma convenção pelo outro lado: `itens_retirada_full.ean_lido` só guarda EAN de verdade
 * (item criado pelo SKU fica com ele nulo; texto desconhecido que não é só dígitos nem chega a virar item).
 */
export type TipoLeitura = 'EAN' | 'SKU' | 'DESCONHECIDO';

export type LeituraGravada = { eanLido: string | null; codigoLidoTipo?: string | null };

export function tipoDaLeitura(i: LeituraGravada): TipoLeitura | null {
  if (i.eanLido === null) return null;
  return i.codigoLidoTipo === 'SKU' || i.codigoLidoTipo === 'DESCONHECIDO' ? i.codigoLidoTipo : 'EAN';
}

/** O EAN lido, ou nulo quando não houve leitura ou o que foi lido não é um EAN. */
export function eanLidoDeVerdade(i: LeituraGravada): string | null {
  return tipoDaLeitura(i) === 'EAN' ? i.eanLido : null;
}

/** O SKU lido, ou nulo quando a leitura não foi pelo SKU. */
export function skuLido(i: LeituraGravada): string | null {
  return tipoDaLeitura(i) === 'SKU' ? i.eanLido : null;
}

/** Só dígitos: a mesma regra com que o EAN é procurado no cadastro. */
export function pareceEan(texto: string): boolean {
  return /^\d+$/.test(texto);
}

export const MENSAGEM_CODIGO_DESCONHECIDO = 'Não achamos este código como EAN nem como SKU.';

/** "EAN lido", "SKU lido" ou "Código lido" (o que não é EAN nem SKU). */
export function rotuloDoCodigoLido(tipo: TipoLeitura | null | undefined): string {
  return tipo === 'SKU' ? 'SKU lido' : tipo === 'DESCONHECIDO' ? 'Código lido' : 'EAN lido';
}
