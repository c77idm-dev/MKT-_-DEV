import { and, eq, gt, isNotNull, lt } from 'drizzle-orm';
import { ErroBitbrain, usuarioAtivoNoBitbrain } from '@/conectores/marketplace/bitbrain/cliente';
import type { Db } from '@/db/client';
import { passesBitbrainUsados, sessoes, usuarios } from '@/db/schema';
import { registrarEvento } from '@/modules/historico/eventos';

// (extra) Conta desligada no Bitbrain: quem entrou pelo passe perde a sessão em até 1 hora.

export type ResultadoConferencia = { conferidos: number; encerrados: number; semResposta: number };

const DIA_MS = 24 * 60 * 60 * 1000;

/** Para cada usuário com sessão de origem 'bitbrain' ainda válida: pergunta ao Bitbrain; inativo = apaga as sessões 'bitbrain' dele. */
export async function conferirContasNoBitbrain(
  db: Db,
  o: { url: string; token: string; fetchFn?: typeof fetch; agora: Date },
): Promise<ResultadoConferencia> {
  // Uma consulta por usuário (não por sessão).
  const alvos = await db
    .selectDistinct({ id: usuarios.id, bitbrainId: usuarios.bitbrainId })
    .from(sessoes)
    .innerJoin(usuarios, eq(usuarios.id, sessoes.usuarioId))
    .where(and(eq(sessoes.origem, 'bitbrain'), gt(sessoes.expiraEm, o.agora), isNotNull(usuarios.bitbrainId)));

  const r: ResultadoConferencia = { conferidos: 0, encerrados: 0, semResposta: 0 };
  for (const alvo of alvos) {
    let ativo: boolean;
    try {
      // A rede fica fora de transação (uma conexão presa esperando o Bitbrain travaria o banco).
      ativo = await usuarioAtivoNoBitbrain({ url: o.url, token: o.token, fetchFn: o.fetchFn, id: alvo.bitbrainId as string });
    } catch (erro) {
      // Bitbrain fora do ar, token recusado ou rede caída: ninguém é derrubado por isso; a próxima hora tenta de novo.
      // O log diz só o motivo (sem token, sem id do usuário, sem e-mail).
      const motivo = erro instanceof ErroBitbrain ? erro.motivo : erro instanceof Error ? erro.name : 'desconhecido';
      console.warn(JSON.stringify({ origem: 'worker', tarefa: 'auth.conferir-bitbrain', mensagem: 'consulta sem resposta', motivo }));
      r.semResposta += 1;
      continue;
    }
    r.conferidos += 1;
    if (ativo) continue;
    await db.transaction(async (tx) => {
      await tx.delete(sessoes).where(and(eq(sessoes.usuarioId, alvo.id), eq(sessoes.origem, 'bitbrain')));
      await registrarEvento(tx, { entidade: 'usuario', entidadeId: alvo.id, acao: 'usuario_saiu_bitbrain', usuarioId: null, dados: { motivo: 'inativo_no_bitbrain' } });
    });
    r.encerrados += 1;
  }
  return r;
}

/** Apaga os passes usados que venceram há mais de 1 dia. Roda sempre que a entrada está ligada, com ou sem consulta ao Bitbrain. */
export async function limparPassesUsados(db: Db, agora: Date): Promise<void> {
  await db.delete(passesBitbrainUsados).where(lt(passesBitbrainUsados.expiraEm, new Date(agora.getTime() - DIA_MS)));
}
