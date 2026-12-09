import { eq, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { passesBitbrainUsados, usuarios } from '@/db/schema';
import { registrarEvento } from '@/modules/historico/eventos';
import { conferirPasse, type MotivoPasse } from './passe-bitbrain';
import { criarSessao, encerrarSessao } from './sessoes';
import type { UsuarioSessao } from './usuarios';

// (extra) A entrada pelo Bitbrain: recebe o passe assinado, acha a pessoa nas Devoluções e abre a sessão.
// Ninguém é criado aqui: quem não tem cadastro (e-mail) nas Devoluções não entra.

export type MotivoRecusaEntrada = 'passe' | 'repetido' | 'sem_acesso' | 'conflito';
export type ResultadoEntrada =
  | { ok: true; usuario: UsuarioSessao; token: string; expiraEm: Date }
  | { ok: false; motivo: MotivoRecusaEntrada; detalhe?: MotivoPasse };

export async function entrarPeloBitbrain(
  db: Db,
  p: { passe: string; segredo: string; tokenSessaoAtual: string | null; agora: Date },
): Promise<ResultadoEntrada> {
  const passe = conferirPasse(p.passe, p.segredo, p.agora);
  if (!passe.ok) return { ok: false, motivo: 'passe', detalhe: passe.motivo };
  const { dados } = passe;

  return db.transaction(async (tx): Promise<ResultadoEntrada> => {
    // A trava: o jti entra uma vez só. Duas chamadas ao mesmo tempo com o mesmo passe: a segunda espera a primeira
    // terminar e não insere nada. O jti fica gravado mesmo quando os passos seguintes recusam.
    const inseridos = await tx
      .insert(passesBitbrainUsados)
      .values({ jti: dados.jti, expiraEm: new Date(dados.exp * 1000) })
      .onConflictDoNothing()
      .returning({ jti: passesBitbrainUsados.jti });
    if (inseridos.length === 0) return { ok: false, motivo: 'repetido' };

    const colunas = { id: usuarios.id, nome: usuarios.nome, email: usuarios.email, perfil: usuarios.perfil, ativo: usuarios.ativo, bitbrainId: usuarios.bitbrainId };
    let primeiraVez = false;
    let [alvo] = await tx.select(colunas).from(usuarios).where(eq(usuarios.bitbrainId, dados.sub)).limit(1);
    if (alvo) {
      if (!alvo.ativo) return { ok: false, motivo: 'sem_acesso' };
    } else {
      [alvo] = await tx.select(colunas).from(usuarios).where(sql`lower(${usuarios.email}) = ${dados.email}`).limit(1);
      if (!alvo || !alvo.ativo) return { ok: false, motivo: 'sem_acesso' };
      if (alvo.bitbrainId !== null) return { ok: false, motivo: 'conflito' };
      primeiraVez = true;
    }

    await tx
      .update(usuarios)
      .set({ ultimaEntradaBitbrainEm: p.agora, ...(primeiraVez ? { bitbrainId: dados.sub } : {}) })
      .where(eq(usuarios.id, alvo.id));
    if (p.tokenSessaoAtual) await encerrarSessao(tx, p.tokenSessaoAtual);
    const { token, expiraEm } = await criarSessao(tx, alvo.id, p.agora, 'bitbrain');
    await registrarEvento(tx, {
      entidade: 'usuario',
      entidadeId: alvo.id,
      acao: 'usuario_entrou_bitbrain',
      usuarioId: alvo.id,
      dados: { primeiraVez },
    });
    return { ok: true, usuario: { id: alvo.id, nome: alvo.nome, email: alvo.email, perfil: alvo.perfil }, token, expiraEm };
  });
}
