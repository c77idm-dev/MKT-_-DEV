import { describe, expect, it } from 'vitest';
import { ROTULO_ACAO, rotuloDaAcao } from './eventos';
import { ROTULOS_ACABAMENTO } from './rotulos/acabamento';
import { ROTULOS_ANALISE } from './rotulos/analise';
import { ROTULOS_BASE } from './rotulos/base';
import { ROTULOS_CONFERENCIA } from './rotulos/conferencia';
import { ROTULOS_CORRECOES } from './rotulos/correcoes';
import { ROTULOS_DOSSIE } from './rotulos/dossie';
import { ROTULOS_EMPRESAS } from './rotulos/empresas';
import { ROTULOS_FISCAL } from './rotulos/fiscal';
import { ROTULOS_LOTES } from './rotulos/lotes';
import { ROTULOS_MERCADO_LIVRE } from './rotulos/mercado-livre';
import { ROTULOS_RETIRADAS } from './rotulos/retiradas';

const ARQUIVOS: Record<string, Record<string, string>> = {
  base: ROTULOS_BASE,
  conferencia: ROTULOS_CONFERENCIA,
  'mercado-livre': ROTULOS_MERCADO_LIVRE,
  fiscal: ROTULOS_FISCAL,
  lotes: ROTULOS_LOTES,
  acabamento: ROTULOS_ACABAMENTO,
  retiradas: ROTULOS_RETIRADAS,
  dossie: ROTULOS_DOSSIE,
  correcoes: ROTULOS_CORRECOES,
  analise: ROTULOS_ANALISE,
  empresas: ROTULOS_EMPRESAS,
};

// Chaves do contrato §4.7: todas as que os planos das Fases 2 a 6 usam. Os arquivos congelam depois da Parte A (§10, E3).
const RESERVADAS: Record<string, string[]> = {
  base: [
    'criada', 'criada_nao_identificada', 'recebida', 'identificada', 'cancelada', 'extraviada',
    'usuario_criado', 'perfil_alterado', 'usuario_desativado', 'usuario_reativado',
    'item_status', 'concluida', 'configuracao_alterada',
    // Cancelamento explícito (emenda E24, extra): a correção feita na VPS em 23/11 gravou este evento.
    'cancelamento_desfeito',
    // Entrada pelo Bitbrain (extra)
    'usuario_entrou_bitbrain',
    'usuario_entrou_emergencia',
    'usuario_saiu_bitbrain',
    'usuario_desligado_bitbrain',
  ],
  conferencia: [
    'conferencia_iniciada', 'conferencia_interrompida', 'conferencia_trava_liberada', 'conferencia_concluida',
    'item_conferido', 'evidencia_enviada', 'evidencia_processada', 'evidencia_refeita', 'evidencia_falhou',
  ],
  'mercado-livre': [
    'ml_vinculada', 'ml_status_atualizado', 'ml_entregue', 'ml_no_cd', 'ml_reenviada_ao_vendedor', 'ml_status_apos_chegada',
    'ml_resultado_ok_enviado', 'ml_resultado_ok_recusado', 'ml_resultado_sem_vinculo',
    'ml_conta_conectada', 'ml_conta_reconectar', 'ml_conta_desconectada',
    'ml_conta_bitbrain_marcada', 'ml_conta_bitbrain_desmarcada', 'ml_resposta_manual_pendente', 'ml_ok_respondido_a_mao', 'ml_contestacao_respondida_a_mao',
    // Conexão direta com o ML, conta por conta (extra)
    'ml_conta_direta_conectada', 'ml_conta_direta_desconectada',
    // Produtos do ML (emenda E22, extra)
    'ml_produto_criado', 'ml_produto_completado',
    'contestacao_criada', 'contestacao_revisada', 'contestacao_enviada', 'contestacao_falhou',
  ],
  fiscal: [
    'nf_solicitada', 'nf_autorizada', 'nf_rejeitada', 'nf_reenviada', 'nf_cancelada', 'nf_item_escolhido',
    'nota_venda_anexada', 'nota_venda_obtida_ml', 'nota_venda_removida', 'devolucao_reaberta',
  ],
  lotes: [
    'lote_criado', 'lote_item_incluido', 'lote_item_movido', 'lote_fechado', 'lote_reaberto',
    'lote_enviado', 'lote_resultado_registrado', 'lote_finalizado',
  ],
  acabamento: ['midia_apagada_retencao', 'tarefa_reenviada', 'tarefa_dispensada'],
  // Melhoria 3 (retirada do Full): prefixo retirada_full_.
  retiradas: [
    'retirada_full_criada', 'retirada_full_item_incluido', 'retirada_full_quantidade_alterada', 'retirada_full_item_removido',
    'retirada_full_concluida', 'retirada_full_destino_decidido', 'retirada_full_item_dividido', 'retirada_full_itens_juntados',
  ],
  // Dossiê de provas (PDF) (extra, 19/11; emenda E23): prefixo dossie_.
  dossie: ['dossie_gerado'],
  // Corrigir (Gestor) e Apagadas (emenda E29, extra).
  correcoes: [
    'devolucao_apagada', 'devolucao_restaurada', 'destino_trocado', 'conferencia_reaberta', 'chegada_desfeita', 'dados_corrigidos',
    'retirada_apagada', 'retirada_restaurada', 'retirada_reaberta', 'retirada_destino_trocado',
  ],
};

