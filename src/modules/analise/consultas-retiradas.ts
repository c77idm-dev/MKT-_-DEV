import type { DbOuTx } from '@/db/client';
import type { ResumoDecisao } from '@/modules/analise/dominio';
import type { Escopo } from '@/modules/empresas/tipos';
import type { SituacaoRetirada } from '@/modules/retiradas/dominio';

/**
 * (extra, E35) ESQUELETO da Frente 0; dona: Frente B (assinatura congelada, plano §5 e §11.3). Já registrada no manifesto do
 * escopo (`FUNCOES_ESCOPADAS`, pelo `id` de cada cartão): a B só implementa, sem editar o manifesto.
 *
 * Cartão de uma retirada do fluxo 2 na fila do Gestor (`/fluxo/analise`, selo "Retirada do Full"). A Frente B pode
 * ACRESCENTAR campos; os daqui ficam (`id` é o que o teste de vazamento lê).
 */
export type CartaoAnaliseRetirada = {
  id: string;
  codigo: string;
  situacao: SituacaoRetirada;
  recebidaEm: Date;
  enviadaAnaliseEm: Date | null;
  analisadaEm: Date | null;
  /** "N itens" do cartão. */
  itens: number;
  unidades: number;
  /** Foto refeita depois do envio (Para decidir) ou da decisão (Revisar). */
  editada: boolean;
  /** Decidida e não guardada no dia da decisão (cartão vermelho, primeiro da lista). */
  guardaVencida: boolean;
  decisao: ResumoDecisao | null;
  dadosVersao: number;
  decisaoVersao: number;
};

export type FilaAnaliseRetiradas = {
  /** AGUARDANDO_ANALISE sem edição pendente, a mais antiga enviada primeiro. */
  paraDecidir: CartaoAnaliseRetirada[];
  /** AGUARDANDO_GUARDAR com `editada_apos_decisao_em`. */
  revisar: CartaoAnaliseRetirada[];
  /** AGUARDANDO_GUARDAR, vencidas primeiro. */
  aguardandoGuardar: CartaoAnaliseRetirada[];
};

/** A fila de análise das retiradas, só do escopo. Esqueleto: vazia. */
export async function filaDeAnaliseRetiradas(db: DbOuTx, escopo: Escopo, agora: Date = new Date()): Promise<FilaAnaliseRetiradas> {
  void db;
  void escopo;
  void agora;
  return { paraDecidir: [], revisar: [], aguardandoGuardar: [] };
}
