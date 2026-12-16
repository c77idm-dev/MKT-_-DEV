import { open } from 'node:fs/promises';
import { ErroEnvio } from './erros-envio';

/**
 * (segurança, M4) O arquivo parece um container de vídeo pelos primeiros bytes (magic bytes), sem confiar no tipo declarado:
 * MP4/MOV/3GP têm "ftyp" nos bytes 4..8; Matroska/WebM começam com o cabeçalho EBML (1A 45 DF A3). Qualquer outra coisa
 * (playlist HLS/concat em texto, SVG, HTML, executável) dá false, e o transcode nem chega a abrir o conteúdo.
 */
export function pareceVideoPelaAssinatura(cabeca: Uint8Array): boolean {
  const b = cabeca;
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return true;
  if (b.length >= 8 && String.fromCharCode(...b.subarray(4, 8)) === 'ftyp') return true;
  return false;
}

/** Lê só os primeiros bytes do arquivo (o vídeo pode ter até 300 MB) e confere a assinatura. */
export async function conferirConteudoDoVideo(caminho: string): Promise<void> {
  const fh = await open(caminho);
  try {
    const buffer = Buffer.alloc(16);
    const { bytesRead } = await fh.read(buffer, 0, 16, 0);
    if (!pareceVideoPelaAssinatura(buffer.subarray(0, bytesRead))) {
      throw new ErroEnvio(415, 'O arquivo não é um vídeo válido. Grave o Vídeo de Prova pela câmera do sistema.');
    }
  } finally {
    await fh.close();
  }
}
