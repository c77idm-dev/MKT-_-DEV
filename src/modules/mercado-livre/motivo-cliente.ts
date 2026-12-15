import { and, desc, eq, inArray, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { MensagemCompradorML } from '@/conectores/marketplace/mercadolivre/tipos';
import type { DbOuTx } from '@/db/client';
import { devolucoes, motivosReclamacaoMl, reclamacoesMl } from '@/db/schema';

/**
 * (extra, 11/12) O quadro "Motivo do cliente" da conferência: o defeito que o cliente relatou, para o Operador testar o que
 * ele reclamou. Sem nome, telefone, endereço nem anexos: só os textos.
 */
export type MotivoDoCliente = {
  /** Texto do motivo da reclamação do ML (o código, sem o texto no cache); null sem reclamação gravada ou sem motivo. */
  motivoReclamacao: string | null;
  /** `devolucoes.motivo_cliente` (manual, da planilha ou do ML) só quando diz outra coisa que o motivo da reclamação. */
  motivoAnotado: string | null;
  /**
   * As mensagens da reclamação, da mais antiga para a mais nova, com quem escreveu: o comprador ou (extra, 14/12) a mediação
   * do ML (a primeira repete a queixa do comprador). A linha gravada antes do papel é do comprador. Vazio sem mensagens.
   */
  mensagens: MensagemCompradorML[];
  /** (extra, 14/12) O que o comprador escreveu no chat do pós-venda do pedido (caminho 16), da mais antiga para a mais nova. */
  chatPosVenda: MensagemCompradorML[];
};

/** Compara sem diferença de maiúsculas, espaços repetidos e ponto final ("Comprador se arrependeu." = "comprador se arrependeu"). */
function normalizar(texto: string): string {
  return texto.trim().replace(/\s+/g, ' ').replace(/[.!]+$/, '').toLocaleLowerCase('pt-BR');
}

/** As mensagens com texto; sem papel (gravadas antes de 14/12, só do comprador) contam como do comprador. */
function comPapel(lista: MensagemCompradorML[] | null | undefined): MensagemCompradorML[] {
  return (lista ?? [])
    .filter((m) => typeof m?.texto === 'string' && m.texto.trim() !== '')
    .map((m) => ({ texto: m.texto, enviadaEm: m.enviadaEm ?? null, papel: m.papel === 'mediador' ? 'mediador' : 'comprador' }));
}

/** O fim do trecho do motivo na 1ª mensagem da mediação: "Número da reclamação: 5605034619" (com ou sem o negrito `**`). */
const FIM_DO_MOTIVO = /N[úu]mero da reclama[çc][ãa]o:?\s*(?:\*\*)?\s*\d+(?:\*\*)?/i;

/**
 * (extra, 15/12; pedido do usuário "deve aparecer só esse pedaço para o motivo") Da mediação do ML fica só a 1ª mensagem,
 * cortada logo depois do "Número da reclamação: …": é ela que repete a queixa do comprador. O resto (soluções, prazos, a
 * conversa com o vendedor) sai do quadro. Sem o "Número da reclamação" no texto, a 1ª mensagem fica inteira. As mensagens do
 * comprador não mudam. Só no quadro: o que está gravado não muda.
 */
function soOMotivoDaMediacao(lista: MensagemCompradorML[]): MensagemCompradorML[] {
  let jaTemMediacao = false;
  return lista.flatMap((m) => {
    if (m.papel !== 'mediador') return [m];
    if (jaTemMediacao) return [];
    jaTemMediacao = true;
    const fim = FIM_DO_MOTIVO.exec(m.texto);
    return [fim ? { ...m, texto: m.texto.slice(0, fim.index + fim[0].length).trimEnd() } : m];
  });
}

/** Função pura: monta o quadro a partir do que está gravado. */
export function montarMotivoDoCliente(p: {
  motivoReclamacao: string | null;
  motivoCliente: string | null;
  mensagens: MensagemCompradorML[] | null;
  chatPosVenda?: MensagemCompradorML[] | null;
}): MotivoDoCliente {
  const motivoReclamacao = p.motivoReclamacao?.trim() || null;
  const anotado = p.motivoCliente?.trim() || null;
  const diferente = anotado !== null && (motivoReclamacao === null || normalizar(anotado) !== normalizar(motivoReclamacao));
  return {
    motivoReclamacao,
    motivoAnotado: diferente ? anotado : null,
    mensagens: soOMotivoDaMediacao(comPapel(p.mensagens)),
    chatPosVenda: comPapel(p.chatPosVenda).map((m) => ({ ...m, papel: 'comprador' as const })),
  };
}

/** O que o quadro lê da reclamação: o texto do motivo (o código, sem o texto no cache) e as mensagens do comprador. */
const DA_RECLAMACAO = {
  motivo: sql<string | null>`coalesce(${motivosReclamacaoMl.nome}, ${reclamacoesMl.motivoId})`,
  mensagens: reclamacoesMl.mensagensComprador,
  chatPosVenda: reclamacoesMl.chatPosVenda,
};

/** A mais recente primeiro (a mesma ordem para a devolução e para o pedido). */
const MAIS_RECENTE = [sql`${reclamacoesMl.atualizadaNoMlEm} desc nulls last`, desc(reclamacoesMl.sincronizadaEm), desc(reclamacoesMl.claimId)];

/** O quadro de uma devolução (a reclamação mais recente, como a ficha da venda). Quem chama já conferiu o acesso. */
export async function motivoDoCliente(db: DbOuTx, devolucaoId: string): Promise<MotivoDoCliente> {
  const [d] = await db.select({ motivoCliente: devolucoes.motivoCliente }).from(devolucoes).where(eq(devolucoes.id, devolucaoId));
  const [r] = await db
    .select(DA_RECLAMACAO)
    .from(reclamacoesMl)
    .leftJoin(motivosReclamacaoMl, eq(motivosReclamacaoMl.id, reclamacoesMl.motivoId))
    .where(eq(reclamacoesMl.devolucaoId, devolucaoId))
    .orderBy(desc(reclamacoesMl.sincronizadaEm))
    .limit(1);
  return montarMotivoDoCliente({
    motivoReclamacao: r?.motivo ?? null,
    motivoCliente: d?.motivoCliente ?? null,
    mensagens: r?.mensagens ?? null,
    chatPosVenda: r?.chatPosVenda ?? null,
  });
}

/**
 * (extra, 14/12) De quem é a reclamação: a conta do ML da empresa (`empresas.conta_bitbrain`) ou, para a reclamação sem conta
 * (modo api, linhas antigas), a empresa da devolução ligada a ela. Fora disso a reclamação não aparece.
 */
export type DonoDaReclamacao = { conta: string | null; empresaId: string | null };

/** Com `devolucoes` ligada pela `devolucao_id` da reclamação (left join). */
function daEmpresa(dono: DonoDaReclamacao): SQL {
  const pelaDevolucao = dono.empresaId ? and(isNull(reclamacoesMl.conta), eq(devolucoes.empresaId, dono.empresaId)) : undefined;
  return or(dono.conta ? eq(reclamacoesMl.conta, dono.conta) : undefined, pelaDevolucao) ?? sql`false`;
}

/**
 * (extra, 14/12) O quadro "Motivo do cliente" pelo pedido do ML (o item da Retirada do Full com o pedido da etiqueta amarela):
 * para cada pedido, a reclamação mais recente da empresa (`dono`), com o "Motivo do cliente" anotado na devolução ligada a
 * ela, quando houver. O pedido sem reclamação achada fica de fora do mapa. Quem chama já conferiu o acesso.
 */
export async function motivosDosPedidos(db: DbOuTx, pedidos: readonly string[], dono: DonoDaReclamacao): Promise<Map<string, MotivoDoCliente>> {
  const unicos = [...new Set(pedidos)];
  const achados = new Map<string, MotivoDoCliente>();
  if (unicos.length === 0 || (!dono.conta && !dono.empresaId)) return achados;
  const linhas = await db
    .select({ ...DA_RECLAMACAO, pedido: reclamacoesMl.pedidoId, motivoCliente: devolucoes.motivoCliente })
    .from(reclamacoesMl)
    .leftJoin(motivosReclamacaoMl, eq(motivosReclamacaoMl.id, reclamacoesMl.motivoId))
    .leftJoin(devolucoes, eq(devolucoes.id, reclamacoesMl.devolucaoId))
    .where(and(inArray(reclamacoesMl.pedidoId, unicos), daEmpresa(dono)))
    .orderBy(...MAIS_RECENTE);
  for (const l of linhas) {
    if (!l.pedido || achados.has(l.pedido)) continue;
    achados.set(
      l.pedido,
      montarMotivoDoCliente({ motivoReclamacao: l.motivo, motivoCliente: l.motivoCliente, mensagens: l.mensagens, chatPosVenda: l.chatPosVenda }),
    );
  }
  return achados;
}

/** (extra, 14/12) A reclamação que o quadro mostra para o pedido (a mais recente da empresa), com o que ainda falta ler. */
export type ReclamacaoDoPedido = {
  claimId: string;
  conta: string | null;
  mensagensLidasEm: Date | null;
  chatPosVendaLidoEm: Date | null;
};

export async function reclamacaoDoPedido(db: DbOuTx, pedido: string, dono: DonoDaReclamacao): Promise<ReclamacaoDoPedido | null> {
  if (!pedido || (!dono.conta && !dono.empresaId)) return null;
  const [r] = await db
    .select({
      claimId: reclamacoesMl.claimId,
      conta: reclamacoesMl.conta,
      mensagensLidasEm: reclamacoesMl.mensagensLidasEm,
      chatPosVendaLidoEm: reclamacoesMl.chatPosVendaLidoEm,
    })
    .from(reclamacoesMl)
    .leftJoin(devolucoes, eq(devolucoes.id, reclamacoesMl.devolucaoId))
    .where(and(eq(reclamacoesMl.pedidoId, pedido), daEmpresa(dono)))
    .orderBy(...MAIS_RECENTE)
    .limit(1);
  return r ?? null;
}
