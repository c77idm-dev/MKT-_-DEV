'use client';

import { enviarMensagemAcao, marcarVistoAcao, resolverConversaAcao } from '@/modules/chat/acoes';
import { ConversaInterna, type AcoesConversa } from './ConversaInterna';

/**
 * (extra, E34, Frente C) Chat interno Operador e Gestor, ligado à devolução (contrato §5). A, B e E montam este
 * componente com estas props. A tela é a de `ConversaInterna` (a mesma da conversa da retirada do Full, E35).
 */
export type PropsConversaDevolucao = { devolucaoId: string; codigo: string; podeResolver: boolean; suporte?: boolean };

const ACOES_DEVOLUCAO: AcoesConversa = { enviar: enviarMensagemAcao, marcarVisto: marcarVistoAcao, resolver: resolverConversaAcao };

export function ConversaDevolucao({ devolucaoId, codigo, podeResolver, suporte }: PropsConversaDevolucao) {
  return <ConversaInterna dono={{ tipo: 'devolucao', id: devolucaoId }} codigo={codigo} podeResolver={podeResolver} acoes={ACOES_DEVOLUCAO} suporte={suporte} />;
}
