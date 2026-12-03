import { and, desc, eq, inArray, or } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { devolucoes, eventosHistorico, itensDevolucao, usuarios } from '@/db/schema';
import { devolucaoVisivel } from '@/modules/apagadas/filtro';
import type { Perfil } from '@/modules/auth/perfis';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { exigirAcessoDevolucao } from '@/modules/empresas/acesso';
import { rotuloDaAcao } from './eventos';
import { detalheDoEvento, visivelNaVisao, type VisaoLinhaDoTempo } from './visoes';

export type ItemLinhaDoTempo = {
  id: number;
  em: Date;
  acao: string;
  rotulo: string;
  detalhe: string | null;
  /** Nome de quem fez; null quando foi o sistema. */
  quem: string | null;
  perfil: Perfil | null;
  /** Foi o próprio usuário que está vendo ("você" na tela do Operador). */
  doUsuario: boolean;
};

/**
 * (extra, E34) A linha do tempo de uma devolução (contrato §7.2), da mais nova para a mais antiga: os eventos da devolução e
 * das unidades, com quem fez e o rótulo. Acesso pela empresa (fora dele: ErroEmpresa "não encontrada").
 * Visão OPERADOR (o Operador nunca recebe outra): só se ele participou da devolução (recebeu, conferiu, enviou, guardou ou
 * fez algum evento; pergunta 11) e só as ações da lista branca (sem NF, lote, ML interno nem dossiê). Visão GESTOR: tudo.
 */
export async function linhaDoTempo(db: DbOuTx, usuario: UsuarioSessao, devolucaoId: string, visao: VisaoLinhaDoTempo): Promise<ItemLinhaDoTempo[]> {
  await exigirAcessoDevolucao(db, usuario, devolucaoId);
  const efetiva: VisaoLinhaDoTempo = usuario.perfil === 'OPERADOR' ? 'OPERADOR' : visao;
  const [d] = await db
    .select({
      id: devolucoes.id,
      recebidaPor: devolucoes.recebidaPor,
      conferenteId: devolucoes.conferenteId,
      enviadaAnalisePor: devolucoes.enviadaAnalisePor,
      guardadaPor: devolucoes.guardadaPor,
    })
    .from(devolucoes)
    .where(and(eq(devolucoes.id, devolucaoId), devolucaoVisivel));
  if (!d) return [];
  const unidades = (await db.select({ id: itensDevolucao.id }).from(itensDevolucao).where(eq(itensDevolucao.devolucaoId, d.id))).map((u) => u.id);
  const doEvento =
    unidades.length > 0
      ? or(
          and(eq(eventosHistorico.entidade, 'devolucao'), eq(eventosHistorico.entidadeId, d.id)),
          and(eq(eventosHistorico.entidade, 'item'), inArray(eventosHistorico.entidadeId, unidades)),
        )
      : and(eq(eventosHistorico.entidade, 'devolucao'), eq(eventosHistorico.entidadeId, d.id));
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
    .where(doEvento)
    .orderBy(desc(eventosHistorico.id));

  if (efetiva === 'OPERADOR') {
    const participou =
      [d.recebidaPor, d.conferenteId, d.enviadaAnalisePor, d.guardadaPor].includes(usuario.id) || eventos.some((e) => e.usuarioId === usuario.id);
    if (!participou) return [];
  }
  return eventos
    .filter((e) => visivelNaVisao(e.acao, efetiva))
    .map((e) => ({
      id: e.id,
      em: e.em,
      acao: e.acao,
      rotulo: rotuloDaAcao(e.acao),
      detalhe: detalheDoEvento(e),
      quem: e.quem,
      perfil: e.perfil,
      doUsuario: e.usuarioId !== null && e.usuarioId === usuario.id,
    }));
}
