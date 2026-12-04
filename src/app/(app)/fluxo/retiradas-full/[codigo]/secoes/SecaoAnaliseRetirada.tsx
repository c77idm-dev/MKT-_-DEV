/**
 * (extra, E35) ESQUELETO da Frente 0; dona: Frente B (props congeladas, plano §5 e §9.2).
 *
 * A análise do Gestor da retirada do fluxo 2, no detalhe da retirada e no painel de `/fluxo/analise?codigo=RF-…`: a foto da
 * etiqueta, as 12 fotos de cada item, "Sem defeito", a decisão por item ("Todos para o Estoque Bom/Problema", "Ajustar por
 * item", observação), "Pedir correção" e "Manter a decisão". Botões só para `analisar_devolucoes`; o Fiscal vê sem botões.
 * A Frente A já pode montar esta seção na página; enquanto esqueleto, não mostra nada.
 */
export type PropsSecaoAnaliseRetirada = { retiradaId: string; codigo: string };

export async function SecaoAnaliseRetirada({ retiradaId, codigo }: PropsSecaoAnaliseRetirada) {
  void retiradaId;
  void codigo;
  return null;
}
