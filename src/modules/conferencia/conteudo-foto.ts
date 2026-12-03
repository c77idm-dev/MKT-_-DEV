import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { ErroEnvio } from '@/modules/midia/erros-envio';

/** (extra, E34, R5) O mesmo limite do processamento (`carimbo.ts`): acima disso a foto nem é aberta. */
export const LIMITE_PIXELS_FOTO = 50_000_000;

/**
 * (extra, E34, contrato R5) O tipo da foto pelos primeiros bytes do arquivo (magic bytes), sem confiar no que o celular
 * declarou: JPEG (FF D8 FF), PNG (89 50 4E 47 0D 0A 1A 0A) ou WebP ("RIFF" … "WEBP"). Qualquer outra coisa (SVG, HTML,
 * executável) dá null.
 */
export function tipoPelaAssinatura(cabeca: Uint8Array): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  const b = cabeca;
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((v, i) => b[i] === v)) return 'image/png';
  const texto = (de: number, ate: number) => String.fromCharCode(...b.subarray(de, ate));
  if (b.length >= 12 && texto(0, 4) === 'RIFF' && texto(8, 12) === 'WEBP') return 'image/webp';
  return null;
}

/**
 * (extra, E34, contrato R5) Confere o arquivo recebido antes de registrar a foto: assinatura de JPEG, PNG ou WebP e o
 * tamanho em pixels (largura × altura) dentro do limite. O EXIF (e o GPS) sai no processamento (`carimbo.ts`, que reescreve
 * o JPEG sem metadados); o nome em disco é do servidor (tus e `chaveEvidencia`).
 */
export async function conferirConteudoDaFoto(caminho: string): Promise<void> {
  // A foto já passou pelo limite de 15 MB: lida inteira na memória (o sharp não segura o arquivo aberto).
  const conteudo = await readFile(caminho);
  if (!tipoPelaAssinatura(conteudo.subarray(0, 16))) throw new ErroEnvio(415, 'O arquivo não é uma foto JPEG, PNG ou WebP. Tire a foto de novo pela câmera.');
  let largura = 0;
  let altura = 0;
  try {
    const m = await sharp(conteudo, { limitInputPixels: false }).metadata();
    largura = m.width ?? 0;
    altura = m.height ?? 0;
  } catch {
    throw new ErroEnvio(415, 'Não foi possível ler esta foto. Tire de novo pela câmera.');
  }
  if (largura <= 0 || altura <= 0) throw new ErroEnvio(415, 'Não foi possível ler esta foto. Tire de novo pela câmera.');
  if (largura * altura > LIMITE_PIXELS_FOTO) throw new ErroEnvio(413, 'Foto com resolução alta demais. Tire de novo pela câmera do sistema.');
}
