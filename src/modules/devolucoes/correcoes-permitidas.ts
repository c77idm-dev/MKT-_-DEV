import { ROTULO_STATUS_LOTE, type StatusLote } from '../lotes/dominio';
import type { Canal, DestinoItem, MotivoItem, Origem, StatusDevolucao, StatusItem } from './dominio';

/**
 * Corrigir (Gestor) (extra, emenda E29): o que a seção mostra para cada status. É só a tela: quem decide é o servidor
 * (`correcoes.ts` e `encerrarPendente`), que recusa com a mensagem do motivo. Sem imports com "@/": vale nos testes de
 * unidade sem banco.
 */

export type UnidadeCorrecao = {
  id: string;
  unidade: number;
  sku: string;
  status: StatusItem;
  destino: DestinoItem | null;
  motivo: MotivoItem | null;
  observacao: string | null;
  /** O SKU do produto recebido (vazio antes da conferência ou fora do cadastro). */
  produtoRecebidoSku: string | null;
  loteCodigo: string | null;
  loteStatus: StatusLote | null;
};

/**
 * (extra, E29) A contestação do ML da devolução, para reabrir e desfazer: a que ainda espera o Gestor (descartável), a
 * com o envio pedido, a enviada e a que falhou no envio (as duas últimas continuam em Contestações).
 */
export type SituacaoContestacao = 'ESPERA_GESTOR' | 'ENVIO_PEDIDO' | 'ENVIADA' | 'FALHOU';

export function situacaoContestacao(c: { status: 'AGUARDANDO_GESTOR' | 'ENVIADA' | 'FALHOU'; revisadoPor: string | null } | null): SituacaoContestacao | null {
  if (!c) return null;
  if (c.status === 'AGUARDANDO_GESTOR') return c.revisadoPor ? 'ENVIO_PEDIDO' : 'ESPERA_GESTOR';
  return c.status;
}

const CONTESTACAO_PEDIDA = 'O envio da contestação ao Mercado Livre foi pedido: espere o resultado antes de reabrir a conferência ou desfazer a chegada.';
const CONTESTACAO_FORA = {
  ENVIADA: 'A contestação desta devolução já foi enviada ao Mercado Livre',
  FALHOU: 'A contestação desta devolução falhou no envio e continua em Contestações',
} as const;

/**
 * (extra, E29) Por que reabrir a conferência não vale agora; null quando vale. O envio pedido segura: a tarefa ainda vai
 * ler as fotos da conferência.
 */
export function motivoSemReabrir(contestacao: SituacaoContestacao | null): string | null {
  return contestacao === 'ENVIO_PEDIDO' ? CONTESTACAO_PEDIDA : null;
}

/**
 * (extra, E29) Por que desfazer a chegada não vale agora; null quando vale. Desfazer apaga as fotos e o vídeo, que são a
 * prova da contestação que já saiu para o ML (ou que espera ser reenviada): o que já foi mandado ao ML não volta.
 */
export function motivoSemDesfazer(contestacao: SituacaoContestacao | null, status: StatusDevolucao): string | null {
  if (contestacao === 'ENVIO_PEDIDO') return CONTESTACAO_PEDIDA;
  if (contestacao !== 'ENVIADA' && contestacao !== 'FALHOU') return null;
  const caminho = status === 'AGUARDANDO_NF' ? 'Para corrigir a conferência, reabra-a.' : 'Para corrigir, continue a conferência reaberta.';
  return `${CONTESTACAO_FORA[contestacao]}: a chegada não se desfaz, porque as fotos e o vídeo são a prova dela. ${caminho}`;
}

/** O que trava apagar, reabrir e desfazer: a unidade num lote (a NF foi cancelada com o lote adiante, decisão 13). */
export function mensagemUnidadeEmLote(u: { unidade: number; loteCodigo: string | null; loteStatus: StatusLote | null }, oQue: string): string {
  const status = u.loteStatus ? ` (${ROTULO_STATUS_LOTE[u.loteStatus]})` : '';
  return `A unidade ${u.unidade} está no lote ${u.loteCodigo}${status}: ${oQue} enquanto ela estiver num lote.`;
}

/**
 * (extra, revisão da E29; decisão do usuário de 30/11) Na planilha Volta ao armazém, reabrir a conferência e concluir de
 * novo MANTÉM a data da primeira conclusão da unidade (`itens_devolucao.entrou_na_planilha_em`): o estoque não é lançado
 * duas vezes. A unidade que entra só agora (nova, ou que só virou Bom depois) vem com a data da nova conclusão.
 */
