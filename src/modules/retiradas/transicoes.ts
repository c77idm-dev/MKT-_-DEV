import type { Perfil } from '@/modules/auth/perfis';
import type { SituacaoRetirada } from './dominio';
import { ErroRetirada } from './erros';

/**
 * (extra, E35) Tabela das transições da retirada do Full (plano §2). Qualquer mudança de situação fora dela é recusada no
 * servidor. A tabela não sabe o fluxo: quem chama confere `fluxo_versao` (v1: ABERTA → CONFERIDA no "Concluir"; v2: envio,
 * análise, "Guardei"; v2 sem item e com chegadas da etiqueta amarela também conclui direto, D19).
 */
export type RegraTransicaoRetirada = { de: SituacaoRetirada; para: SituacaoRetirada; atores: readonly Perfil[] };
export type PedidoTransicaoRetirada = { de: SituacaoRetirada; para: SituacaoRetirada; ator: Perfil };

/** Onde a spec diz "Operador", o Gestor também pode (spec §6.9). */
const QUEM_OPERA: readonly Perfil[] = ['OPERADOR', 'GESTOR'];

export const REGRAS_TRANSICAO_RETIRADA: readonly RegraTransicaoRetirada[] = [
  // v2: "Enviar para o Gestor analisar".
  { de: 'ABERTA', para: 'AGUARDANDO_ANALISE', atores: QUEM_OPERA },
  // v2: o Gestor decide por item.
  { de: 'AGUARDANDO_ANALISE', para: 'AGUARDANDO_GUARDAR', atores: ['GESTOR'] },
  // v2: "Pedir correção" (D9).
  { de: 'AGUARDANDO_ANALISE', para: 'ABERTA', atores: ['GESTOR'] },
  // v2: "Guardei" com foto.
  { de: 'AGUARDANDO_GUARDAR', para: 'CONFERIDA', atores: QUEM_OPERA },
  // v1: "Concluir retirada"; v2: só sem item e com chegadas da etiqueta amarela (D19).
  { de: 'ABERTA', para: 'CONFERIDA', atores: QUEM_OPERA },
  // Corrigir › Reabrir (Gestor): dos estados novos (v2) e da Conferida (os dois fluxos, E29).
  { de: 'AGUARDANDO_GUARDAR', para: 'ABERTA', atores: ['GESTOR'] },
  { de: 'CONFERIDA', para: 'ABERTA', atores: ['GESTOR'] },
];

export function podeTransitarRetirada(p: PedidoTransicaoRetirada): boolean {
  return REGRAS_TRANSICAO_RETIRADA.some((r) => r.de === p.de && r.para === p.para && r.atores.includes(p.ator));
}

/** Chamada antes de toda gravação de situação da retirada. A recusa sai em português, pronta para a tela. */
export function exigirTransicaoRetirada(p: PedidoTransicaoRetirada, mensagem: string): void {
  if (!podeTransitarRetirada(p)) throw new ErroRetirada(mensagem);
}
