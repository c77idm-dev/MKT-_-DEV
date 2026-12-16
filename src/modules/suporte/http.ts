import type { DbOuTx } from '@/db/client';
import { obterDb } from '@/db';
import { usuarioAtual } from '@/modules/auth/servidor';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { consultaPermitida } from '@/modules/chat/limite-consulta';
import { ErroSuporte, mensagemDoErro, type OpcoesSuporte } from './cliente';
import { configSuporte } from './config';
import { ID_ANEXO, MAXIMO_TEXTO, TIPOS_SUPORTE, type TipoSuporte } from './contrato';
import { bitbrainIdDoUsuario, conferirFotos, MENSAGEM_SEM_BITBRAIN } from './servidor';

/** (extra, E39) O que as rotas /api/suporte/* têm em comum: conferências na mesma ordem, cabeçalhos e erros. */

const CABECALHOS = { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' };

export function resposta(status: number, corpo: unknown, extras: Record<string, string> = {}): Response {
  return Response.json(corpo, { status, headers: { ...CABECALHOS, ...extras } });
}

export const naoEncontrado = () => resposta(404, { erro: 'Pedido não encontrado.' });

export type ContextoSuporte = { db: DbOuTx; usuario: UsuarioSessao; bitbrainId: string; opcoes: OpcoesSuporte };

/**
 * Ordem: chave desligada (404), sem sessão (401), outro site (403), sem conta do Bitbrain (403), consultas demais (429).
 * O `usuario_id` mandado ao Bitbrain é sempre o da sessão: nada que venha do navegador.
 */
export async function prepararSuporte(request: Request): Promise<{ ok: false; resposta: Response } | ({ ok: true } & ContextoSuporte)> {
  const config = configSuporte();
  if (!config.ligado) return { ok: false, resposta: resposta(404, { erro: 'Suporte desligado.' }) };
  const usuario = await usuarioAtual();
  if (!usuario) return { ok: false, resposta: resposta(401, { erro: 'Sua sessão terminou. Entre no sistema de novo.' }) };
  if (request.headers.get('sec-fetch-site') === 'cross-site') return { ok: false, resposta: resposta(403, { erro: 'Pedido de outro site recusado.' }) };
  const db = obterDb();
  const bitbrainId = await bitbrainIdDoUsuario(db, usuario.id);
  if (!bitbrainId) return { ok: false, resposta: resposta(403, { erro: MENSAGEM_SEM_BITBRAIN }) };
  const limite = consultaPermitida(`suporte:${usuario.id}`);
  if (!limite.ok) return { ok: false, resposta: resposta(429, { erro: 'Muitas consultas. Espere um pouco.' }, { 'retry-after': String(limite.esperarSegundos) }) };
  return { ok: true, db, usuario, bitbrainId, opcoes: { url: config.url, token: config.token, fetchFn: config.fetchFn } };
}

/** Erro do Bitbrain vira a mensagem da tela; o resto vira um aviso genérico, sem detalhe no log. */
export function respostaDoErro(e: unknown): Response {
  if (e instanceof ErroSuporte) {
    const status = e.motivo === 'fora_do_ar' || e.motivo === 'formato' ? 502 : e.status;
    return resposta(status, { erro: mensagemDoErro(e) }, e.status === 429 ? { 'retry-after': '60' } : {});
  }
  console.error('Suporte: erro inesperado', e instanceof Error ? e.name : 'desconhecido');
  return resposta(500, { erro: 'Não consegui falar com o suporte agora. Tente de novo.' });
}

export const idValido = (id: string): number | null => (/^\d{1,12}$/.test(id) ? Number(id) : null);

/** O id do anexo: 32 caracteres hex; outro formato dá 404 sem chamar o Bitbrain. */
export const idAnexoValido = (id: string): string | null => (ID_ANEXO.test(id) ? id : null);

export function textoValido(v: FormDataEntryValue | null): string | null {
  return typeof v === 'string' && v.trim().length > 0 && [...v].length <= MAXIMO_TEXTO ? v.trim() : null;
}

export function tipoValido(v: FormDataEntryValue | null): TipoSuporte | null {
  return TIPOS_SUPORTE.includes(v as TipoSuporte) ? (v as TipoSuporte) : null;
}

/** As fotos do formulário, já conferidas. Recusa: 413 para tamanho, 400 para quantidade e tipo. */
export async function fotosDoFormulario(form: FormData): Promise<{ ok: true; fotos: File[] } | { ok: false; resposta: Response }> {
  const fotos = form.getAll('fotos').filter((f): f is File => typeof f !== 'string' && f.size > 0);
  const conferidas = await conferirFotos(fotos);
  if (conferidas.ok) return { ok: true, fotos };
  const grande = conferidas.mensagem.includes('MB');
  return { ok: false, resposta: resposta(grande ? 413 : 400, { erro: conferidas.mensagem }) };
}

export async function lerFormulario(request: Request): Promise<FormData | null> {
  try {
    return await request.formData();
  } catch {
    return null;
  }
}
