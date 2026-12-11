import { desc, eq, sql } from 'drizzle-orm';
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
  /** O que o comprador escreveu nas mensagens da reclamação, da mais antiga para a mais nova; vazio sem mensagens. */
  mensagens: MensagemCompradorML[];
};

/** Compara sem diferença de maiúsculas, espaços repetidos e ponto final ("Comprador se arrependeu." = "comprador se arrependeu"). */
function normalizar(texto: string): string {
  return texto.trim().replace(/\s+/g, ' ').replace(/[.!]+$/, '').toLocaleLowerCase('pt-BR');
}

/** Função pura: monta o quadro a partir do que está gravado. */
export function montarMotivoDoCliente(p: {
  motivoReclamacao: string | null;
  motivoCliente: string | null;
  mensagens: MensagemCompradorML[] | null;
}): MotivoDoCliente {
  const motivoReclamacao = p.motivoReclamacao?.trim() || null;
  const anotado = p.motivoCliente?.trim() || null;
  const diferente = anotado !== null && (motivoReclamacao === null || normalizar(anotado) !== normalizar(motivoReclamacao));
  const mensagens = (p.mensagens ?? []).filter((m) => typeof m?.texto === 'string' && m.texto.trim() !== '');
  return { motivoReclamacao, motivoAnotado: diferente ? anotado : null, mensagens };
}

/** O quadro de uma devolução (a reclamação mais recente, como a ficha da venda). Quem chama já conferiu o acesso. */
export async function motivoDoCliente(db: DbOuTx, devolucaoId: string): Promise<MotivoDoCliente> {
  const [d] = await db.select({ motivoCliente: devolucoes.motivoCliente }).from(devolucoes).where(eq(devolucoes.id, devolucaoId));
  const [r] = await db
    .select({
      motivo: sql<string | null>`coalesce(${motivosReclamacaoMl.nome}, ${reclamacoesMl.motivoId})`,
      mensagens: reclamacoesMl.mensagensComprador,
    })
    .from(reclamacoesMl)
    .leftJoin(motivosReclamacaoMl, eq(motivosReclamacaoMl.id, reclamacoesMl.motivoId))
    .where(eq(reclamacoesMl.devolucaoId, devolucaoId))
    .orderBy(desc(reclamacoesMl.sincronizadaEm))
    .limit(1);
  return montarMotivoDoCliente({ motivoReclamacao: r?.motivo ?? null, motivoCliente: d?.motivoCliente ?? null, mensagens: r?.mensagens ?? null });
}
