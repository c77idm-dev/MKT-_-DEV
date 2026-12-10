export type ContaVista = {
  empresa: string;
  nome: string;
  sellerId: string;
  recebeDevolucoes: boolean;
  disponivel: boolean;
  /** Já formatada no servidor (horário de Brasília); null = ainda não sincronizou. */
  ultimaSincronizacao: string | null;
  atrasada: boolean;
  /** (extra) Como a conta é lida: pelo Bitbrain ou direto no ML. Datas já formatadas no servidor. */
  conexao: { tipo: 'bitbrain' } | { tipo: 'direta'; situacao: 'ATIVA' | 'RECONECTAR'; conectadaEm: string; conectadaPorNome: string | null };
  /** (extra) O servidor tem as quatro variáveis para ligar uma conta direto ao ML. */
  podeConectar: boolean;
  /** (extra) Outra conta da lista tem o mesmo vendedor: não dá para ligar direto. */
  vendedorRepetido: boolean;
};
export type EstadoContasBitbrain = { erros: string[]; ok: string | null };
export const ESTADO_INICIAL_CONTAS: EstadoContasBitbrain = { erros: [], ok: null };
