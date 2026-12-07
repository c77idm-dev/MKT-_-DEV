import { describe, expect, it } from 'vitest';
import { formatarBytes, somarEspaco } from './espaco-midia';

describe('estimativa de espaço das mídias (R11-c)', () => {
  it('soma os tipos e tira a média por devolução', () => {
    const r = somarEspaco(
      [
        { tipo: 'PROD_FRENTE', arquivos: 2, bytes: 3_000_000 },
        { tipo: 'VIDEO_PROVA', arquivos: 1, bytes: 9_000_000 },
      ],
      2,
    );
    expect(r).toMatchObject({ bytes: 12_000_000, devolucoes: 2, mediaPorDevolucao: 6_000_000 });
    expect(somarEspaco([], 0).mediaPorDevolucao).toBe(0);
  });

  it('(E35) as retiradas somam no total e por tipo, mas não na média por devolução', () => {
    const r = somarEspaco([{ tipo: 'PROD_FRENTE', arquivos: 2, bytes: 3_000_000 }], 1, {
      porTipo: [
        { tipo: 'ETIQ_1', arquivos: 1, bytes: 500_000 },
        { tipo: 'PROD_FRENTE', arquivos: 4, bytes: 2_000_000 },
      ],
      quantidade: 2,
    });
    expect(r).toEqual({
      porTipo: [
        { tipo: 'ETIQ_1', arquivos: 1, bytes: 500_000 },
        { tipo: 'PROD_FRENTE', arquivos: 6, bytes: 5_000_000 },
      ],
      bytes: 5_500_000,
      devolucoes: 1,
      mediaPorDevolucao: 3_000_000,
      retiradas: 2,
      bytesRetiradas: 2_500_000,
    });
    expect(somarEspaco([], 0)).toMatchObject({ retiradas: 0, bytesRetiradas: 0 });
  });

  it('formata em pt-BR, base 1024', () => {
    expect(formatarBytes(0)).toBe('0 bytes');
    expect(formatarBytes(1536)).toBe('1,5 KB');
    expect(formatarBytes(5 * 1024 * 1024)).toBe('5 MB');
    expect(formatarBytes(1.25 * 1024 ** 3)).toBe('1,3 GB');
  });
});
