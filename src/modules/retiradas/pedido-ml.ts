import { eq } from 'drizzle-orm';
import { logErroML } from '@/conectores/marketplace/mercadolivre/erros';
import type { VendaML } from '@/conectores/marketplace/mercadolivre/tipos';
import type { DbOuTx } from '@/db/client';
import { empresas } from '@/db/schema';
import { validarNovaDevolucao, type DadosNovaDevolucao } from '@/modules/devolucoes/criar';
import { pedidosDoCodigo } from '@/modules/devolucoes/etiqueta-ml';
import { obterConectorML } from '@/modules/mercado-livre/conector';
import { ErroRetirada } from './erros';

/**
 * (extra, 08/12) Etiqueta amarela pelo pedido do ML: o pacote da devolução que ainda não está no sistema. A sincronização só
 * traz as reclamações de 30 dias antes da integração e não cria as já encerradas no ML, e o pacote da etiqueta amarela volta
 * do Full meses depois da venda. Aqui o pedido é lido no ML, só na conta da empresa da retirada (nunca em outra).
 */

/**
 * O tempo máximo da leitura: a tela espera a resposta. O cliente do ML tenta de novo no 429 (o do Bitbrain espera até 60 s
 * por tentativa); passado este prazo, a resposta é "o Mercado Livre não respondeu agora".
 */
export const PRAZO_LEITURA_PEDIDO_ML_MS = 25_000;

export type LeituraPedidoML =
  /** A empresa não tem conta do ML (ou não há conector): a resposta continua "nenhuma devolução". */
  | { tipo: 'sem_conta' }
  | { tipo: 'achado'; venda: VendaML; empresa: string }
  /** O ML recusou o pedido (403 not_owned_order, 404...): não é desta conta. */
  | { tipo: 'fora_da_conta'; empresa: string }
  /** 429, 5xx, rede ou o prazo: nada a afirmar sobre o pedido. */
  | { tipo: 'indisponivel' };

/** O pedido inteiro do ML: a etiqueta corta o 2 do começo do pedido de 16 dígitos ("000018…" é o pedido "2000018…"). */
export function pedidoInteiroDoCodigo(codigo: string): string {
  return pedidosDoCodigo(codigo).at(-1) ?? codigo;
}

function comPrazo<T>(promessa: Promise<T>, ms: number): Promise<T> {
  let relogio: ReturnType<typeof setTimeout> | undefined;
  const prazo = new Promise<never>((_, rejeitar) => {
    relogio = setTimeout(() => rejeitar(new Error(`o Mercado Livre não respondeu em ${ms} ms`)), ms);
  });
  return Promise.race([promessa, prazo]).finally(() => clearTimeout(relogio));
}

/** Lê o pedido no ML pela conta da empresa (`empresas.conta_bitbrain`). Fora do banco: nunca dentro de uma transação. */
export async function lerPedidoNoML(db: DbOuTx, empresaId: string, codigo: string, prazoMs = PRAZO_LEITURA_PEDIDO_ML_MS): Promise<LeituraPedidoML> {
  const [empresa] = await db.select({ nome: empresas.nome, conta: empresas.contaBitbrain }).from(empresas).where(eq(empresas.id, empresaId));
  if (!empresa?.conta) return { tipo: 'sem_conta' };
  const pedido = pedidoInteiroDoCodigo(codigo);
  try {
    const conector = await obterConectorML(db, { conta: empresa.conta });
    if (!conector) return { tipo: 'sem_conta' };
    const venda = await comPrazo(conector.obterVenda(pedido), prazoMs);
    return venda ? { tipo: 'achado', venda, empresa: empresa.nome } : { tipo: 'fora_da_conta', empresa: empresa.nome };
  } catch (erro) {
    logErroML('pedido da etiqueta amarela', erro, { conta: empresa.conta });
    return { tipo: 'indisponivel' };
  }
}

/**
 * Os dados da devolução a criar, só com o que o ML disse (nunca com o que veio da tela): canal Mercado Livre, o pedido do ML
 * e as linhas com SKU (a quantidade do pedido; o SKU normalizado como no "Nova devolução"). Linha sem SKU fica de fora;
 * nenhuma com SKU, recusa.
 */
export function dadosDaDevolucaoDoPedido(venda: VendaML): DadosNovaDevolucao {
  const comSku = venda.itens.filter((i) => (i.sku ?? '').trim() !== '');
  if (comSku.length === 0) {
    throw new ErroRetirada(
      `O pedido ${venda.pedidoId} no Mercado Livre não tem o SKU dos itens: não dá para criar a devolução por aqui. Separe o pacote e avise o Gestor.`,
    );
  }
  const { dados, erros } = validarNovaDevolucao({
    canal: 'MERCADO_LIVRE',
    pedido: venda.pedidoId,
    itens: comSku.map((i) => ({ sku: i.sku ?? '', quantidade: i.quantidade ?? 1 })),
  });
  if (!dados) throw new ErroRetirada(`Não dá para criar a devolução do pedido ${venda.pedidoId}: ${erros.join('; ')}. Separe o pacote e avise o Gestor.`);
  return dados;
}
