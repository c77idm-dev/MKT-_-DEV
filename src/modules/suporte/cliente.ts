import type { z } from 'zod';
import {
  CAMINHO_SUPORTE,
  esquemaConversa,
  esquemaCriado,
  esquemaErro,
  esquemaListaPedidos,
  type ConversaSuporte,
  type MotivoErroSuporte,
  type PedidoResumo,
  type TipoSuporte,
} from './contrato';

/**
 * (extra, E39) As chamadas às rotas de suporte do Bitbrain (docs/integracao/pedido-bitbrain-suporte.md). Só o servidor
 * chama: o token nunca vai ao navegador. No log, só o caminho sem a query, o código HTTP e o tempo; nunca o texto, os
 * anexos, o token nem o usuario_id.
 */
export type OpcoesSuporte = { url: string; token: string; fetchFn?: typeof fetch; timeoutMs?: number };
export const TIMEOUT_SUPORTE_MS = 5_000;

export type MotivoSuporte = MotivoErroSuporte | 'fora_do_ar' | 'formato';

export class ErroSuporte extends Error {
  readonly status: number;
  readonly motivo: MotivoSuporte;

  constructor(status: number, motivo: MotivoSuporte) {
    super(`Suporte do Bitbrain: ${motivo} (HTTP ${status})`);
    this.name = 'ErroSuporte';
    this.status = status;
    this.motivo = motivo;
  }
}

const MENSAGENS: Record<MotivoSuporte, string> = {
  fora_do_ar: 'O suporte não respondeu. Tente de novo em instantes.',
  formato: 'O suporte não respondeu. Tente de novo em instantes.',
  conta_inativa: 'Sua conta no Bitbrain não está ativa para o suporte.',
  limite_pessoa: 'Muitos envios. Espere um minuto.',
  limite_token: 'O suporte está ocupado. Tente de novo em instantes.',
  resolvido: 'Pedido resolvido. Se precisar, abra um novo.',
  arquivo_grande: 'Foto grande demais (até 5 MB).',
  nao_encontrado: 'Pedido não encontrado.',
  campo: 'Não consegui enviar. Confira o texto e as fotos.',
  origem: 'Não consegui enviar. Confira o texto e as fotos.',
};

export function mensagemDoErro(e: ErroSuporte): string {
  return MENSAGENS[e.motivo];
}

type Chamada = { caminho: string; query?: Record<string, string | undefined>; corpo?: FormData };

async function chamar(o: OpcoesSuporte, c: Chamada): Promise<Response> {
  const url = new URL(`${o.url.replace(/\/+$/, '')}${CAMINHO_SUPORTE}${c.caminho}`);
  for (const [k, v] of Object.entries(c.query ?? {})) if (v !== undefined) url.searchParams.set(k, v);
  const inicio = Date.now();
  let r: Response;
  try {
    r = await (o.fetchFn ?? fetch)(url.toString(), {
      method: c.corpo ? 'POST' : 'GET',
      headers: { authorization: `Bearer ${o.token}`, accept: 'application/json' },
      body: c.corpo,
      signal: AbortSignal.timeout(o.timeoutMs ?? TIMEOUT_SUPORTE_MS),
      cache: 'no-store',
    });
  } catch {
    console.error('Suporte do Bitbrain sem resposta', { caminho: `${CAMINHO_SUPORTE}${c.caminho}`, ms: Date.now() - inicio });
    throw new ErroSuporte(0, 'fora_do_ar');
  }
  if (r.ok) return r;
  const corpo: unknown = await r.json().catch(() => null);
  const lido = esquemaErro.safeParse(corpo);
  // 413 em HTML: o nginx do Bitbrain cortou o corpo antes do sistema (contrato do Bitbrain, item 4).
  const motivo = lido.success ? lido.data.motivo : r.status === 413 ? 'arquivo_grande' : undefined;
  // Toda recusa vai ao log (caminho, código, motivo e tempo): um token trocado na VPS aparece no `docker logs`.
  console.error('Suporte do Bitbrain recusou', { caminho: `${CAMINHO_SUPORTE}${c.caminho}`, status: r.status, motivo, ms: Date.now() - inicio });
  // Token errado (401), barreira de Origin e "campo" numa consulta são falha de configuração ou do sistema, não da
  // pessoa: a tela mostra "o suporte não respondeu" em vez de "confira o texto".
  if (!motivo || r.status === 401 || motivo === 'origem' || (motivo === 'campo' && !c.corpo)) throw new ErroSuporte(r.status, 'fora_do_ar');
  throw new ErroSuporte(r.status, motivo);
}

async function lerJson<T extends z.ZodTypeAny>(r: Response, esquema: T): Promise<z.infer<T>> {
  const lido = esquema.safeParse(await r.json().catch(() => null));
  if (!lido.success) throw new ErroSuporte(r.status, 'formato');
  return lido.data;
}

function formulario(usuarioId: string, campos: Record<string, string | undefined>, fotos: File[]): FormData {
  const f = new FormData();
  f.set('usuario_id', usuarioId);
  for (const [k, v] of Object.entries(campos)) if (v !== undefined) f.set(k, v);
  for (const foto of fotos) f.append('anexos', foto, foto.name);
  return f;
}

export async function listarPedidos(o: OpcoesSuporte, usuarioId: string, filtro: { referencia?: string } = {}): Promise<PedidoResumo[]> {
  const r = await chamar(o, { caminho: '/pedidos', query: { usuario_id: usuarioId, referencia: filtro.referencia } });
  return (await lerJson(r, esquemaListaPedidos)).pedidos;
}

export async function abrirPedido(
  o: OpcoesSuporte,
  usuarioId: string,
  dados: { tipo: TipoSuporte; texto: string; referencia?: string; tela?: string; empresa?: string; fotos: File[] },
): Promise<{ pedidoId: number }> {
  const corpo = formulario(usuarioId, { tipo: dados.tipo, texto: dados.texto, referencia: dados.referencia, tela: dados.tela, empresa: dados.empresa }, dados.fotos);
  const r = await chamar(o, { caminho: '/pedidos', corpo });
  return { pedidoId: (await lerJson(r, esquemaCriado)).pedido_id };
}

export async function conversaDoPedido(o: OpcoesSuporte, usuarioId: string, pedidoId: number): Promise<ConversaSuporte> {
  const r = await chamar(o, { caminho: `/pedidos/${pedidoId}/mensagens`, query: { usuario_id: usuarioId } });
  return lerJson(r, esquemaConversa);
}

export async function responderPedido(o: OpcoesSuporte, usuarioId: string, pedidoId: number, dados: { texto: string; fotos: File[] }): Promise<void> {
  await chamar(o, { caminho: `/pedidos/${pedidoId}/mensagens`, corpo: formulario(usuarioId, { texto: dados.texto }, dados.fotos) });
}

/** O anexo como veio (corpo e Content-Type); quem chama confere o tipo antes de repassar. */
export async function baixarAnexo(o: OpcoesSuporte, usuarioId: string, anexoId: string): Promise<Response> {
  return chamar(o, { caminho: `/anexos/${anexoId}`, query: { usuario_id: usuarioId } });
}
