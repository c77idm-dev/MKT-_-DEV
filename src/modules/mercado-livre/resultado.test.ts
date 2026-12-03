import { describe, expect, it } from 'vitest';
import { decidirResultado, MAX_FOTOS_CONTESTACAO, mensagemContestacao, TIPOS_FOTO_CONTESTACAO_V2, type ItemConferido } from './resultado';

const item = (unidade: number, m: Partial<ItemConferido> = {}): ItemConferido => ({
  id: `i${unidade}`,
  unidade,
  sku: `SKU-${unidade}`,
  status: 'AGUARDANDO_NF',
  destino: 'BOM',
  motivo: null,
  observacao: null,
  ...m,
});

describe('decidirResultado (spec §6.3, contrato §5.4, D8)', () => {
  it('todos BOM → OK', () => {
    expect(decidirResultado([item(1), item(2)])).toEqual({ tipo: 'OK' });
  });

  it('algum PROBLEMA → contestação com o motivo do primeiro item com problema (pela unidade)', () => {
    const d = decidirResultado([item(2, { destino: 'PROBLEMA', motivo: 'AVARIADO' }), item(1, { destino: 'PROBLEMA', motivo: 'USADO' }), item(3)]);
    expect(d).toMatchObject({ tipo: 'CONTESTAR', motivo: 'SRF6' });
    expect(d.tipo === 'CONTESTAR' ? d.itensProblema.map((i) => i.unidade) : []).toEqual([1, 2]);
  });

  it('item AUSENTE → SRF5', () => {
    expect(decidirResultado([item(1, { status: 'AUSENTE', destino: null, motivo: 'AUSENTE' })])).toMatchObject({ tipo: 'CONTESTAR', motivo: 'SRF5' });
  });
});

describe('mensagemContestacao', () => {
  it('lista as unidades com problema, o motivo e a observação', () => {
    expect(
      mensagemContestacao({
        codigo: 'DEV-000123',
        itensProblema: [item(1, { destino: 'PROBLEMA', motivo: 'AVARIADO', observacao: 'Tela trincada.' }), item(2, { status: 'AUSENTE', destino: null, motivo: 'AUSENTE' })],
        fotos: 3,
      }),
    ).toBe(
      'Na conferência da devolução DEV-000123 encontramos:\n- Unidade 1 (SKU SKU-1): avariado. Tela trincada.\n- Unidade 2 (SKU SKU-2): não veio no pacote.\nAs fotos da conferência estão anexadas.',
    );
  });

  it('sem fotos não fala de anexo, e corta em 2000 caracteres', () => {
    const longa = mensagemContestacao({ codigo: 'DEV-1', itensProblema: [item(1, { destino: 'PROBLEMA', motivo: 'OUTRO', observacao: 'x'.repeat(3000) })], fotos: 0 });
    expect(longa).not.toContain('anexadas');
    expect(longa).toHaveLength(2000);
    expect(longa.endsWith('…')).toBe(true);
  });
});

describe('mensagemContestacao da devolução nova (extra, E34)', () => {
  const problema = [item(1, { destino: 'PROBLEMA', motivo: 'COM_DEFEITO', observacao: 'Não liga.' })];

  it('fluxo 2: a observação do Gestor antes da linha das fotos, que fala das fotos do pacote', () => {
    expect(mensagemContestacao({ codigo: 'DEV-000200', itensProblema: problema, fotos: 10, fluxoVersao: 2, observacaoGestor: '  Lacre rompido e peça faltando.  ' })).toBe(
      'Na conferência da devolução DEV-000200 encontramos:\n- Unidade 1 (SKU SKU-1): com defeito. Não liga.\nObservação: Lacre rompido e peça faltando.\nAs fotos do pacote estão anexadas.',
    );
  });

  it('sem observação (nula ou só espaços): nenhuma linha de observação', () => {
    for (const observacaoGestor of [null, undefined, '   ']) {
      const texto = mensagemContestacao({ codigo: 'DEV-000200', itensProblema: problema, fotos: 2, fluxoVersao: 2, observacaoGestor });
      expect(texto).not.toContain('Observação');
      expect(texto.endsWith('\nAs fotos do pacote estão anexadas.')).toBe(true);
    }
  });

  it('fluxo 2 sem fotos: só a observação, sem falar de anexo', () => {
    const texto = mensagemContestacao({ codigo: 'DEV-000200', itensProblema: problema, fotos: 0, fluxoVersao: 2, observacaoGestor: 'Veio outro produto.' });
    expect(texto.endsWith('\nObservação: Veio outro produto.')).toBe(true);
    expect(texto).not.toContain('anexadas');
  });

  it('fluxo 1 (ou sem a versão): a linha de antes, das fotos da conferência', () => {
    for (const fluxoVersao of [1, undefined]) {
      expect(mensagemContestacao({ codigo: 'DEV-1', itensProblema: problema, fotos: 1, fluxoVersao }).endsWith('\nAs fotos da conferência estão anexadas.')).toBe(true);
    }
  });

  it('com a observação, continua no limite de 2000 caracteres', () => {
    const longa = mensagemContestacao({
      codigo: 'DEV-1',
      itensProblema: [item(1, { destino: 'PROBLEMA', motivo: 'OUTRO', observacao: 'x'.repeat(1900) })],
      fotos: 10,
      fluxoVersao: 2,
      observacaoGestor: 'y'.repeat(500),
    });
    expect(longa).toHaveLength(2000);
    expect(longa.endsWith('…')).toBe(true);
  });
});

describe('fotos da contestação da devolução nova (extra, E34)', () => {
  it('a ordem de envio: Defeito, Etiq. 1, o resto do produto, o código de barras; depois avaria, Etiq. 2 e 3. Nada do chat nem do guardado', () => {
    expect(TIPOS_FOTO_CONTESTACAO_V2).toEqual([
      'PROD_DEFEITO', 'ETIQ_1', 'PROD_FRENTE', 'PROD_VERSO', 'PROD_LADO_E', 'PROD_LADO_D', 'PROD_TOPO', 'PROD_BASE', 'PROD_EMBALAGEM',
      'CODIGO_BARRAS', 'EXTRA', 'ETIQ_2', 'ETIQ_3',
    ]);
    expect(MAX_FOTOS_CONTESTACAO).toBe(10);
  });
});
