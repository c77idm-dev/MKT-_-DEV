import { eq, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { usuarios } from '@/db/schema';
import { gerarHashSenha, verificarSenha } from './senha';
import type { UsuarioSessao } from './usuarios';

export const MAX_FALHAS = 5;
export const BLOQUEIO_MS = 15 * 60 * 1000;

export type ResultadoLogin =
  | { ok: true; usuario: UsuarioSessao }
  | { ok: false; motivo: 'credenciais' | 'bloqueado' };

let hashFicticio: Promise<string> | undefined;
/** Usado quando o e-mail não existe, para a resposta levar o mesmo tempo e não revelar quais e-mails estão cadastrados. */
function obterHashFicticio(): Promise<string> {
  hashFicticio ??= gerarHashSenha('senha-ficticia-so-para-tempo');
  return hashFicticio;
}

/**
 * (extra, fase 2) Para a entrada de emergência, só do Gestor. Quem não é Gestor ativo (Operador, Fiscal, desativado ou
 * inexistente) tem a senha conferida contra o hash fictício (mesmo tempo de resposta) e a resposta é sempre "credenciais",
 * sem tocar nos contadores dele: assim a senha certa não zera `falhas_login` e ninguém descobre, combinando tentativas,
 * se a senha de um Operador está certa.
 */
export async function autenticarGestor(db: Db, email: string, senha: string, agora: Date = new Date()): Promise<ResultadoLogin> {
  const [u] = await db.select({ perfil: usuarios.perfil, ativo: usuarios.ativo }).from(usuarios).where(eq(usuarios.email, email.trim().toLowerCase())).limit(1);
  if (!u || !u.ativo || u.perfil !== 'GESTOR') {
    await verificarSenha(await obterHashFicticio(), senha);
    return { ok: false, motivo: 'credenciais' };
  }
  // (segurança, M2) A entrada de emergência não respeita o `bloqueadoAte` da conta: senão qualquer um, errando a senha de um
  // Gestor, trancava a emergência (a única porta com "só pelo Bitbrain" e o Bitbrain fora do ar). O freio aqui é o limite por IP
  // (20 falhas/15 min, aplicado nas ações) mais a lentidão do argon2; a conta certa do Gestor sempre entra pela emergência.
  return autenticar(db, email, senha, agora, { respeitarBloqueio: false });
}

export async function autenticar(
  db: Db,
  email: string,
  senha: string,
  agora: Date = new Date(),
  opcoes: { respeitarBloqueio?: boolean } = {},
): Promise<ResultadoLogin> {
  const respeitarBloqueio = opcoes.respeitarBloqueio ?? true;
  const emailNormalizado = email.trim().toLowerCase();
  const [u] = await db.select().from(usuarios).where(eq(usuarios.email, emailNormalizado)).limit(1);

  if (!u || !u.ativo) {
    await verificarSenha(await obterHashFicticio(), senha);
    return { ok: false, motivo: 'credenciais' };
  }

  if (respeitarBloqueio && u.bloqueadoAte && u.bloqueadoAte.getTime() > agora.getTime()) {
    return { ok: false, motivo: 'bloqueado' };
  }

  if (!(await verificarSenha(u.senhaHash, senha))) {
    const [atualizado] = await db
      .update(usuarios)
      .set({ falhasLogin: sql`${usuarios.falhasLogin} + 1` })
      .where(eq(usuarios.id, u.id))
      .returning({ falhas: usuarios.falhasLogin });

    if (atualizado.falhas >= MAX_FALHAS) {
      await db
        .update(usuarios)
        .set({ falhasLogin: 0, bloqueadoAte: new Date(agora.getTime() + BLOQUEIO_MS) })
        .where(eq(usuarios.id, u.id));
      return { ok: false, motivo: 'bloqueado' };
    }
    return { ok: false, motivo: 'credenciais' };
  }

  if (u.falhasLogin !== 0 || u.bloqueadoAte !== null) {
    await db.update(usuarios).set({ falhasLogin: 0, bloqueadoAte: null }).where(eq(usuarios.id, u.id));
  }
  return { ok: true, usuario: { id: u.id, nome: u.nome, email: u.email, perfil: u.perfil } };
}
