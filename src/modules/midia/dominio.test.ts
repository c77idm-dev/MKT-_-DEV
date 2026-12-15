import { describe, expect, it } from 'vitest';
import {
  EVIDENCIAS_DO_ITEM,
  EVIDENCIAS_DO_PACOTE,
  FOTOS_DO_PACOTE_V2,
  LIMITE_FOTOS_V2,
  ROTULO_EVIDENCIA,
  SITUACOES_PROCESSAMENTO,
  TIPOS_EVIDENCIA,
  ehFoto,
  ehFotoDoChat,
  ehFotoDoPacoteV2,
  tiposAceitosPorFluxo,
  tiposAceitosRetiradaPorFluxo,
  ehTipoEvidencia,
} from './dominio';

describe('vocabulário das evidências (nomes do PDF)', () => {
  it('Fotos 1 a 4, Vídeo de Prova e Extra (os antigos vêm primeiro: a ordem do enum no banco)', () => {
    expect(TIPOS_EVIDENCIA.slice(0, 6).map((t) => ROTULO_EVIDENCIA[t])).toEqual(['Foto 1', 'Foto 2', 'Foto 3', 'Foto 4', 'Vídeo de Prova', 'Extra']);
  });

  it('E34: as 12 fotos por pacote (8 produto, 3 etiqueta, 1 código), na ordem da tela', () => {
    expect(FOTOS_DO_PACOTE_V2).toHaveLength(12);
    expect(LIMITE_FOTOS_V2).toBe(12);
    expect(FOTOS_DO_PACOTE_V2.map((t) => ROTULO_EVIDENCIA[t])).toEqual([
      'Frente', 'Verso', 'Lado E', 'Lado D', 'Topo', 'Base', 'Embalagem', 'Defeito', 'Etiq. 1', 'Etiq. 2', 'Etiq. 3', 'Código',
    ]);
    expect(FOTOS_DO_PACOTE_V2.every((t) => ehFotoDoPacoteV2(t) && ehFoto(t))).toBe(true);
    expect(ehFotoDoPacoteV2('CHAT')).toBe(false);
    expect(ehFotoDoPacoteV2('GUARDADO')).toBe(false);
    expect(ehFotoDoChat('CHAT')).toBe(true);
    expect(ROTULO_EVIDENCIA.CHAT).toBe('Foto do chat');
  });

  it('lista fechada de tipos por versão do fluxo (deny por padrão)', () => {
    const v1 = tiposAceitosPorFluxo(1);
    const v2 = tiposAceitosPorFluxo(2);
    expect(v1).not.toContain('PROD_FRENTE');
    expect(v1).not.toContain('CHAT');
    expect(v1).toContain('FOTO_3_PRODUTO');
    for (const t of FOTOS_DO_PACOTE_V2) expect(v2).toContain(t);
    expect(v2).toContain('GUARDADO');
    expect(v2).toContain('EXTRA');
    expect(v2).not.toContain('FOTO_3_PRODUTO');
    expect(v2).not.toContain('CHAT');
    expect(tiposAceitosPorFluxo(9)).toEqual([]);
  });

  it('Fotos 1 e 2 são do pacote; Fotos 3 e 4 são de cada unidade (spec §3)', () => {
    expect(EVIDENCIAS_DO_PACOTE).toEqual(['FOTO_1_ETIQUETA', 'FOTO_2_EMBALAGEM']);
    expect(EVIDENCIAS_DO_ITEM).toEqual(['FOTO_3_PRODUTO', 'FOTO_4_CODIGO_SERIAL']);
  });

  it('verificações', () => {
    expect(ehTipoEvidencia('VIDEO_PROVA')).toBe(true);
    expect(ehTipoEvidencia('FOTO_9')).toBe(false);
    expect(ehFoto('FOTO_4_CODIGO_SERIAL')).toBe(true);
    expect(ehFoto('VIDEO_PROVA')).toBe(false);
    expect(SITUACOES_PROCESSAMENTO).toEqual(['RECEBIDA', 'PROCESSANDO', 'PRONTA', 'FALHOU', 'APAGADA']);
  });
});

describe('(extra, E35) tiposAceitosRetiradaPorFluxo: lista fechada por fluxo da retirada', () => {
  it('v1: a etiqueta (sem item) e a foto opcional do item', () => {
    expect(tiposAceitosRetiradaPorFluxo(1)).toEqual({ semItem: ['FOTO_1_ETIQUETA'], comItem: ['FOTO_3_PRODUTO'] });
  });

  it('v2: a etiqueta e o GUARDADO sem item; as 12 e o Vídeo de Prova com item ((extra, 11/12) vídeo por item)', () => {
    expect(tiposAceitosRetiradaPorFluxo(2)).toEqual({ semItem: ['FOTO_1_ETIQUETA', 'GUARDADO'], comItem: [...FOTOS_DO_PACOTE_V2, 'VIDEO_PROVA'] });
  });

  it('(extra, 11/12) o vídeo só no fluxo 2 e só com item; nenhum fluxo aceita EXTRA nem CHAT (o chat tem autorizador próprio); outro fluxo = nada', () => {
    expect(tiposAceitosRetiradaPorFluxo(1).semItem).not.toContain('VIDEO_PROVA');
    expect(tiposAceitosRetiradaPorFluxo(1).comItem).not.toContain('VIDEO_PROVA');
    expect(tiposAceitosRetiradaPorFluxo(2).semItem).not.toContain('VIDEO_PROVA');
    for (const f of [1, 2]) {
      const { semItem, comItem } = tiposAceitosRetiradaPorFluxo(f);
      for (const t of ['EXTRA', 'CHAT', 'FOTO_2_EMBALAGEM', 'FOTO_4_CODIGO_SERIAL'] as const) {
        expect([...semItem, ...comItem]).not.toContain(t);
      }
    }
    expect(tiposAceitosRetiradaPorFluxo(0)).toEqual({ semItem: [], comItem: [] });
    expect(tiposAceitosRetiradaPorFluxo(3)).toEqual({ semItem: [], comItem: [] });
  });
});
