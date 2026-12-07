import type { CartaoRetiradaFila } from './fila';

/**
 * (extra, E35, D12) O cartão da fila é de uma retirada do Full? Fica fora de `fila.ts` (que importa o banco) porque a
 * Bancada do navegador usa: importar de `fila.ts` levava o banco, o schema e o zod ao pacote do navegador e o teste do zod
 * (`Function("")`) violava a CSP (integração da E35).
 */
export function ehCartaoRetirada(c: object): c is CartaoRetiradaFila {
  return (c as { tipo?: unknown }).tipo === 'RETIRADA';
}
