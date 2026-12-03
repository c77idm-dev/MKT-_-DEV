import { ROTULO_PERFIL, type Perfil } from '@/modules/auth/perfis';
import { ROTULO_STATUS, type StatusDevolucao } from './dominio';
import { ErroDevolucao } from './erros';

export type Ator = Perfil | 'SISTEMA';
export type PedidoTransicao = { de: StatusDevolucao | null; para: StatusDevolucao; ator: Ator; naoIdentificada?: boolean };

type Regra = { de: StatusDevolucao | null; para: StatusDevolucao; atores: readonly Ator[]; soNaoIdentificada?: true };

/** Onde a spec diz "Operador", o Gestor também pode (spec §6.9). */
const QUEM_OPERA: readonly Ator[] = ['OPERADOR', 'GESTOR'];

/** (extra, E29) As etapas depois da chegada e antes da NF, onde o Gestor desfaz a chegada. */
const ANTES_DA_NF: readonly StatusDevolucao[] = [
  'AGUARDANDO_CONFERENCIA',
  'EM_CONFERENCIA',
  'AGUARDANDO_ANALISE',
  'AGUARDANDO_GUARDAR',
  'AGUARDANDO_NF',
];
/**
 * (extra, E29; decisão do usuário de 30/11) Onde o Gestor cancela ou extravia depois da chegada: só com a conferência
 * por terminar. Em Aguardando NF as unidades já estão no estoque: reabre-se a conferência antes de cancelar.
 */
const CONFERENCIA_POR_TERMINAR: readonly StatusDevolucao[] = [
  'AGUARDANDO_CONFERENCIA',
  'EM_CONFERENCIA',
  // (E34) No AGUARDANDO_GUARDAR o produto ainda não foi guardado: cancelar continua valendo.
  'AGUARDANDO_ANALISE',
  'AGUARDANDO_GUARDAR',
];

/** Tabela da spec §5.2. Qualquer mudança fora dela é recusada no servidor. */
export const REGRAS_TRANSICAO: readonly Regra[] = [
  { de: null, para: 'PENDENTE_CHEGADA', atores: ['SISTEMA', 'OPERADOR', 'GESTOR'] },
  { de: 'PENDENTE_CHEGADA', para: 'AGUARDANDO_CONFERENCIA', atores: QUEM_OPERA },
  { de: null, para: 'AGUARDANDO_CONFERENCIA', atores: QUEM_OPERA, soNaoIdentificada: true },
  { de: 'AGUARDANDO_CONFERENCIA', para: 'EM_CONFERENCIA', atores: QUEM_OPERA },
  { de: 'EM_CONFERENCIA', para: 'AGUARDANDO_CONFERENCIA', atores: QUEM_OPERA },
  { de: 'EM_CONFERENCIA', para: 'AGUARDANDO_NF', atores: QUEM_OPERA },
  { de: 'AGUARDANDO_NF', para: 'CONCLUIDA', atores: ['SISTEMA'] },
  { de: 'CONCLUIDA', para: 'AGUARDANDO_NF', atores: ['SISTEMA'] },
  { de: 'PENDENTE_CHEGADA', para: 'CANCELADA', atores: ['SISTEMA', 'GESTOR'] },
  { de: 'PENDENTE_CHEGADA', para: 'EXTRAVIADA', atores: ['SISTEMA', 'GESTOR'] },
  { de: 'PENDENTE_CHEGADA', para: 'NO_CD_MARKETPLACE', atores: ['SISTEMA'] },
  { de: 'NO_CD_MARKETPLACE', para: 'PENDENTE_CHEGADA', atores: ['SISTEMA'] },
  // (extra, emenda E25; decisão do usuário de 23/11) O ML manda de volta à loja o pacote que estava no armazém dele: a
  // leitura na recepção registra a chegada, como a de um pendente. Cancelada e Extraviada continuam sem esse caminho.
  { de: 'NO_CD_MARKETPLACE', para: 'AGUARDANDO_CONFERENCIA', atores: QUEM_OPERA },
  // (extra, emenda E29) Corrigir (Gestor), só antes da NF autorizada (o serviço confere a NF):
  // - reabrir a conferência (`reabrirConferencia`);
  { de: 'AGUARDANDO_NF', para: 'AGUARDANDO_CONFERENCIA', atores: ['GESTOR'] },
  // (extra, E34) Reabrir vale também antes de o Operador guardar.
  { de: 'AGUARDANDO_ANALISE', para: 'AGUARDANDO_CONFERENCIA', atores: ['GESTOR'] },
  { de: 'AGUARDANDO_GUARDAR', para: 'AGUARDANDO_CONFERENCIA', atores: ['GESTOR'] },
  // (extra, E34) Fluxo novo: o serviço exige fluxo_versao = 2.
  { de: 'EM_CONFERENCIA', para: 'AGUARDANDO_ANALISE', atores: QUEM_OPERA },
  { de: 'AGUARDANDO_ANALISE', para: 'AGUARDANDO_GUARDAR', atores: ['GESTOR'] },
  // Edição de "Ausente" depois da decisão, ou o Gestor desfaz a decisão.
  { de: 'AGUARDANDO_GUARDAR', para: 'AGUARDANDO_ANALISE', atores: QUEM_OPERA },
  // O "Guardei" (a resposta ao ML sai aqui).
  { de: 'AGUARDANDO_GUARDAR', para: 'AGUARDANDO_NF', atores: QUEM_OPERA },
  // `pedirCorrecao` (Gestor): foto ruim ou vídeo faltando volta ao Operador.
  { de: 'AGUARDANDO_ANALISE', para: 'EM_CONFERENCIA', atores: ['GESTOR'] },
  // - desfazer a chegada (`desfazerChegada`): volta a esperar o pacote, ou à No CD quando a chegada veio de lá (E25);
  // - cancelar ou marcar como extraviada antes de a conferência terminar (`encerrarPendente`, que estende a E24).
  ...ANTES_DA_NF.flatMap((de) =>
    (['PENDENTE_CHEGADA', 'NO_CD_MARKETPLACE'] as const).map((para): Regra => ({ de, para, atores: ['GESTOR'] })),
  ),
  ...CONFERENCIA_POR_TERMINAR.flatMap((de) => (['CANCELADA', 'EXTRAVIADA'] as const).map((para): Regra => ({ de, para, atores: ['GESTOR'] }))),
];

export function podeTransitar(p: PedidoTransicao): boolean {
  return REGRAS_TRANSICAO.some(
    (r) => r.de === p.de && r.para === p.para && r.atores.includes(p.ator) && (!r.soNaoIdentificada || p.naoIdentificada === true),
  );
}

export class ErroTransicao extends ErroDevolucao {
  /** `mensagemTela`: texto curto para o operador; sem ele, a mensagem é técnica (logs e testes). */
  constructor(p: PedidoTransicao, mensagemTela?: string) {
    const de = p.de ? ROTULO_STATUS[p.de] : '(nova)';
    const quem = p.ator === 'SISTEMA' ? 'sistema' : ROTULO_PERFIL[p.ator];
    super(mensagemTela ?? `Mudança de status não permitida: ${de} → ${ROTULO_STATUS[p.para]} (${quem}).`);
    this.name = 'ErroTransicao';
  }
}

/** Chamada antes de toda gravação de status. Com `mensagemTela`, a recusa já sai em português para a tela. */
export function exigirTransicao(p: PedidoTransicao, mensagemTela?: string): void {
  if (!podeTransitar(p)) throw new ErroTransicao(p, mensagemTela);
}
