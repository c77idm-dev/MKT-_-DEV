import { CAMINHO_SUPORTE, MAXIMO_ANEXOS, MAXIMO_TEXTO, TIPOS_SUPORTE, type AnexoSuporte, type MensagemSuporte, type MotivoErroSuporte, type PedidoResumo, type TipoSuporte } from '@/modules/suporte/contrato';
import { USUARIO_FALSO_DESLIGADO, USUARIO_FALSO_FORA_DO_AR } from './falso';

/**
 * (extra, E39) As rotas de suporte do Bitbrain falso, em memória (contrato: docs/integracao/pedido-bitbrain-suporte.md).
 * Só para testes e e2e: segue o mesmo texto que o Bitbrain de verdade.
 */

/** Este usuário sempre recebe 429 limite_pessoa. */
export const USUARIO_FALSO_SUPORTE_LIMITE = '429';
/** Texto com este gatilho faz o suporte falso responder na hora (o e2e usa para ver o contador de não lidas). */
export const GATILHO_RESPOSTA_FALSA = '#responder';

const LIMITE_FOTO = 5 * 1024 * 1024;
const LIMITE_ARQUIVO = 10 * 1024 * 1024;

type Pedido = Omit<PedidoResumo, 'nao_lidas'> & { usuario: string; mensagens: MensagemSuporte[]; lidasAte: number };
type Anexo = AnexoSuporte & { usuario: string; bytes: Uint8Array };

const estado = { proximo: 1, pedidos: new Map<number, Pedido>(), anexos: new Map<string, Anexo>() };

export function zerarSuporteFalso(): void {
  estado.proximo = 1;
  estado.pedidos.clear();
  estado.anexos.clear();
}

/** Como o Bitbrain: ISO 8601 em UTC, cortada no segundo ("2026-12-15T18:30:42Z"). */
const agora = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
/** Como o Bitbrain: id do anexo em texto, 32 caracteres hex. */
const idDeAnexo = () => crypto.randomUUID().replaceAll('-', '');
const json = (corpo: unknown, status = 200, extras: Record<string, string> = {}) =>
  new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json', ...extras } });
const erro = (status: number, motivo: MotivoErroSuporte, texto: string, extras: Record<string, string> = {}) => json({ erro: texto, motivo }, status, extras);

function resumo(p: Pedido): PedidoResumo {
  const naoLidas = p.mensagens.filter((m) => m.autor !== 'usuario' && m.id > p.lidasAte).length;
  return { id: p.id, tipo: p.tipo, titulo: p.titulo, status: p.status, referencia: p.referencia, tela: p.tela, nao_lidas: naoLidas, atualizada_em: p.atualizada_em };
}

function mensagemNova(autor: MensagemSuporte['autor'], texto: string, anexos: AnexoSuporte[] = []): MensagemSuporte {
  return { id: estado.proximo++, autor, texto, criada_em: agora(), anexos };
}

/** Tipo pelo conteúdo (como o Bitbrain): foto JPEG, PNG ou WebP; PDF. Outro conteúdo: recusado. */
function tipoPeloConteudo(b: Uint8Array): string | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (String.fromCharCode(...b.slice(0, 4)) === 'RIFF' && String.fromCharCode(...b.slice(8, 12)) === 'WEBP') return 'image/webp';
  if (String.fromCharCode(...b.slice(0, 4)) === '%PDF') return 'application/pdf';
  return null;
}

async function lerAnexos(f: FormData, usuario: string): Promise<AnexoSuporte[] | Response> {
  const arquivos = f.getAll('anexos').filter((a): a is File => typeof a !== 'string');
  if (arquivos.length > MAXIMO_ANEXOS) return erro(400, 'campo', 'até 4 anexos');
  const lidos: AnexoSuporte[] = [];
  for (const a of arquivos) {
    const bytes = new Uint8Array(await a.arrayBuffer());
    const tipo = tipoPeloConteudo(bytes);
    if (!tipo) return erro(400, 'campo', 'tipo de arquivo não aceito');
    if (bytes.length > (tipo.startsWith('image/') ? LIMITE_FOTO : LIMITE_ARQUIVO)) return erro(413, 'arquivo_grande', 'arquivo grande demais');
    const anexo: Anexo = { id: idDeAnexo(), nome: a.name || 'anexo', tipo, tamanho: bytes.length, usuario, bytes };
    estado.anexos.set(anexo.id, anexo);
    lidos.push({ id: anexo.id, nome: anexo.nome, tipo: anexo.tipo, tamanho: anexo.tamanho });
  }
  return lidos;
}

function textoValido(v: FormDataEntryValue | null): string | null {
  return typeof v === 'string' && v.trim().length > 0 && [...v].length <= MAXIMO_TEXTO ? v : null;
}

/** A conferência de toda rota: usuario_id válido, conta ativa, fora do ar e limite. */
function conferirUsuario(usuario: string | null): Response | null {
  if (!usuario || !/^\d{1,12}$/.test(usuario)) return erro(400, 'campo', 'usuario_id inválido');
  if (usuario === USUARIO_FALSO_FORA_DO_AR) return json({ erro: 'rota fora do ar' }, 502);
  if (usuario === USUARIO_FALSO_DESLIGADO) return erro(403, 'conta_inativa', 'conta inativa');
  if (usuario === USUARIO_FALSO_SUPORTE_LIMITE) return erro(429, 'limite_pessoa', 'muitos envios', { 'retry-after': '60' });
  return null;
}

