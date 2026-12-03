import { describe, expect, it } from 'vitest';
import { interpretarCanal } from './canais';
import { DESTINOS_ITEM, MOTIVOS_ITEM, ROTULO_DESTINO, ROTULO_MOTIVO, ehCanal, guardaVencida, rotuloStatus, statusDaEtapa } from './dominio';
import { normalizarRastreio } from './rastreio';

describe('vocabulário das devoluções', () => {
  it('cada etapa do PDF tem os seus status; a etapa 5 (lotes) não tem devolução', () => {
    expect(statusDaEtapa(1)).toEqual(['PENDENTE_CHEGADA']);
    expect(statusDaEtapa(2)).toEqual(['AGUARDANDO_CONFERENCIA']);
    expect(statusDaEtapa(3)).toEqual(['EM_CONFERENCIA', 'AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR']);
    expect(statusDaEtapa(4)).toEqual(['AGUARDANDO_NF']);
    expect(statusDaEtapa(5)).toEqual([]);
  });

  it('rótulos e verificações', () => {
    expect(rotuloStatus('AGUARDANDO_CONFERENCIA')).toBe('Aguardando conferência');
    expect(rotuloStatus('OUTRO')).toBe('OUTRO');
    expect(ehCanal('SHEIN')).toBe(true);
    expect(ehCanal('shein')).toBe(false);
  });
});

describe('interpretarCanal', () => {
  it.each([
    ['MERCADO_LIVRE', 'MERCADO_LIVRE'],
    ['Mercado Livre', 'MERCADO_LIVRE'],
    ['ML', 'MERCADO_LIVRE'],
    ['Amazon', 'AMAZON'],
    ['shopee', 'SHOPEE'],
    ['Magazine Luiza', 'MAGALU'],
    ['Tik Tok Shop', 'TIKTOK_SHOP'],
    ['TikTok', 'TIKTOK_SHOP'],
    ['SHEIN', 'SHEIN'],
  ])('%s → %s', (texto, canal) => {
    expect(interpretarCanal(texto)).toBe(canal);
  });

  it('recusa o que não conhece', () => {
    expect(interpretarCanal('Loja X')).toBeNull();
    expect(interpretarCanal('  ')).toBeNull();
  });
});

describe('normalizarRastreio', () => {
  it('tira espaços e põe em maiúsculas', () => {
    expect(normalizarRastreio(' br 123 456 789 br ')).toBe('BR123456789BR');
  });
});

describe('vocabulário da conferência (contrato §4.5)', () => {
  it('destinos e motivos com os nomes da tela', () => {
    expect(DESTINOS_ITEM.map((d) => ROTULO_DESTINO[d])).toEqual(['Estoque Bom', 'Estoque Problema']);
    expect(MOTIVOS_ITEM.map((m) => ROTULO_MOTIVO[m])).toEqual([
      'Avariado',
      'Usado',
      'Divergente',
      'Incompleto',
      'Com defeito',
      'Ausente',
      'Outro',
    ]);
  });
});

describe('guardaVencida (E34: guardar no mesmo dia da decisão, fuso de São Paulo)', () => {
  const decisao = new Date('2026-12-03T15:00:00-03:00');

  it('no mesmo dia não vence, até 23:59:59.999', () => {
    expect(guardaVencida(decisao, new Date('2026-12-03T15:00:01-03:00'))).toBe(false);
    expect(guardaVencida(decisao, new Date('2026-12-03T23:59:59.999-03:00'))).toBe(false);
  });

  it('na virada do dia (00:00 de São Paulo) vence', () => {
    expect(guardaVencida(decisao, new Date('2026-12-04T00:00:00-03:00'))).toBe(true);
    expect(guardaVencida(decisao, new Date('2026-12-09T10:00:00-03:00'))).toBe(true);
  });

  it('decidida às 22h de São Paulo (já 01h UTC do dia seguinte) vence só à meia-noite local', () => {
    const noite = new Date('2026-12-03T22:00:00-03:00');
    expect(guardaVencida(noite, new Date('2026-12-04T01:30:00Z'))).toBe(false);
    expect(guardaVencida(noite, new Date('2026-12-04T03:00:00Z'))).toBe(true);
  });

  it('sem decisão não há prazo', () => {
    expect(guardaVencida(null, new Date())).toBe(false);
  });
});

describe('(E34) lerFluxoDasNovas: a chave do fluxo das devoluções novas', () => {
  it('só "2" liga o fluxo novo; ausente ou qualquer outro valor fica no antigo', async () => {
    const { lerFluxoDasNovas } = await import('./dominio');
    expect(lerFluxoDasNovas('2')).toBe(2);
    expect(lerFluxoDasNovas(' 2 ')).toBe(2);
    expect(lerFluxoDasNovas(undefined)).toBe(1);
    expect(lerFluxoDasNovas('')).toBe(1);
    expect(lerFluxoDasNovas('1')).toBe(1);
    expect(lerFluxoDasNovas('sim')).toBe(1);
    expect(lerFluxoDasNovas('22')).toBe(1);
  });
});
