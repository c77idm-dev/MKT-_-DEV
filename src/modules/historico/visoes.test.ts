import { describe, expect, it } from 'vitest';
import { ROTULOS_ANALISE } from './rotulos/analise';
import { ROTULOS_RETIRADAS } from './rotulos/retiradas';
import { ACOES_VISIVEIS_AO_OPERADOR, detalheDoEvento, textoDaDecisao, visivelNaVisao, visivelNaVisaoRetirada } from './visoes';

describe('visão do Operador', () => {
  it('não vê NF, lote, ML interno nem dossiê; vê fotos, envio, decisão, guardar e correções', () => {
    for (const acao of ['nf_emitida', 'nota_autorizada', 'lote_criado', 'unidade_no_lote', 'ml_resultado_ok_enviado', 'contestacao_criada', 'dossie_gerado', 'evidencia_processada']) {
      expect(visivelNaVisao(acao, 'OPERADOR'), acao).toBe(false);
      expect(visivelNaVisao(acao, 'GESTOR')).toBe(true);
    }
    for (const acao of ['evidencia_refeita', 'enviada_para_analise', 'analise_decidida', 'guardada_no_estoque', 'conversa_resolvida', 'conferencia_reaberta']) {
      expect(visivelNaVisao(acao, 'OPERADOR'), acao).toBe(true);
    }
  });

  it('todas as ações do fluxo novo (menos nenhuma) estão na lista branca', () => {
    for (const acao of Object.keys(ROTULOS_ANALISE)) expect(ACOES_VISIVEIS_AO_OPERADOR.has(acao), acao).toBe(true);
  });
});

describe('detalheDoEvento', () => {
  it('decisão: destino, motivo e observação; mudança e mista', () => {
    expect(
      detalheDoEvento({
        acao: 'analise_decidida',
        de: 'AGUARDANDO_ANALISE',
        para: 'AGUARDANDO_GUARDAR',
        dados: { porUnidade: [{ unidade: 1, destino: 'PROBLEMA', motivo: 'AVARIADO' }], observacao: 'Caixa amassada', fotos: { PROD_FRENTE: 'abc' } },
      }),
    ).toBe('Estoque Problema (Avariado) · Aguardando análise do Gestor → Aguardando guardar · Obs.: "Caixa amassada"');
    expect(
      detalheDoEvento({
        acao: 'analise_decisao_alterada',
        de: null,
        para: null,
        dados: { depois: { unidades: [{ destino: 'BOM', motivo: null }, { destino: 'PROBLEMA', motivo: 'USADO' }] } },
      }),
    ).toBe('Agora: Mista: 1 Bom, 1 Problema');
    expect(textoDaDecisao([{ destino: null, motivo: 'AUSENTE' }])).toBe('Todas as unidades ausentes');
  });

  it('fotos, correção, edição e guardar', () => {
    expect(detalheDoEvento({ acao: 'evidencia_refeita', de: null, para: null, dados: { tipo: 'ETIQ_2', sha256_final: 'x' } })).toBe('"Etiq. 2"');
    expect(detalheDoEvento({ acao: 'correcao_pedida', de: 'AGUARDANDO_ANALISE', para: 'EM_CONFERENCIA', dados: { motivo: 'Desfocada', fotosRecusadas: ['ETIQ_2'] } })).toBe(
      'Refazer: Etiq. 2 · Aguardando análise do Gestor → Em conferência · Motivo: Desfocada',
    );
    expect(
      detalheDoEvento({ acao: 'pacote_editado_pelo_operador', de: null, para: null, dados: { campos: ['foto:PROD_FRENTE', 'observacao:unidade 2'], aposDecisao: true } }),
    ).toBe('Mudou: Frente, observação da unidade 2 · (depois da decisão)');
    expect(detalheDoEvento({ acao: 'guardada_no_estoque', de: 'AGUARDANDO_GUARDAR', para: 'AGUARDANDO_NF', dados: { unidadesBom: 2, unidadesProblema: 0, ausentes: 1 } })).toBe(
      '2 no Estoque Bom, 1 ausente · Aguardando guardar → Aguardando NF',
    );
  });

  it('não repete dado cru: chave desconhecida não aparece', () => {
    expect(detalheDoEvento({ acao: 'enviada_para_analise', de: null, para: null, dados: { segredo: 'token', fotos: 12 } })).toBe('12 fotos');
  });
});

describe('(extra, E35) visão do Operador na retirada', () => {
  it('vê tudo da retirada menos apagar, restaurar e mudar de empresa; o Gestor vê tudo', () => {
    for (const acao of Object.keys(ROTULOS_RETIRADAS)) expect(visivelNaVisaoRetirada(acao, 'OPERADOR'), acao).toBe(true);
    for (const acao of ['evidencia_enviada', 'evidencia_refeita', 'evidencia_removida', 'retirada_reaberta', 'retirada_destino_trocado', 'conversa_resolvida', 'midia_apagada_retencao']) {
      expect(visivelNaVisaoRetirada(acao, 'OPERADOR'), acao).toBe(true);
    }
    for (const acao of ['retirada_apagada', 'retirada_restaurada', 'empresa_alterada', 'nf_emitida']) {
      expect(visivelNaVisaoRetirada(acao, 'OPERADOR'), acao).toBe(false);
      expect(visivelNaVisaoRetirada(acao, 'GESTOR'), acao).toBe(true);
    }
  });
});
