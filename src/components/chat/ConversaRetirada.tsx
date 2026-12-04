'use client';

/**
 * (extra, E35) ESQUELETO da Frente 0; dona: Frente C (props congeladas, plano §7 e §11.4).
 *
 * O chat Operador e Gestor da retirada do Full (D13), com as mesmas regras e o mesmo componente interno de
 * `ConversaDevolucao`: Operador e Gestor escrevem, o Fiscal só lê, foto opcional, "visto", resolver/reabrir
 * (`podeResolver`). A Frente A já pode montar este componente na página da retirada; enquanto esqueleto, não mostra nada.
 */
export type PropsConversaRetirada = { retiradaId: string; codigo: string; podeResolver: boolean };

export function ConversaRetirada({ retiradaId, codigo, podeResolver }: PropsConversaRetirada) {
  void retiradaId;
  void codigo;
  void podeResolver;
  return null;
}
