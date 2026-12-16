import { empresasEAtiva } from '@/modules/empresas/escopo-servidor';
import { abrirPedido, listarPedidos } from '@/modules/suporte/cliente';
import { fotosDoFormulario, lerFormulario, prepararSuporte, resposta, respostaDoErro, textoValido, tipoValido } from '@/modules/suporte/http';
import { naoLidasEmCache, referenciaPermitida, telaDoCaminho, zerarCacheSuporte } from '@/modules/suporte/servidor';

export const dynamic = 'force-dynamic';

const REFERENCIA = /^(DEV|RF)-\d{1,9}$/;

/**
 * (extra, E39) GET: os pedidos da pessoa (só os abertos pelas Devoluções) e o total de não lidas; `?referencia=` filtra
 * pelo código; `?so=contador` traz só o número, guardado 60 s (o botão do cabeçalho consulta a cada 2 minutos).
 */
export async function GET(request: Request) {
  const ctx = await prepararSuporte(request);
  if (!ctx.ok) return ctx.resposta;
  const busca = new URL(request.url).searchParams;
  try {
    if (busca.get('so') === 'contador') {
      const naoLidas = await naoLidasEmCache(ctx.usuario.id, async () =>
        (await listarPedidos(ctx.opcoes, ctx.bitbrainId)).reduce((s, p) => s + p.nao_lidas, 0),
      );
      return resposta(200, { naoLidas });
    }
    const referencia = busca.get('referencia');
    if (referencia !== null && !REFERENCIA.test(referencia)) return resposta(200, { pedidos: [], naoLidas: 0 });
    const pedidos = await listarPedidos(ctx.opcoes, ctx.bitbrainId, referencia ? { referencia } : {});
    return resposta(200, { pedidos, naoLidas: pedidos.reduce((s, p) => s + p.nao_lidas, 0) });
  } catch (e) {
    return respostaDoErro(e);
  }
}

/** (extra, E39) POST (multipart: tipo, texto, referencia?, de, fotos): abre um pedido. */
export async function POST(request: Request) {
  const ctx = await prepararSuporte(request);
  if (!ctx.ok) return ctx.resposta;
  const form = await lerFormulario(request);
  const tipo = form && tipoValido(form.get('tipo'));
  const texto = form && textoValido(form.get('texto'));
  if (!form || !tipo || !texto) return resposta(400, { erro: 'Escolha o tipo e escreva o pedido (até 4000 caracteres).' });
  const fotos = await fotosDoFormulario(form);
  if (!fotos.ok) return fotos.resposta;
  const pedida = form.get('referencia');
  const referencia = await referenciaPermitida(ctx.db, ctx.usuario, typeof pedida === 'string' ? pedida : null);
  const de = form.get('de');
  const tela = telaDoCaminho(typeof de === 'string' ? de : '');
  const { ativa } = await empresasEAtiva(ctx.usuario);
  try {
    const { pedidoId } = await abrirPedido(ctx.opcoes, ctx.bitbrainId, {
      tipo,
      texto,
      referencia: referencia ?? undefined,
      tela: tela ?? undefined,
      empresa: ativa?.contaBitbrain ?? undefined,
      fotos: fotos.fotos,
    });
    zerarCacheSuporte(ctx.usuario.id);
    return resposta(201, { pedidoId });
  } catch (e) {
    return respostaDoErro(e);
  }
}
