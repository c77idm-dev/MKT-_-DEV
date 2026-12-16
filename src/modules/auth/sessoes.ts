import { createHash, randomBytes } from 'node:crypto';
import { eq, lte } from 'drizzle-orm';
import type { Db, DbOuTx } from '@/db/client';
import { sessoes, usuarios } from '@/db/schema';
import type { UsuarioSessao } from './usuarios';

/** 12 horas: cobre um turno de trabalho. */
export const DURACAO_SESSAO_MS = 12 * 60 * 60 * 1000;

export function gerarToken(): string {
  return randomBytes(32).toString('base64url');
}

export function idDaSessao(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export async function criarSessao(
  db: DbOuTx,
  usuarioId: string,
  agora: Date = new Date(),
  /** (extra) Como a pessoa entrou. */
  origem: 'senha' | 'bitbrain' = 'senha',
): Promise<{ token: string; expiraEm: Date }> {
  const token = gerarToken();
  const expiraEm = new Date(agora.getTime() + DURACAO_SESSAO_MS);
  await db.insert(sessoes).values({ id: idDaSessao(token), usuarioId, expiraEm, origem });
  return { token, expiraEm };
}

export async function validarSessao(db: Db, token: string, agora: Date = new Date()): Promise<UsuarioSessao | null> {
  if (!token) return null;
  const id = idDaSessao(token);
  const [linha] = await db
    .select({
      id: usuarios.id,
      nome: usuarios.nome,
      email: usuarios.email,
      perfil: usuarios.perfil,
      ativo: usuarios.ativo,
      expiraEm: sessoes.expiraEm,
    })
    .from(sessoes)
    .innerJoin(usuarios, eq(sessoes.usuarioId, usuarios.id))
    .where(eq(sessoes.id, id))
    .limit(1);

  if (!linha) return null;
  if (linha.expiraEm.getTime() <= agora.getTime() || !linha.ativo) {
    await db.delete(sessoes).where(eq(sessoes.id, id));
    return null;
  }
  return { id: linha.id, nome: linha.nome, email: linha.email, perfil: linha.perfil };
}

export async function encerrarSessao(db: DbOuTx, token: string): Promise<void> {
  await db.delete(sessoes).where(eq(sessoes.id, idDaSessao(token)));
}

/**
 * (segurança, B6) Apaga as sessões já vencidas. O `validarSessao` já apaga a vencida que alguém usa, mas sessões que
 * ninguém reabre ficavam na tabela até caducar o banco; a tarefa de hora em hora chama isto para não acumular.
 */
export async function limparSessoesVencidas(db: Db, agora: Date = new Date()): Promise<number> {
  const apagadas = await db.delete(sessoes).where(lte(sessoes.expiraEm, agora)).returning({ id: sessoes.id });
  return apagadas.length;
}

/** (extra) Como a pessoa entrou nesta sessão; null para token vazio ou desconhecido. */
export async function origemDaSessao(db: Db, token: string): Promise<'senha' | 'bitbrain' | null> {
  if (!token) return null;
  const [linha] = await db.select({ origem: sessoes.origem }).from(sessoes).where(eq(sessoes.id, idDaSessao(token))).limit(1);
  return linha ? (linha.origem as 'senha' | 'bitbrain') : null;
}
