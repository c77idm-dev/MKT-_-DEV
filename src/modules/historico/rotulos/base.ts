/** Núcleo (Fases 0 e 1) e chaves comuns. Só quem integra mexe aqui. */
export const ROTULOS_BASE: Record<string, string> = {
  criada: 'Devolução cadastrada',
  criada_nao_identificada: 'Pacote não identificado registrado',
  recebimento_sem_cadastro_produtos_informados: 'Pacote desconhecido recebido, com os produtos informados pelo Operador (extra)',
  recebida: 'Chegada registrada',
  identificada: 'Devolução identificada',
  cancelada: 'Devolução cancelada',
  extraviada: 'Devolução marcada como extraviada',
  usuario_criado: 'Usuário criado',
  perfil_alterado: 'Perfil alterado',
  usuario_desativado: 'Usuário desativado',
  usuario_reativado: 'Usuário reativado',
  /** (extra) Entrada pelo Bitbrain, sem segunda senha. */
  usuario_entrou_bitbrain: 'Entrou pelo Bitbrain',
  /** (extra, fase 2) Gestor entrou pela entrada de emergência (Bitbrain fora do ar). */
  usuario_entrou_emergencia: 'Entrou pela entrada de emergência',
  /** (extra) A conferência de hora em hora achou a conta desligada no Bitbrain. */
  usuario_saiu_bitbrain: 'Sessão encerrada: conta desligada no Bitbrain',
  /** (extra) O Gestor desligou a conta do Bitbrain: some o vínculo e caem as sessões abertas pelo Bitbrain. */
  usuario_desligado_bitbrain: 'Desligado da conta do Bitbrain',
  item_status: 'Status do item alterado',
  concluida: 'Devolução concluída',
  configuracao_alterada: 'Configuração alterada',
  /** Emenda E24 (extra): correção feita à mão no banco (DEV-000437, 23/11), que devolve a cancelada à espera de chegada. */
  cancelamento_desfeito: 'Cancelamento desfeito (correção)',
};
