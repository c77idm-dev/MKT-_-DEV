'use server';

import { revalidatePath } from 'next/cache';
import { obterDb } from '@/db';
import { exigirPermissao } from '@/modules/auth/servidor';
import { ErroChat, lerDepois, LIMITE_TEXTO_MENSAGEM, type SituacaoConversa } from './dominio';
import { enviarMensagem, marcarVisto, resolverConversa } from './mensagens';

/**
 * (extra, E34, Frente C) Ações da conversa (POST). A permissão vem antes de ler qualquer argumento; a empresa é a da
 * própria devolução, conferida no módulo (o cookie da empresa ativa nunca decide). Erros de regra voltam como texto para a
 * tela, que mantém o rascunho digitado.
 */
export type ResultadoChat = { ok: true; situacao?: SituacaoConversa } | { ok: false; mensagem: string };

const CAMINHO_CAIXA = '/fluxo/mensagens';

async function comErroDeRegra(corpo: () => Promise<ResultadoChat>): Promise<ResultadoChat> {
  try {
    return await corpo();
  } catch (erro) {
    if (erro instanceof ErroChat) return { ok: false, mensagem: erro.message };
    throw erro;
  }
}

export async function enviarMensagemAcao(devolucaoId: string, texto: string | null, evidenciaId: string | null): Promise<ResultadoChat> {
  const usuario = await exigirPermissao('conversar_devolucoes');
  const bruto = typeof texto === 'string' ? texto : null;
  // Corta o absurdo antes de qualquer trabalho (a regra fina dos 2000 é do módulo).
  if (bruto && bruto.length > LIMITE_TEXTO_MENSAGEM * 4) {
    return { ok: false, mensagem: `A mensagem passou de ${LIMITE_TEXTO_MENSAGEM} caracteres. Divida em mais de uma.` };
  }
  return comErroDeRegra(async () => {
    const r = await enviarMensagem(
      obterDb(),
      { devolucaoId: String(devolucaoId), texto: bruto, evidenciaId: typeof evidenciaId === 'string' ? evidenciaId : null },
      usuario,
    );
    revalidatePath(CAMINHO_CAIXA);
    return { ok: true, situacao: r.situacao };
  });
}

export async function marcarVistoAcao(devolucaoId: string): Promise<ResultadoChat> {
  const usuario = await exigirPermissao('conversar_devolucoes');
  return comErroDeRegra(async () => {
    await marcarVisto(obterDb(), usuario, String(devolucaoId));
    return { ok: true };
  });
}

export async function resolverConversaAcao(devolucaoId: string, ultimaMensagemEm: string | null): Promise<ResultadoChat> {
  const usuario = await exigirPermissao('resolver_conversa');
  const vista = lerDepois(typeof ultimaMensagemEm === 'string' ? ultimaMensagemEm : null, new Date());
  if (vista === 'invalido') return { ok: false, mensagem: 'Atualize a conversa e tente de novo.' };
  return comErroDeRegra(async () => {
    await resolverConversa(obterDb(), { devolucaoId: String(devolucaoId), ultimaMensagemEm: vista }, usuario);
    revalidatePath(CAMINHO_CAIXA);
    return { ok: true, situacao: 'RESOLVIDA' };
  });
}
