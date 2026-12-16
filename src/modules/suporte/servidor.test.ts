import { beforeEach, describe, expect, it, vi } from 'vitest';
import { conferirFotos, naoLidasEmCache, telaDoCaminho, zerarCacheSuporte } from './servidor';

const MB = 1024 * 1024;
const JPEG = [0xff, 0xd8, 0xff, 0xe0];
const GIF = [0x47, 0x49, 0x46, 0x38];
function foto(bytes: number, cabeca = JPEG, nome = 'foto.jpg', tipo = 'image/jpeg'): File {
  const corpo = new Uint8Array(bytes);
  corpo.set(cabeca);
  return new File([corpo], nome, { type: tipo });
}

beforeEach(() => zerarCacheSuporte());

describe('telaDoCaminho (extra, E39)', () => {
  it('tira códigos, uuids e números; sem barra inicial', () => {
    expect(telaDoCaminho('/fluxo/retiradas-full/RF-000013')).toBe('fluxo/retiradas-full');
    expect(telaDoCaminho('/fluxo/devolucoes/DEV-000874/conferencia')).toBe('fluxo/devolucoes/conferencia');
    expect(telaDoCaminho('/fluxo/x/3f2b6c1e-8c1d-4d1b-9a3e-2b1c0d9e8f7a/123')).toBe('fluxo/x');
  });

  it('raiz, vazio e lixo viram nulo', () => {
    expect(telaDoCaminho('/')).toBeNull();
    expect(telaDoCaminho('')).toBeNull();
    expect(telaDoCaminho('https://outro.site/x')).toBeNull();
  });

  it('só [a-z0-9_/-] e até 60 caracteres', () => {
    expect(telaDoCaminho('/Fluxo/Ação<script>')).toBe('fluxo/aoscript');
    const longo = telaDoCaminho(`/${'a'.repeat(200)}`);
    expect(longo).toHaveLength(60);
  });
});

describe('conferirFotos (extra, E39)', () => {
  it('aceita até 4 fotos que somam até 6 MB', async () => {
    expect(await conferirFotos([])).toEqual({ ok: true });
    expect(await conferirFotos([foto(1.9 * MB), foto(1.9 * MB), foto(1.9 * MB)])).toEqual({ ok: true });
  });

  it('recusa 5 fotos', async () => {
    expect(await conferirFotos([1, 2, 3, 4, 5].map(() => foto(1000)))).toEqual({ ok: false, mensagem: 'Mande até 4 fotos.' });
  });

  it('confere o tipo pelos primeiros bytes', async () => {
    expect(await conferirFotos([foto(1000, GIF)])).toEqual({ ok: false, mensagem: 'Só fotos JPEG, PNG ou WebP.' });
  });

  it('recusa foto acima de 5 MB', async () => {
    expect(await conferirFotos([foto(5.1 * MB)])).toEqual({ ok: false, mensagem: 'Foto grande demais (até 5 MB).' });
  });

  it('deixa folga para o texto e os separadores: fotos com 6 MB menos 10 KB já não cabem no nginx', async () => {
    const quase = (6 * MB - 10 * 1024) / 4;
    expect(await conferirFotos([foto(quase), foto(quase), foto(quase), foto(quase)])).toEqual({
      ok: false,
      mensagem: 'As fotos passam de 6 MB juntas. Mande menos fotos.',
    });
  });

  it('recusa o conjunto acima de 6 MB', async () => {
    expect(await conferirFotos([foto(1.6 * MB), foto(1.6 * MB), foto(1.6 * MB), foto(1.6 * MB)])).toEqual({
      ok: false,
      mensagem: 'As fotos passam de 6 MB juntas. Mande menos fotos.',
    });
  });
});

describe('naoLidasEmCache (extra, E39)', () => {
  it('guarda por 60 s por pessoa', async () => {
    const buscar = vi.fn().mockResolvedValueOnce(2).mockResolvedValueOnce(5);
    expect(await naoLidasEmCache('u1', buscar, 0)).toBe(2);
    expect(await naoLidasEmCache('u1', buscar, 59_000)).toBe(2);
    expect(buscar).toHaveBeenCalledTimes(1);
    expect(await naoLidasEmCache('u1', buscar, 61_000)).toBe(5);
    expect(buscar).toHaveBeenCalledTimes(2);
  });

  it('uma pessoa não vê o número da outra', async () => {
    await naoLidasEmCache('u1', async () => 3, 0);
    expect(await naoLidasEmCache('u2', async () => 0, 0)).toBe(0);
  });

  it('zerar o cache de uma pessoa (depois de enviar ou ler) busca de novo só para ela', async () => {
    await naoLidasEmCache('u1', async () => 0, 0);
    await naoLidasEmCache('u2', async () => 4, 0);
    zerarCacheSuporte('u1');
    expect(await naoLidasEmCache('u1', async () => 1, 1000)).toBe(1);
    expect(await naoLidasEmCache('u2', async () => 9, 1000)).toBe(4);
  });

  it('erro na busca não fica guardado', async () => {
    await expect(naoLidasEmCache('u1', async () => Promise.reject(new Error('fora')), 0)).rejects.toThrow('fora');
    expect(await naoLidasEmCache('u1', async () => 1, 1000)).toBe(1);
  });
});
