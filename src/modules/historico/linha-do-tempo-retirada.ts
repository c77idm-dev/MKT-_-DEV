import { and, asc, desc, eq } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { eventosHistorico, itensRetiradaFull, produtos, retiradasFull, usuarios } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { exigirAcessoRetirada } from '@/modules/empresas/acesso';
import { detalheDaLinhaDoTempoRetirada, ROTULOS_SO_DA_RETIRADA } from '@/modules/retiradas/historico';
import { rotuloDaAcao } from './eventos';
import type { ItemLinhaDoTempo } from './linha-do-tempo';
import { visivelNaVisaoRetirada, type VisaoLinhaDoTempo } from './visoes';

/** O rótulo das fotos nesta linha do tempo: o mesmo da devolução, mas a "evidência" é a foto. (extra, 11/12) E o da empresa. */
const ROTULO_FOTO: Record<string, string> = {
  ...ROTULOS_SO_DA_RETIRADA,
  evidencia_enviada: 'Foto enviada',
  evidencia_refeita: 'Foto refeita',
  evidencia_removida: 'Foto removida',
  evidencia_falhou: 'Foto com falha',
  evidencia_processada: 'Foto processada',
};
/** (extra, 11/12) O Vídeo de Prova de cada item: o evento diz "vídeo", não "foto". */
const ROTULO_VIDEO: Record<string, string> = {
  evidencia_enviada: 'Vídeo enviado',
  evidencia_refeita: 'Vídeo refeito',
  evidencia_removida: 'Vídeo removido',
  evidencia_falhou: 'Vídeo com falha',
  evidencia_processada: 'Vídeo processado',
};
const ehDoVideo = (dados: unknown) => typeof dados === 'object' && dados !== null && (dados as { tipo?: unknown }).tipo === 'VIDEO_PROVA';

/**
 * (extra, E35) A linha do tempo de uma Retirada do Full (plano §8.2), da mais nova para a mais antiga: os eventos da retirada
 * (entidade `retirada_full`, inclusive as fotos), com quem fez, o rótulo e o detalhe (o nome do item quando o evento é de um
 * item). Acesso pela empresa (fora dele: "Retirada não encontrada."). Visão OPERADOR (o Operador nunca recebe outra): só se
 * ele participou (recebeu, enviou, guardou ou fez algum evento), só a lista branca e nunca a retirada apagada. Visão GESTOR:
 * tudo, inclusive a apagada (o Gestor abre pela lista Apagadas).
 */
export async function linhaDoTempoRetirada(db: DbOuTx, usuario: UsuarioSessao, retiradaId: string, visao: VisaoLinhaDoTempo): Promise<ItemLinhaDoTempo[]> {
  await exigirAcessoRetirada(db, usuario, retiradaId);
  const efetiva: VisaoLinhaDoTempo = usuario.perfil === 'OPERADOR' ? 'OPERADOR' : visao;
  const [r] = await db
    .select({
      id: retiradasFull.id,
      recebidaPor: retiradasFull.recebidaPor,
      enviadaAnalisePor: retiradasFull.enviadaAnalisePor,
      guardadaPor: retiradasFull.guardadaPor,
      apagadaEm: retiradasFull.apagadaEm,
    })
    .from(retiradasFull)
    .where(eq(retiradasFull.id, retiradaId));
  if (!r || (efetiva === 'OPERADOR' && r.apagadaEm)) return [];

  const itens = await db
    .select({ id: itensRetiradaFull.id, descricao: itensRetiradaFull.descricao, produto: produtos.descricao, eanLido: itensRetiradaFull.eanLido })
    .from(itensRetiradaFull)
    .leftJoin(produtos, eq(produtos.id, itensRetiradaFull.produtoId))
    .where(eq(itensRetiradaFull.retiradaId, r.id))
    .orderBy(asc(itensRetiradaFull.criadoEm), asc(itensRetiradaFull.id));
  const nomes = new Map(itens.map((i, n) => [i.id, i.descricao ?? i.produto ?? (i.eanLido ? `EAN ${i.eanLido}` : `Item ${n + 1}`)]));
  const nomeDoItem = (id: string) => nomes.get(id) ?? null;

  const eventos = await db
    .select({
      id: eventosHistorico.id,
      em: eventosHistorico.em,
      acao: eventosHistorico.acao,
      de: eventosHistorico.de,
      para: eventosHistorico.para,
      dados: eventosHistorico.dados,
      usuarioId: eventosHistorico.usuarioId,
      quem: usuarios.nome,
      perfil: usuarios.perfil,
    })
    .from(eventosHistorico)
    .leftJoin(usuarios, eq(usuarios.id, eventosHistorico.usuarioId))
    .where(and(eq(eventosHistorico.entidade, 'retirada_full'), eq(eventosHistorico.entidadeId, r.id)))
    .orderBy(desc(eventosHistorico.id));

  if (efetiva === 'OPERADOR') {
    const participou = [r.recebidaPor, r.enviadaAnalisePor, r.guardadaPor].includes(usuario.id) || eventos.some((e) => e.usuarioId === usuario.id);
    if (!participou) return [];
  }
  return eventos
    .filter((e) => visivelNaVisaoRetirada(e.acao, efetiva))
    .map((e) => ({
      id: e.id,
      em: e.em,
      acao: e.acao,
      rotulo: (ehDoVideo(e.dados) ? ROTULO_VIDEO[e.acao] : ROTULO_FOTO[e.acao]) ?? rotuloDaAcao(e.acao),
      detalhe: detalheDaLinhaDoTempoRetirada(e, nomeDoItem),
      quem: e.quem,
      perfil: e.perfil,
      doUsuario: e.usuarioId !== null && e.usuarioId === usuario.id,
    }));
}
