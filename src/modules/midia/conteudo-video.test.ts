import { describe, expect, it } from 'vitest';
import { pareceVideoPelaAssinatura } from './conteudo-video';

function bytes(...valores: number[]): Uint8Array {
  return Uint8Array.from(valores);
}
function comFtyp(): Uint8Array {
  // 4 bytes de tamanho + "ftyp" + marca
  return bytes(0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32);
}

describe('pareceVideoPelaAssinatura (M4)', () => {
  it('aceita MP4/MOV (ftyp nos bytes 4..8)', () => {
    expect(pareceVideoPelaAssinatura(comFtyp())).toBe(true);
  });
  it('aceita Matroska/WebM (cabeçalho EBML)', () => {
    expect(pareceVideoPelaAssinatura(bytes(0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x00, 0x00, 0x00))).toBe(true);
  });
  it('recusa playlist HLS em texto (#EXTM3U)', () => {
    expect(pareceVideoPelaAssinatura(new TextEncoder().encode('#EXTM3U\n#EXT-X'))).toBe(false);
  });
  it('recusa SVG/HTML e bytes curtos', () => {
    expect(pareceVideoPelaAssinatura(new TextEncoder().encode('<svg xmlns'))).toBe(false);
    expect(pareceVideoPelaAssinatura(bytes(0x00, 0x01))).toBe(false);
  });
});
