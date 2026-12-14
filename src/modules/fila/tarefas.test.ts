import { describe, expect, it } from 'vitest';
import { CONFIG_TAREFAS, FUSO_AGENDAS, NOMES_TAREFAS, TAREFAS_NA_SUBIDA } from './tarefas';

describe('tarefas de fundo (contrato §5.1)', () => {
  it('as 16 tarefas do contrato (a 13ª é a apagadas.expurgo da E29; a 14ª, auth.conferir-bitbrain, a 15ª, ml.catalogo, e a 16ª, ml.pedidos-reclamacoes, extra), todas com 5 tentativas (spec §11)', () => {
    expect([...NOMES_TAREFAS].sort()).toEqual(
      [
        'midia.processar-foto',
        'midia.transcodificar',
        'limpeza.temporarios',
        'ml.sincronizar-reclamacao',
        'ml.varredura',
        'ml.renovar-token',
        'ml.enviar-resultado',
        'ml.enviar-contestacao',
        'ml.catalogo',
        'ml.pedidos-reclamacoes',
        'nfe.emitir',
        'nfe.consultar',
        'lotes.alocar-pendentes',
        'midia.retencao',
        'apagadas.expurgo',
        'auth.conferir-bitbrain',
      ].sort(),
    );
    for (const nome of NOMES_TAREFAS) expect(CONFIG_TAREFAS[nome].tentativas, nome).toBe(5);
  });

  it('a transcodificação pode levar 1 hora, o catálogo do ML 2 horas e a busca dos pedidos das reclamações 15 minutos; as outras, 5 minutos', () => {
    const especiais: Partial<Record<string, number>> = { 'midia.transcodificar': 3600, 'ml.catalogo': 7200, 'ml.pedidos-reclamacoes': 900 };
    for (const nome of NOMES_TAREFAS) {
      expect(CONFIG_TAREFAS[nome].expiraEmSegundos, nome).toBe(especiais[nome] ?? 300);
    }
  });

  it('agendas no horário de São Paulo', () => {
    expect(FUSO_AGENDAS).toBe('America/Sao_Paulo');
    const agendas = Object.fromEntries(NOMES_TAREFAS.filter((n) => CONFIG_TAREFAS[n].agenda).map((n) => [n, CONFIG_TAREFAS[n].agenda]));
    expect(agendas).toEqual({
      'limpeza.temporarios': '30 3 * * *',
      'ml.varredura': '*/15 * * * *',
      'ml.catalogo': '0 4 * * 1',
      'ml.renovar-token': '0 */5 * * *',
      'midia.retencao': '0 3 * * *',
      'apagadas.expurgo': '15 3 * * *',
      'auth.conferir-bitbrain': '7 * * * *',
    });
  });

  it('lotes.alocar-pendentes roda uma vez, na subida do worker', () => {
    expect(TAREFAS_NA_SUBIDA).toEqual(['lotes.alocar-pendentes']);
  });
});
