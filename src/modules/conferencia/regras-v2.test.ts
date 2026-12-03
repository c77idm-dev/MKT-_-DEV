import { describe, expect, it } from 'vitest';
import { FOTOS_DO_PACOTE_V2, type TipoEvidencia } from '@/modules/midia/dominio';
import {
  contagemFotosV2,
  destinoDoPacote,
  entradaV2DoItem,
  fotosExigidasV2,
  pendenciasDoEnvio,
  validarItemV2,
  type EntradaItemV2,
} from './regras-v2';

const todas = (menos: TipoEvidencia[] = []) => FOTOS_DO_PACOTE_V2.filter((t) => !menos.includes(t)).map((tipo) => ({ tipo }));
const UNIDADE = { id: 'u1', unidade: 1, destino: null, motivo: null };
const AUSENTE = { id: 'u2', unidade: 2, destino: null, motivo: 'AUSENTE' as const };

describe('pendenciasDoEnvio (contrato §8.2 e R9-5)', () => {
  it('as 12 fotos e o vídeo: nada falta', () => {
    expect(pendenciasDoEnvio({ fotos: [...todas(), { tipo: 'VIDEO_PROVA' }], itens: [UNIDADE], videoObrigatorio: 'SEMPRE' })).toEqual([]);
  });

  it('11 de 12: diz qual foto falta, pelo rótulo e pelo grupo', () => {
    expect(pendenciasDoEnvio({ fotos: [...todas(['ETIQ_2']), { tipo: 'VIDEO_PROVA' }], itens: [UNIDADE], videoObrigatorio: 'SEMPRE' })).toEqual([
      'Foto da etiqueta: Etiq. 2',
    ]);
    expect(pendenciasDoEnvio({ fotos: [...todas(['PROD_FRENTE', 'CODIGO_BARRAS']), { tipo: 'VIDEO_PROVA' }], itens: [UNIDADE], videoObrigatorio: 'SEMPRE' })).toEqual([
      'Foto do produto: Frente',
      'Foto do código de barras',
    ]);
  });

  it('Defeito: opcional só quando o Operador marca "sem defeito"', () => {
    const fotos = [...todas(['PROD_DEFEITO']), { tipo: 'VIDEO_PROVA' as const }];
    expect(pendenciasDoEnvio({ fotos, itens: [UNIDADE], videoObrigatorio: 'SEMPRE' })).toEqual(['Foto do produto: Defeito (ou marque "Sem defeito")']);
    expect(pendenciasDoEnvio({ fotos, itens: [UNIDADE], videoObrigatorio: 'SEMPRE', semDefeito: true })).toEqual([]);
  });

  it('o Vídeo de Prova segue a configuração', () => {
    expect(pendenciasDoEnvio({ fotos: todas(), itens: [UNIDADE], videoObrigatorio: 'SEMPRE' })).toEqual(['Vídeo de Prova']);
    expect(pendenciasDoEnvio({ fotos: todas(), itens: [UNIDADE], videoObrigatorio: 'SO_PROBLEMA' })).toEqual([]);
    // Com SO_PROBLEMA o Operador não decide Problema; a unidade ausente continua pedindo o vídeo (contrato D5).
    expect(pendenciasDoEnvio({ fotos: todas(), itens: [UNIDADE, AUSENTE], videoObrigatorio: 'SO_PROBLEMA' })).toEqual(['Vídeo de Prova']);
  });

  it('pacote todo ausente: dispensa produto, etiqueta e código (o Gestor só confirma)', () => {
    expect(pendenciasDoEnvio({ fotos: [{ tipo: 'VIDEO_PROVA' }], itens: [AUSENTE], videoObrigatorio: 'SEMPRE' })).toEqual([]);
  });

  it('algumas unidades ausentes: as 12 fotos do pacote continuam', () => {
    expect(pendenciasDoEnvio({ fotos: [...todas(['PROD_TOPO']), { tipo: 'VIDEO_PROVA' }], itens: [UNIDADE, AUSENTE], videoObrigatorio: 'SEMPRE' })).toEqual([
      'Foto do produto: Topo',
    ]);
  });

  it('sem unidades (pacote não identificado sem produtos) não vai ao Gestor', () => {
    expect(pendenciasDoEnvio({ fotos: [...todas(), { tipo: 'VIDEO_PROVA' }], itens: [], videoObrigatorio: 'SEMPRE' })).toEqual([
      'Os produtos do pacote (nenhuma unidade): informe os produtos ou espere o Gestor identificar',
    ]);
  });

  it('a mesma foto repetida conta uma vez; fotos de outro tipo não contam', () => {
    const fotos = [...todas(['ETIQ_3']), { tipo: 'ETIQ_1' as const }, { tipo: 'FOTO_1_ETIQUETA' as const }, { tipo: 'CHAT' as const }, { tipo: 'VIDEO_PROVA' as const }];
    expect(pendenciasDoEnvio({ fotos, itens: [UNIDADE], videoObrigatorio: 'SEMPRE' })).toEqual(['Foto da etiqueta: Etiq. 3']);
  });
});