export const AVISO_PLANILHA_DEVOLUCAO =
  'A data da primeira conferência fica na planilha Volta ao armazém: a unidade que já estava lá não muda de data, e a que entrar só agora vem com a data da nova conferência. (extra)';
/** Desfazer a chegada recomeça a conferência: o que estava na planilha sai, e a nova conclusão entra com a data dela. */
export const AVISO_PLANILHA_DESFAZER =
  'Ao conferir de novo, as unidades do Estoque Bom voltam à planilha Volta ao armazém na data da nova conferência e saem da data antiga: lance só a diferença no AnyMarket e no ERP. (extra)';
/** O mesmo para a retirada do Full (`itens_retirada_full.entrou_na_planilha_em`). */
export const AVISO_PLANILHA_RETIRADA =
  'A data da primeira conclusão fica na planilha Volta ao armazém: o item que já estava lá não muda de data, e o item novo vem com a data da nova conclusão. Se mudar a quantidade de um item já lançado, lance só a diferença. (extra)';

export type DadosCorrecao = {
  status: StatusDevolucao;
  naoIdentificada: boolean;
  origem: Origem;
  devolucaoExternaId: string | null;
  rastreio: string | null;
  /** (extra, E31) O marketplace; vazio na não identificada que o Operador marcou "Não sei". */
  canal: Canal | null;
  observacoes: string | null;
  /** A NF de devolução em processamento ou autorizada (a rejeitada e a cancelada não seguram nada). */
  notaAtiva: 'PROCESSANDO' | 'AUTORIZADA' | null;
  /** (extra, E29) A contestação do ML (situacaoContestacao); null sem contestação. */
  contestacao: SituacaoContestacao | null;
  unidades: UnidadeCorrecao[];
  /** (extra, E34) A empresa da devolução (null = ainda sem empresa, no balde "A classificar"). */
  empresaId?: string | null;
};

export type CorrecoesPermitidas = {
  trocarEstoque: boolean;
  reabrir: boolean;
  desfazer: boolean;
  encerrar: boolean;
  /** Onde o Cancelar sumiu por regra (já conferida): o que o Gestor faz antes. */
  dicaEncerrar: string | null;
  apagar: boolean;
  editarRastreio: boolean;
  /** (extra, E31) O marketplace só muda onde a origem não é a API do ML (a mesma regra do rastreio). */
  editarCanal: boolean;
  /** (extra, E34) "Mudar de empresa": em qualquer status, menos com unidade num lote (o lote é de um fornecedor só). */
  mudarEmpresa: boolean;
  /** Por que reabrir, desfazer, cancelar ou apagar sumiram (NF ativa, unidade em lote ou a contestação do ML). */
  bloqueio: string | null;
};

const DEPOIS_DA_CONFERENCIA: readonly StatusDevolucao[] = ['AGUARDANDO_NF', 'CONCLUIDA'];
/** (extra, E34) Os dois status da análise do Gestor entram onde a conferência ainda não terminou (contrato §4.3 e §8.5). */
const ANTES_DA_NF: readonly StatusDevolucao[] = ['AGUARDANDO_CONFERENCIA', 'EM_CONFERENCIA', 'AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR', 'AGUARDANDO_NF'];
/** Onde se reabre a conferência: depois dela (Aguardando NF) e, desde a E34, enquanto o Gestor decide e o Operador guarda. */
export const REABRIVEIS: readonly StatusDevolucao[] = ['AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR', 'AGUARDANDO_NF'];
/** Cancelar e extraviar: só com a conferência por terminar (em Aguardando NF, reabra a conferência antes). */
const ENCERRAVEIS: readonly StatusDevolucao[] = ['PENDENTE_CHEGADA', 'AGUARDANDO_CONFERENCIA', 'EM_CONFERENCIA', 'AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR'];
export const DICA_CANCELAR_CONFERIDA = 'Para cancelar uma devolução já conferida, reabra a conferência primeiro.';

const BLOQUEIO_NOTA = {
  AUTORIZADA: 'A NF de devolução está autorizada: reabrir, desfazer a chegada, cancelar e apagar ficam travados. O Fiscal cancela a NF antes.',
  PROCESSANDO: 'A NF de devolução está em processamento: espere o resultado antes de reabrir, desfazer a chegada, cancelar ou apagar.',
} as const;

/** (extra, E32) O canal só se corrige antes da conclusão: depois, o resultado do ML e a contestação já dependem dele. */
export const CANAL_EDITAVEL: readonly StatusDevolucao[] = ['PENDENTE_CHEGADA', 'AGUARDANDO_CONFERENCIA', 'EM_CONFERENCIA', 'AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR'];

