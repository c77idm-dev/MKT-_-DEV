import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conferirConteudoDaFoto, tipoPelaAssinatura } from './conteudo-foto';

let pasta: string;
beforeAll(async () => {
  pasta = await mkdtemp(join(tmpdir(), 'foto-'));
});
afterAll(async () => {
  await rm(pasta, { recursive: true, force: true });
});

async function arquivo(nome: string, conteudo: Buffer): Promise<string> {
  const caminho = join(pasta, nome);
  await writeFile(caminho, conteudo);
  return caminho;
}
const imagem = (formato: 'jpeg' | 'png' | 'webp', largura = 900, altura = 600) =>
  sharp({ create: { width: largura, height: altura, channels: 3, background: { r: 10, g: 120, b: 90 } } })[formato]().toBuffer();

describe('tipoPelaAssinatura (contrato R5: magic bytes)', () => {
  it('reconhece JPEG, PNG e WebP pelos primeiros bytes', async () => {
    expect(tipoPelaAssinatura(await imagem('jpeg'))).toBe('image/jpeg');
    expect(tipoPelaAssinatura(await imagem('png'))).toBe('image/png');
    expect(tipoPelaAssinatura(await imagem('webp'))).toBe('image/webp');
  });

  it('recusa SVG, HTML e bytes quaisquer, mesmo que o celular diga "image/jpeg"', () => {
    expect(tipoPelaAssinatura(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
    expect(tipoPelaAssinatura(Buffer.from('<html><script>alert(1)</script>'))).toBeNull();
    expect(tipoPelaAssinatura(Buffer.from('jpeg-de-mentira'))).toBeNull();
    expect(tipoPelaAssinatura(Buffer.alloc(0))).toBeNull();
  });
});

describe('conferirConteudoDaFoto', () => {
  it('aceita a foto de verdade', async () => {
    await expect(conferirConteudoDaFoto(await arquivo('ok.jpg', await imagem('jpeg')))).resolves.toBeUndefined();
    await expect(conferirConteudoDaFoto(await arquivo('ok.webp', await imagem('webp')))).resolves.toBeUndefined();
  });

  it('recusa o que não é foto (415) e a foto acima do limite de pixels (413)', async () => {
    await expect(conferirConteudoDaFoto(await arquivo('falsa.jpg', Buffer.from('<svg></svg>')))).rejects.toMatchObject({ status: 415 });
    // Cabeçalho de JPEG com o resto quebrado: a assinatura passa, a leitura não.
    await expect(conferirConteudoDaFoto(await arquivo('quebrada.jpg', Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x01, 0x02])))).rejects.toMatchObject({ status: 415 });
    const gigante = await sharp({ create: { width: 10_000, height: 6_000, channels: 3, background: { r: 0, g: 0, b: 0 } } })
      .png({ compressionLevel: 9 })
      .toBuffer();
    await expect(conferirConteudoDaFoto(await arquivo('gigante.png', gigante))).rejects.toMatchObject({ status: 413 });
  });
});