describe('rótulos do histórico (contrato §4.7)', () => {
  it('cada arquivo traz as chaves reservadas, todas com rótulo', () => {
    for (const [area, chaves] of Object.entries(RESERVADAS)) {
      expect(Object.keys(ARQUIVOS[area]), area).toEqual(expect.arrayContaining(chaves));
      for (const chave of chaves) expect(ARQUIVOS[area][chave].length, chave).toBeGreaterThan(0);
    }
  });

  it('E34: todas as ações novas do histórico têm rótulo', () => {
    for (const acao of [
      'enviada_para_analise', 'analise_decidida', 'analise_decisao_alterada', 'analise_decisao_confirmada', 'pacote_editado_pelo_operador',
      'analise_reaberta_por_edicao', 'correcao_pedida', 'guardada_no_estoque', 'empresa_alterada', 'conversa_resolvida', 'conversa_reaberta',
      'usuario_empresas_alteradas',
    ]) {
      expect(rotuloDaAcao(acao), acao).not.toBe(acao);
    }
  });

  it('(extra, E35) todas as ações novas da retirada no processo da devolução têm rótulo próprio', () => {
    for (const acao of [
      'retirada_full_enviada_para_analise', 'retirada_full_analise_decidida', 'retirada_full_analise_decisao_alterada',
      'retirada_full_analise_decisao_confirmada', 'retirada_full_editada_pelo_operador', 'retirada_full_correcao_pedida',
      'retirada_full_guardada',
    ]) {
      expect(ROTULOS_RETIRADAS[acao], acao).toBeTruthy();
    }
  });

  it('nenhuma chave se repete entre os arquivos', () => {
    const total = Object.values(ARQUIVOS).reduce((n, r) => n + Object.keys(r).length, 0);
    expect(Object.keys(ROTULO_ACAO)).toHaveLength(total);
  });

  it('as chaves da retirada do Full têm o prefixo retirada_full_', () => {
    for (const chave of Object.keys(ROTULOS_RETIRADAS)) expect(chave).toMatch(/^retirada_full_/);
  });

  it('as chaves do dossiê de provas têm o prefixo dossie_', () => {
    for (const chave of Object.keys(ROTULOS_DOSSIE)) expect(chave).toMatch(/^dossie_/);
    expect(rotuloDaAcao('dossie_gerado')).toBe('Dossiê de provas (PDF) gerado');
  });

  it('(extra, E29) as correções do Gestor e as apagadas têm rótulo em rotuloDaAcao', () => {
    expect(rotuloDaAcao('devolucao_apagada')).toBe('Devolução apagada (Gestor)');
    expect(rotuloDaAcao('devolucao_restaurada')).toBe('Devolução restaurada (Gestor)');
    expect(rotuloDaAcao('destino_trocado')).toBe('Estoque do item trocado (Gestor)');
    expect(rotuloDaAcao('conferencia_reaberta')).toBe('Conferência reaberta (Gestor)');
    expect(rotuloDaAcao('chegada_desfeita')).toBe('Chegada desfeita (Gestor)');
    expect(rotuloDaAcao('dados_corrigidos')).toBe('Dados corrigidos (Gestor)');
    expect(rotuloDaAcao('retirada_apagada')).toBe('Retirada apagada (Gestor)');
    expect(rotuloDaAcao('retirada_restaurada')).toBe('Retirada restaurada (Gestor)');
    expect(rotuloDaAcao('retirada_reaberta')).toBe('Retirada reaberta (Gestor)');
  });

  it('o cancelamento desfeito por correção tem rótulo (E24), e não aparece como a chave crua', () => {
    expect(rotuloDaAcao('cancelamento_desfeito')).toBe('Cancelamento desfeito (correção)');
  });

  it('rotuloDaAcao usa o rótulo ou devolve a própria chave', () => {
    expect(rotuloDaAcao('conferencia_iniciada')).toBe('Conferência iniciada');
    expect(rotuloDaAcao('recebida')).toBe('Chegada registrada');
    expect(rotuloDaAcao('chave_desconhecida')).toBe('chave_desconhecida');
  });
});
