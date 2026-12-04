/**
 * (extra, E35) ESQUELETO da Frente 0; dona: Frente B (props congeladas, plano §8.2).
 *
 * "Histórico desta retirada": a linha do tempo (`linhaDoTempoRetirada`, componente `LinhaDoTempo` reaproveitado), com a visão
 * do Gestor/Fiscal (tudo) e a do Operador (só se participou, lista branca). Substitui a lista simples de eventos da página
 * da retirada. A Frente A já pode montar esta seção na página; enquanto esqueleto, não mostra nada.
 */
export type PropsSecaoLinhaDoTempoRetirada = { retiradaId: string; codigo: string };

export async function SecaoLinhaDoTempoRetirada({ retiradaId, codigo }: PropsSecaoLinhaDoTempoRetirada) {
  void retiradaId;
  void codigo;
  return null;
}
