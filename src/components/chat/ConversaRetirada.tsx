'use client';

import { enviarMensagemRetiradaAcao, marcarVistoRetiradaAcao, resolverConversaRetiradaAcao } from '@/modules/chat/acoes';
import { ConversaInterna, type AcoesConversa } from './ConversaInterna';

/**
 * (extra, E35, Frente C) O chat Operador e Gestor da retirada do Full (plano D13, §7), com as mesmas regras e o mesmo
 * componente interno de `ConversaDevolucao`: Operador e Gestor escrevem, o Fiscal só lê, foto opcional, "visto",
 * resolver/reabrir (`podeResolver`). Props congeladas pela Frente 0; a página da retirada (Frente A) o monta.
 */
export type PropsConversaRetirada = { retiradaId: string; codigo: string; podeResolver: boolean; suporte?: boolean };

const ACOES_RETIRADA: AcoesConversa = { enviar: enviarMensagemRetiradaAcao, marcarVisto: marcarVistoRetiradaAcao, resolver: resolverConversaRetiradaAcao };

export function ConversaRetirada({ retiradaId, codigo, podeResolver, suporte }: PropsConversaRetirada) {
  return <ConversaInterna dono={{ tipo: 'retirada', id: retiradaId }} codigo={codigo} podeResolver={podeResolver} acoes={ACOES_RETIRADA} suporte={suporte} />;
}
