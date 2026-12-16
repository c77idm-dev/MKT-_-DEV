import { and, eq, isNull } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { devolucoes, retiradasFull, usuarios } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { exigirAcessoDevolucao, exigirAcessoRetirada } from '@/modules/empresas/acesso';
import { ErroEmpresa } from '@/modules/empresas/tipos';
import { LIMITE_FOTOS_JUNTAS_BYTES, MAXIMO_ANEXOS, MENSAGEM_FOTOS_GRANDES, MENSAGEM_TIPO_FOTO } from './contrato';

/** (extra, E39) As regras do lado das Devoluções no suporte (spec E39, 6.2 e 6.4). */

export const MENSAGEM_SEM_BITBRAIN = 'Entre pelo Bitbrain para falar com o suporte.';
export const LIMITE_FOTO_BYTES = 5 * 1024 * 1024;
/** As fotos juntas cabem no limite do nginx com folga para o texto (ver `LIMITE_FOTOS_JUNTAS_BYTES`). */
export const LIMITE_ENVIO_BYTES = LIMITE_FOTOS_JUNTAS_BYTES;

/** O id da pessoa no Bitbrain (gravado pela entrada sem segunda senha). Só dígitos, até 12; senão, sem conta ligada. */
export async function bitbrainIdDoUsuario(db: DbOuTx, usuarioId: string): Promise<string | null> {
  const [u] = await db.select({ bitbrainId: usuarios.bitbrainId }).from(usuarios).where(eq(usuarios.id, usuarioId));
  const id = u?.bitbrainId?.trim() ?? '';
  return /^\d{1,12}$/.test(id) ? id : null;
}

const SEGMENTO_DE_REGISTRO = /^([a-z]{2,5}-\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d+)$/i;

/** A tela de onde o pedido saiu, sem códigos, uuids nem números (ex.: /fluxo/retiradas-full/RF-000013 → fluxo/retiradas-full). */
export function telaDoCaminho(caminho: string): string | null {
  if (!caminho.startsWith('/') || caminho.startsWith('//')) return null;
  const segmentos = caminho
    .split(/[?#]/)[0]
    .split('/')
    .filter((s) => s && !SEGMENTO_DE_REGISTRO.test(s))
    .map((s) => s.toLowerCase().replace(/[^a-z0-9_-]/g, ''))
    .filter(Boolean);
  const tela = segmentos.join('/').slice(0, 60).replace(/\/+$/, '');
  return tela || null;
}

/**
 * O código do registro só vai no pedido se a pessoa enxerga esse registro (mesma regra da conversa). Fora disso (outra
 * empresa, apagado, inexistente, formato errado): `null`, sem erro, para não revelar se o código existe.
 */
export async function referenciaPermitida(db: DbOuTx, usuario: UsuarioSessao, codigo: string | null): Promise<string | null> {
  if (!codigo || !/^(DEV|RF)-\d{1,9}$/.test(codigo)) return null;
  try {
    if (codigo.startsWith('DEV-')) {
      const [d] = await db.select({ id: devolucoes.id }).from(devolucoes).where(and(eq(devolucoes.codigo, codigo), isNull(devolucoes.apagadaEm)));
      if (!d) return null;
      await exigirAcessoDevolucao(db, usuario, d.id);
    } else {
      const [r] = await db.select({ id: retiradasFull.id }).from(retiradasFull).where(and(eq(retiradasFull.codigo, codigo), isNull(retiradasFull.apagadaEm)));
      if (!r) return null;
      await exigirAcessoRetirada(db, usuario, r.id);
    }
    return codigo;
  } catch (e) {
    if (e instanceof ErroEmpresa) return null;
    throw e;
  }
}

async function ehFotoAceita(f: File): Promise<boolean> {
  const b = new Uint8Array(await f.slice(0, 12).arrayBuffer());
  const ascii = (i: number, j: number) => String.fromCharCode(...b.slice(i, j));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return true;
  if (b[0] === 0x89 && ascii(1, 4) === 'PNG') return true;
  return ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP';
}

/** Até 4 fotos JPEG, PNG ou WebP (pelo conteúdo), até 5 MB cada e 6 MB juntas. */
export async function conferirFotos(fotos: File[]): Promise<{ ok: true } | { ok: false; mensagem: string }> {
  if (fotos.length > MAXIMO_ANEXOS) return { ok: false, mensagem: 'Mande até 4 fotos.' };
  for (const f of fotos) if (!(await ehFotoAceita(f))) return { ok: false, mensagem: MENSAGEM_TIPO_FOTO };
  if (fotos.some((f) => f.size > LIMITE_FOTO_BYTES)) return { ok: false, mensagem: 'Foto grande demais (até 5 MB).' };
  if (fotos.reduce((s, f) => s + f.size, 0) > LIMITE_ENVIO_BYTES) return { ok: false, mensagem: MENSAGEM_FOTOS_GRANDES };
  return { ok: true };
}

const CACHE_MS = 60_000;
const cache = new Map<string, { valor: number; ate: number }>();

/** O número de respostas novas do cabeçalho, guardado 60 s por pessoa (não chama o Bitbrain a cada tela). Erro não fica guardado. */
export async function naoLidasEmCache(usuarioId: string, buscar: () => Promise<number>, agora: number = Date.now()): Promise<number> {
  const guardado = cache.get(usuarioId);
  if (guardado && guardado.ate > agora) return guardado.valor;
  const valor = await buscar();
  cache.set(usuarioId, { valor, ate: agora + CACHE_MS });
  return valor;
}

/** Sem pessoa, limpa tudo (testes). Com pessoa, só o número dela: depois de abrir, responder ou ler um pedido. */
export function zerarCacheSuporte(usuarioId?: string): void {
  if (usuarioId === undefined) cache.clear();
  else cache.delete(usuarioId);
}
