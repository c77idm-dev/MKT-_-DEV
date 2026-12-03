import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { ErroDevolucao } from '@/modules/devolucoes/erros';

/** (extra, E34) Empresa = uma conta do ML do cadastro (ou criada à mão). `aClassificar` é o balde dos dados antigos sem conta. */
export type Empresa = { id: string; nome: string; contaBitbrain: string | null; aClassificar: boolean; ativa: boolean };

/**
 * O escopo obrigatório das consultas de lista, busca, contagem e fila (contrato §3.3). Só se cria por `escopoDe`,
 * `criarEscopo` ou `obterEscopo` (que conferem o acesso do usuário à empresa).
 * `aClassificar` (extensão do contrato, revisão M4): no balde, vale também o registro ainda sem empresa (`empresa_id is null`).
 */
export type Escopo = { readonly empresaId: string; readonly aClassificar: boolean; readonly usuario: UsuarioSessao };

/** Mensagem já em português para a tela. "Não encontrada" não distingue inexistente de fora do acesso. */
export class ErroEmpresa extends ErroDevolucao {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = 'ErroEmpresa';
  }
}

export const MENSAGEM_DEVOLUCAO_NAO_ENCONTRADA = 'Devolução não encontrada.';
export const MENSAGEM_RETIRADA_NAO_ENCONTRADA = 'Retirada não encontrada.';
export const MENSAGEM_EMPRESA_NAO_ENCONTRADA = 'Empresa não encontrada.';
export const MENSAGEM_OPERADOR_SEM_EMPRESA = 'Peça ao Gestor para liberar uma empresa para você.';