const naoEncontrado = () => erro(404, 'nao_encontrado', 'não encontrado');

/** Só para testes: a equipe responde ao pedido (soma uma não lida). */
export function responderComoSuporteFalso(pedidoId: number, texto: string): void {
  const p = estado.pedidos.get(pedidoId);
  if (!p) throw new Error(`pedido falso ${pedidoId} não existe`);
  p.mensagens.push(mensagemNova('suporte', texto));
  p.status = 'andamento';
  p.atualizada_em = agora();
}

/** Só para testes: a equipe resolve o pedido. */
export function resolverPedidoFalso(pedidoId: number): void {
  const p = estado.pedidos.get(pedidoId);
  if (!p) throw new Error(`pedido falso ${pedidoId} não existe`);
  p.status = 'resolvida';
  p.atualizada_em = agora();
}

/** Chamado pelo fetchBitbrainFalso (token já conferido) para todo caminho sob /integracao/devolucoes/suporte. */
export async function respostaSuporteFalso(url: URL, init?: RequestInit): Promise<Response> {
  const metodo = (init?.method ?? 'GET').toUpperCase();
  const resto = url.pathname.slice(CAMINHO_SUPORTE.length);
  const form = metodo === 'POST' ? await new Request(url, { method: 'POST', body: init?.body, headers: init?.headers }).formData() : null;
  const usuario = form ? (form.get('usuario_id') as string | null) : url.searchParams.get('usuario_id');
  const recusa = conferirUsuario(usuario);
  if (recusa) return recusa;
  const dono = usuario as string;

  if (resto === '/pedidos' && metodo === 'GET') {
    const referencia = url.searchParams.get('referencia');
    const pedidos = [...estado.pedidos.values()]
      .filter((p) => p.usuario === dono && (!referencia || p.referencia === referencia))
      .sort((a, b) => b.atualizada_em.localeCompare(a.atualizada_em) || b.id - a.id)
      .slice(0, 100)
      .map(resumo);
    return json({ pedidos });
  }

  if (resto === '/pedidos' && metodo === 'POST' && form) {
    const tipo = form.get('tipo');
    const texto = textoValido(form.get('texto'));
    if (!TIPOS_SUPORTE.includes(tipo as TipoSuporte) || !texto) return erro(400, 'campo', 'tipo ou texto inválido');
    const referencia = form.get('referencia');
    const tela = form.get('tela');
    if (referencia !== null && !/^[A-Z]{2,5}-\d{1,9}$/.test(String(referencia))) return erro(400, 'campo', 'referencia inválida');
    if (tela !== null && !/^[a-z0-9_/-]{1,60}$/.test(String(tela))) return erro(400, 'campo', 'tela inválida');
    const anexos = await lerAnexos(form, dono);
    if (anexos instanceof Response) return anexos;
    const id = estado.proximo++;
    const mensagem = mensagemNova('usuario', texto, anexos);
    const p: Pedido = {
      id,
      usuario: dono,
      tipo: tipo as TipoSuporte,
      titulo: texto.trim().slice(0, 120),
      status: 'aberta',
      referencia: referencia === null ? null : String(referencia),
      tela: tela === null ? null : String(tela),
      atualizada_em: agora(),
      mensagens: [mensagem],
      lidasAte: 0,
    };
    estado.pedidos.set(id, p);
    if (texto.includes(GATILHO_RESPOSTA_FALSA)) responderComoSuporteFalso(id, 'Recebemos o seu pedido. (resposta do suporte falso)');
    return json({ pedido_id: id, mensagem }, 201);
  }

  const conversa = /^\/pedidos\/(\d{1,12})\/mensagens$/.exec(resto);
  if (conversa) {
    const p = estado.pedidos.get(Number(conversa[1]));
    if (!p || p.usuario !== dono) return naoEncontrado();
    if (metodo === 'GET') {
      p.lidasAte = Math.max(p.lidasAte, ...p.mensagens.map((m) => m.id));
      return json({ pedido: resumo(p), mensagens: p.mensagens });
    }
    if (metodo === 'POST' && form) {
      if (p.status === 'resolvida') return erro(409, 'resolvido', 'pedido resolvido');
      const texto = textoValido(form.get('texto'));
      if (!texto) return erro(400, 'campo', 'texto inválido');
      const anexos = await lerAnexos(form, dono);
      if (anexos instanceof Response) return anexos;
      const mensagem = mensagemNova('usuario', texto, anexos);
      p.mensagens.push(mensagem);
      p.atualizada_em = agora();
      return json({ mensagem }, 201);
    }
  }

  const anexo = /^\/anexos\/([0-9a-f]{32})$/.exec(resto);
  if (anexo && metodo === 'GET') {
    const a = estado.anexos.get(anexo[1]);
    if (!a || a.usuario !== dono) return naoEncontrado();
    return new Response(new Blob([a.bytes as Uint8Array<ArrayBuffer>]), { status: 200, headers: { 'content-type': a.tipo } });
  }

  return json({ detail: 'Not Found' }, 404);
}
