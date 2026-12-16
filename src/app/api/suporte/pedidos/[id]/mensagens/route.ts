import { conversaDoPedido, responderPedido } from '@/modules/suporte/cliente';
import { fotosDoFormulario, idValido, lerFormulario, naoEncontrado, prepararSuporte, resposta, respostaDoErro, textoValido } from '@/modules/suporte/http';
import { zerarCacheSuporte } from '@/modules/suporte/servidor';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

/** (extra, E39) GET: a conversa do pedido (o Bitbrain marca as respostas como lidas). Pedido de outra pessoa: 404. */
export async function GET(request: Request, { params }: Params) {
  const ctx = await prepararSuporte(request);
  if (!ctx.ok) return ctx.resposta;
  const id = idValido((await params).id);
  if (id === null) return naoEncontrado();
  try {
    const conversa = await conversaDoPedido(ctx.opcoes, ctx.bitbrainId, id);
    // Abrir a conversa marca as respostas como lidas no Bitbrain: o número do cabeçalho muda na próxima consulta.
    zerarCacheSuporte(ctx.usuario.id);
    return resposta(200, conversa);
  } catch (e) {
    return respostaDoErro(e);
  }
}

/** (extra, E39) POST (multipart: texto, fotos): responde no pedido. Resolvido: 409. */
export async function POST(request: Request, { params }: Params) {
  const ctx = await prepararSuporte(request);
  if (!ctx.ok) return ctx.resposta;
  const id = idValido((await params).id);
  if (id === null) return naoEncontrado();
  const form = await lerFormulario(request);
  const texto = form && textoValido(form.get('texto'));
  if (!form || !texto) return resposta(400, { erro: 'Escreva a mensagem (até 4000 caracteres).' });
  const fotos = await fotosDoFormulario(form);
  if (!fotos.ok) return fotos.resposta;
  try {
    await responderPedido(ctx.opcoes, ctx.bitbrainId, id, { texto, fotos: fotos.fotos });
    zerarCacheSuporte(ctx.usuario.id);
    return resposta(201, {});
  } catch (e) {
    return respostaDoErro(e);
  }
}
