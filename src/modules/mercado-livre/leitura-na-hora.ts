import { eq } from 'drizzle-orm';
import { logErroML } from '@/conectores/marketplace/mercadolivre/erros';
import type { ConectorMercadoLivre, MensagemCompradorML } from '@/conectores/marketplace/mercadolivre/tipos';
import type { DbOuTx } from '@/db/client';
import { reclamacoesMl } from '@/db/schema';
import { configML } from './config';
import { obterConectorML } from './conector';
import { lerChatPosVenda, rotaSemMensagens } from './mensagens-comprador';
import { reclamacaoDoPedido, type DonoDaReclamacao } from './motivo-cliente';

/**
 * (extra, 14/12) Leitura na hora: quando o Operador ou o Gestor salva o pedido da etiqueta amarela de um item e a reclamação
 * desse pedido ainda não teve as mensagens lidas (nunca lidas, ou lidas no formato antigo, sem a mediação do ML) ou o chat do
 * pós-venda lido, lê só essa reclamação ali mesmo, com no máximo PRAZO_NA_HORA_MS de espera. Passou do prazo ou falhou: a tela
 * segue com o que já está gravado e a busca das antigas (`ml.pedidos-reclamacoes`) lê depois. Nunca lança: salvar o pedido
 * não depende disto.
 */
export const PRAZO_NA_HORA_MS = 8_000;

export type ResultadoNaHora = 'sem_reclamacao' | 'ja_lida' | 'sem_conector' | 'lida' | 'tempo' | 'falhou';

type OpcoesNaHora = {
  agora?: Date;
  prazoMs?: number;
  /** Só os testes: um conector de mentira no lugar do da fábrica. */
  conector?: ConectorMercadoLivre;
};

async function lerMensagens(db: DbOuTx, conector: ConectorMercadoLivre, claimId: string, agora: Date): Promise<boolean> {
  let mensagens: MensagemCompradorML[];
  try {
    mensagens = await conector.obterMensagensComprador(claimId);
  } catch (erro) {
    // A rota sem o caminho 15 é "ainda não disponível": sem linha de erro. O resto vai ao log; a busca das antigas tenta depois.
    if (!rotaSemMensagens(erro)) logErroML('mensagens da reclamação (na hora)', erro, { reclamacaoId: claimId });
    return false;
  }
  await db.update(reclamacoesMl).set({ mensagensComprador: mensagens, mensagensLidasEm: agora }).where(eq(reclamacoesMl.claimId, claimId));
  return true;
}

async function lerChat(db: DbOuTx, conector: ConectorMercadoLivre, claimId: string, pedido: string, agora: Date): Promise<boolean> {
  const chat = await lerChatPosVenda(conector, pedido);
  if (chat === null) return false;
  await db.update(reclamacoesMl).set({ chatPosVenda: chat, chatPosVendaLidoEm: agora }).where(eq(reclamacoesMl.claimId, claimId));
  return true;
}

export async function lerReclamacaoDoPedidoNaHora(db: DbOuTx, pedido: string, dono: DonoDaReclamacao, o: OpcoesNaHora = {}): Promise<ResultadoNaHora> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const reclamacao = await reclamacaoDoPedido(db, pedido, dono);
    if (!reclamacao) return 'sem_reclamacao';
    const faltaMensagens = reclamacao.mensagensLidasEm === null;
    const faltaChat = reclamacao.chatPosVendaLidoEm === null;
    if (!faltaMensagens && !faltaChat) return 'ja_lida';
    if (!o.conector && configML().modo === 'bitbrain' && reclamacao.conta === null) return 'sem_conector';
    const agora = o.agora ?? new Date();
    const trabalho = (async (): Promise<ResultadoNaHora> => {
      const conector = o.conector ?? (await obterConectorML(db, { conta: reclamacao.conta }));
      if (!conector) return 'sem_conector';
      const [mensagens, chat] = await Promise.all([
        faltaMensagens ? lerMensagens(db, conector, reclamacao.claimId, agora) : true,
        faltaChat ? lerChat(db, conector, reclamacao.claimId, pedido, agora) : true,
      ]);
      return mensagens && chat ? 'lida' : 'falhou';
    })().catch((erro: unknown) => {
      logErroML('leitura na hora da reclamação', erro, { reclamacaoId: reclamacao.claimId });
      return 'falhou' as const;
    });
    const tempo = new Promise<ResultadoNaHora>((resolver) => {
      timer = setTimeout(() => resolver('tempo'), o.prazoMs ?? PRAZO_NA_HORA_MS);
    });
    return await Promise.race([trabalho, tempo]);
  } catch (erro) {
    logErroML('leitura na hora da reclamação', erro, { pedidoId: pedido });
    return 'falhou';
  } finally {
    if (timer) clearTimeout(timer);
  }
}