describe('contagem das 12 (barra "n/12")', () => {
  it('conta por grupo e no total, sem repetir', () => {
    const c = contagemFotosV2([...todas(['PROD_BASE', 'ETIQ_2', 'ETIQ_3']), { tipo: 'PROD_FRENTE' }, { tipo: 'GUARDADO' }]);
    expect(c).toEqual({ total: 9, produto: 7, etiqueta: 1, codigo: 1 });
  });

  it('fotos exigidas: as 12, sem o Defeito marcado, nenhuma com tudo ausente', () => {
    expect(fotosExigidasV2({ itens: [UNIDADE] })).toHaveLength(12);
    expect(fotosExigidasV2({ itens: [UNIDADE], semDefeito: true })).not.toContain('PROD_DEFEITO');
    expect(fotosExigidasV2({ itens: [AUSENTE] })).toEqual([]);
  });
});

describe('dados da unidade na v2 (sem destino)', () => {
  const VAZIA: EntradaItemV2 = { serial: '', loteFabricacao: '', validade: '', observacao: '', ausente: false };

  it('grava os textos limpos e o ausente vira o motivo AUSENTE, sem destino', () => {
    expect(validarItemV2({ ...VAZIA, serial: ' sn1 ', observacao: ' riscado ' })).toEqual({
      colunas: { serial: 'sn1', loteFabricacao: null, validade: null, observacao: 'riscado', destino: null, motivo: null },
      erros: [],
    });
    expect(validarItemV2({ ...VAZIA, ausente: true }).colunas).toMatchObject({ destino: null, motivo: 'AUSENTE' });
  });

  it('recusa texto longo demais', () => {
    expect(validarItemV2({ ...VAZIA, observacao: 'x'.repeat(501) }).erros).toEqual(['Observação: no máximo 500 caracteres']);
    expect(validarItemV2({ ...VAZIA, serial: 'x'.repeat(101) }).colunas).toBeNull();
  });

  it('lê as colunas de volta', () => {
    expect(entradaV2DoItem({ serial: 'A', loteFabricacao: null, validade: '12/2027', observacao: null, motivo: 'AUSENTE' })).toEqual({
      serial: 'A',
      loteFabricacao: '',
      validade: '12/2027',
      observacao: '',
      ausente: true,
    });
  });
});

describe('destino do pacote (o cartão "Para guardar")', () => {
  it('Bom, Problema ou Mista pelas unidades presentes', () => {
    expect(destinoDoPacote([{ destino: 'BOM', motivo: null }, { destino: null, motivo: 'AUSENTE' }])).toBe('BOM');
    expect(destinoDoPacote([{ destino: 'PROBLEMA', motivo: 'USADO' }])).toBe('PROBLEMA');
    expect(destinoDoPacote([{ destino: 'BOM', motivo: null }, { destino: 'PROBLEMA', motivo: 'USADO' }])).toBe('MISTA');
    expect(destinoDoPacote([{ destino: null, motivo: 'AUSENTE' }])).toBe('AUSENTE');
  });
});
