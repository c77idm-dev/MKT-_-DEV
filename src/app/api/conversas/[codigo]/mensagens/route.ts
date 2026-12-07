import { obterDb } from '@/db';
import { pode } from '@/modules/auth/permissoes';
import { usuarioAtual } from '@/modules/auth/servidor';
import { ErroChat, lerDepois, normalizarCodigoConversa, perfilDaConversa, tipoDoCodigoConversa } from '@/modules/chat/dominio';
import { consultaPermitida } from '@/modules/chat/limite-consulta';
import { listarMensagens } from '@/modules/chat/mensagens';
import type { ConversaTela, DonoConversa } from '@/modules/chat/nucleo';
import { listarMensagensRetirada, retiradaDoChatPorCodigo } from '@/modules/chat/retirada';
import { conversaParaJson } from '@/modules/chat/tela';
import { empresasPorId, exigirAcessoDevolucaoPorCodigo } from '@/modules/empresas/acesso';
import { ErroEmpresa, MENSAGEM_DEVOLUCAO_NAO_ENCONTRADA, MENSAGEM_RETIRADA_NAO_ENCONTRADA } from '@/modules/empresas/tipos';

export const dynamic = 'force-dynamic';

const CABECALHOS = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };

function resposta(status: number, corpo: unknown, extras: Record<string, string> = {}): Response {
  return Response.json(corpo, { status, headers: { ...CABECALHOS, ...extras } });
}

const naoEncontrada = (tipo: DonoConversa['tipo'] = 'devolucao') =>
  resposta(404, { erro: tipo === 'retirada' ? MENSAGEM_RETIRADA_NAO_ENCONTRADA : MENSAGEM_DEVOLUCAO_NAO_ENCONTRADA });

/**
 * (extra, E34, Frente C) Polling da conversa da devolução (contrato §5.1 e R7): `?depois=<ISO>` traz só as novas
 * (no máximo 100). (extra, E35, Frente C) O código RF-… traz a conversa da retirada do Full, com as mesmas regras.
 * Sem sessão, 401; quem não conversa nem acompanha, inexistente, apagada e fora da empresa: o MESMO 404 (por tipo de dono).
 * Pedido de outro site, 403. Consulta demais, 429. Nada daqui vai para o log (nem o texto, nem a query, nem o cookie).
 */
export async function GET(request: Request, { params }: { params: Promise<{ codigo: string }> }) {
  const usuario = await usuarioAtual();
  if (!usuario) return resposta(401, { erro: 'Sua sessão terminou. Entre no sistema de novo.' });
  if (request.headers.get('sec-fetch-site') === 'cross-site') return resposta(403, { erro: 'Pedido de outro site recusado.' });
  if (!pode(usuario.perfil, 'conversar_devolucoes') && !pode(usuario.perfil, 'acompanhar')) return naoEncontrada();
  const codigo = normalizarCodigoConversa((await params).codigo);
  if (!codigo) return naoEncontrada();
  const tipo = tipoDoCodigoConversa(codigo);
  const limite = consultaPermitida(usuario.id);
  if (!limite.ok) return resposta(429, { erro: 'Muitas consultas. Espere um pouco.' }, { 'retry-after': String(limite.esperarSegundos) });
  const agora = new Date();
  const depois = lerDepois(new URL(request.url).searchParams.get('depois'), agora);
  if (depois === 'invalido') return resposta(400, { erro: 'Parâmetro "depois" inválido.' });

  const db = obterDb();
  try {
    let dono: DonoConversa;
    let empresaId: string | null;
    let tela: ConversaTela;
    if (tipo === 'retirada') {
      const r = await retiradaDoChatPorCodigo(db, usuario, codigo);
      dono = { tipo: 'retirada', id: r.retiradaId };
      empresaId = r.empresaId;
      tela = await listarMensagensRetirada(db, usuario, r.retiradaId, depois ?? undefined);
    } else {
      const d = await exigirAcessoDevolucaoPorCodigo(db, usuario, codigo);
      dono = { tipo: 'devolucao', id: d.devolucaoId };
      empresaId = d.empresaId;
      tela = await listarMensagens(db, usuario, d.devolucaoId, depois ?? undefined);
    }
    const [empresa] = empresaId ? await empresasPorId(db, [empresaId]) : [];
    return resposta(
      200,
      conversaParaJson(tela, {
        dono,
        codigo,
        meuLado: perfilDaConversa(usuario.perfil),
        podeEscrever: pode(usuario.perfil, 'conversar_devolucoes'),
        empresaNome: empresa && !empresa.aClassificar ? empresa.nome : null,
        geradaEm: agora,
      }),
    );
  } catch (erro) {
    if (erro instanceof ErroEmpresa) return naoEncontrada(tipo);
    if (erro instanceof ErroChat) return erro.status === 404 ? naoEncontrada(tipo) : resposta(erro.status, { erro: erro.message });
    throw erro;
  }
}