export function correcoesPermitidas(d: DadosCorrecao): CorrecoesPermitidas {
  const semNota = d.notaAtiva === null;
  const emLote = d.unidades.find((u) => u.loteCodigo !== null);
  const livre = semNota && !emLote;
  const podeReabrir = REABRIVEIS.includes(d.status);
  const podeDesfazer = ANTES_DA_NF.includes(d.status) && !d.naoIdentificada;
  const semReabrir = podeReabrir ? motivoSemReabrir(d.contestacao) : null;
  const semDesfazer = podeDesfazer ? motivoSemDesfazer(d.contestacao, d.status) : null;
  const bloqueio = d.notaAtiva
    ? BLOQUEIO_NOTA[d.notaAtiva]
    : emLote
      ? mensagemUnidadeEmLote(emLote, 'apagar, reabrir a conferência e desfazer a chegada ficam travados')
      : (semReabrir ?? semDesfazer);
  return {
    trocarEstoque: DEPOIS_DA_CONFERENCIA.includes(d.status),
    reabrir: podeReabrir && livre && !semReabrir,
    desfazer: podeDesfazer && livre && !semDesfazer,
    encerrar: ENCERRAVEIS.includes(d.status),
    dicaEncerrar: d.status === 'AGUARDANDO_NF' ? DICA_CANCELAR_CONFERIDA : null,
    apagar: livre,
    editarRastreio: d.origem !== 'API' && d.devolucaoExternaId === null,
    editarCanal: d.origem !== 'API' && d.devolucaoExternaId === null && CANAL_EDITAVEL.includes(d.status),
    mudarEmpresa: !emLote,
    bloqueio,
  };
}

/**
 * (revisão da E29) Como mudar a unidade ausente, pelo estado da devolução: em Aguardando NF, reabrindo a conferência; na
 * concluída com NF autorizada, o Fiscal cancela a NF antes; na concluída sem NF (todas as unidades ausentes), não há
 * conferência para reabrir.
 */
export function comoMudarAusente(status: StatusDevolucao, notaAtiva: DadosCorrecao['notaAtiva']): string {
  if (status === 'CONCLUIDA' && notaAtiva === 'AUTORIZADA') return 'Para mudar, o Fiscal cancela a NF de devolução e depois o Gestor reabre a conferência.';
  if (status === 'CONCLUIDA') return 'A devolução foi concluída sem NF porque todas as unidades estavam ausentes: não dá para reabrir a conferência.';
  return 'Para mudar, reabra a conferência.';
}

/** (revisão da E29) Na concluída, a unidade que a autorização da NF ainda não alocou: nada a leva adiante pela troca. */
export const MENSAGEM_NAO_ALOCADA = 'ainda não saiu de Aguardando NF depois da NF autorizada: espere a alocação das unidades pendentes e tente de novo.';

/**
 * Por que a unidade não troca de estoque; null quando troca (a mesma regra de `trocarDestinoItem`, que decide pelo status
 * da devolução: em Aguardando NF só a unidade Aguardando NF; na concluída, a que já saiu de Aguardando NF).
 */
export function motivoSemTroca(u: UnidadeCorrecao, d: Pick<DadosCorrecao, 'status' | 'notaAtiva'>): string | null {
  if (u.status === 'PENDENTE') return 'A conferência desta unidade ainda não terminou.';
  if (u.status === 'AUSENTE' || u.destino === null) return `Ausente. ${comoMudarAusente(d.status, d.notaAtiva)}`;
  if (u.status === 'ENVIADO') return 'Já foi enviada ao fornecedor: o estoque dela não muda mais.';
  if (u.status === 'RESOLVIDO') return 'Já foi resolvida com o fornecedor: o estoque dela não muda mais.';
  if (d.status === 'AGUARDANDO_NF' && u.loteCodigo) return `Está no lote ${u.loteCodigo}${u.loteStatus ? ` (${ROTULO_STATUS_LOTE[u.loteStatus]})` : ''}: não dá para trocar o estoque enquanto ela estiver num lote.`;
  if (d.status === 'CONCLUIDA' && u.status === 'AGUARDANDO_NF') return `Esta unidade ${MENSAGEM_NAO_ALOCADA}`;
  if (u.loteStatus && u.loteStatus !== 'ABERTO') {
    return `Está no lote ${u.loteCodigo} (${ROTULO_STATUS_LOTE[u.loteStatus]}): só dá para trocar enquanto o lote está Aberto.`;
  }
  return null;
}
