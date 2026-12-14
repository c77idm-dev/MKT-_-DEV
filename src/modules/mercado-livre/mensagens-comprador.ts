import { ErroBitbrain } from '@/conectores/marketplace/bitbrain/cliente';
import { logErroML } from '@/conectores/marketplace/mercadolivre/erros';
import type { ConectorMercadoLivre, MensagemCompradorML } from '@/conectores/marketplace/mercadolivre/tipos';

/**
 * (extra, 11/12) "O que o cliente disse": as mensagens do comprador na reclamação, lidas na sincronização (tarefas.ts) e
 * gravadas com a reclamação (reclamacoes_ml.mensagens_comprador). Um dado a mais: nunca derruba a sincronização.
 */

/** A rota do Bitbrain ainda não tem o caminho das mensagens (403 "caminho não permitido"; pedido de 11/12 no contrato). */
export function rotaSemMensagens(erro: unknown): boolean {
  return erro instanceof ErroBitbrain && erro.motivo === 'caminho';
}

/** O aviso da rota sem o caminho vai ao log uma vez por processo: a cada reclamação sincronizada ele se repetiria. */
let avisouRotaSemMensagens = false;

/** (extra, 14/12) O mesmo aviso, uma vez por processo, para o caminho 16 (o chat do pós-venda). */
let avisouRotaSemChat = false;
/**
 * (extra, 14/12) Depois de um 403 da rota sem o caminho 16, o chat não é pedido por PAUSA_CHAT_MS: cada leitura do chat custa
 * também um GET /orders/{id} (o `pack_id`), e enquanto o Bitbrain não libera seria uma chamada a mais por reclamação à toa.
 * Quando o caminho entrar, o chat volta a ser lido em até 1 hora, sem reiniciar nada.
 */
export const PAUSA_CHAT_MS = 60 * 60_000;
let chatRecusadoEm: number | null = null;

/** Só para os testes: volta a avisar no próximo 403 da rota. */
export function reiniciarAvisoRotaSemMensagens(): void {
  avisouRotaSemMensagens = false;
  avisouRotaSemChat = false;
  chatRecusadoEm = null;
}

/**
 * Lê as mensagens do comprador. Qualquer falha devolve null (a gravação mantém as que já havia) e a sincronização segue:
 * - a rota do Bitbrain sem o caminho ("ainda não disponível"): um aviso no log por processo, sem erro;
 * - o resto (recusa do ML, rede, formato): uma linha de erro no log, sem o corpo da resposta (logErroML).
 */
export async function lerMensagensComprador(
  conector: Pick<ConectorMercadoLivre, 'obterMensagensComprador'>,
  reclamacaoId: string,
): Promise<MensagemCompradorML[] | null> {
  try {
    return await conector.obterMensagensComprador(reclamacaoId);
  } catch (erro) {
    if (rotaSemMensagens(erro)) {
      if (!avisouRotaSemMensagens) {
        avisouRotaSemMensagens = true;
        console.warn(
          JSON.stringify({
            nivel: 'aviso',
            origem: 'mercado-livre',
            contexto: 'mensagens do comprador',
            mensagem: 'A rota do Bitbrain ainda não libera as mensagens da reclamação: a conferência mostra só o motivo.',
          }),
        );
      }
      return null;
    }
    logErroML('mensagens do comprador', erro, { reclamacaoId });
    return null;
  }
}

/**
 * (extra, 14/12) Lê o chat do pós-venda do pedido (caminho 16), tolerante como as mensagens: qualquer falha devolve null (a
 * gravação mantém o que já havia). A rota do Bitbrain sem o caminho ("ainda não disponível"): um aviso por processo, sem erro.
 */
export async function lerChatPosVenda(
  conector: Pick<ConectorMercadoLivre, 'obterChatPosVenda'>,
  pedidoId: string,
  agora: number = Date.now(),
): Promise<MensagemCompradorML[] | null> {
  if (chatRecusadoEm !== null && agora - chatRecusadoEm < PAUSA_CHAT_MS) return null;
  try {
    return await conector.obterChatPosVenda(pedidoId);
  } catch (erro) {
    if (rotaSemMensagens(erro)) {
      chatRecusadoEm = agora;
      if (!avisouRotaSemChat) {
        avisouRotaSemChat = true;
        console.warn(
          JSON.stringify({
            nivel: 'aviso',
            origem: 'mercado-livre',
            contexto: 'chat do pós-venda',
            mensagem: 'A rota do Bitbrain ainda não libera o chat do pós-venda (caminho 16): o quadro mostra só a reclamação.',
          }),
        );
      }
      return null;
    }
    logErroML('chat do pós-venda', erro, { pedidoId });
    return null;
  }
}
