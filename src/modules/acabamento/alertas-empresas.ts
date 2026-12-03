import { and, asc, eq, sql } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { empresas, usuarios, usuariosEmpresas } from '@/db/schema';

/**
 * (extra, E34; contrato R2 e R11-d) "Operadores com acesso a todas as empresas": no deploy, todo Operador ativo ganhou todas
 * as empresas ativas (para ninguém perder acesso); o alerta lembra o Gestor de podar em Configurações › Usuários. Só conta
 * com duas ou mais empresas ativas (com uma só, "todas" é o normal). O balde "A classificar" não conta (Operador nunca o vê).
 */
export async function operadoresComTodasAsEmpresas(db: DbOuTx): Promise<{ id: string; nome: string }[]> {
  const [{ ativas }] = await db
    .select({ ativas: sql<number>`count(*)::int` })
    .from(empresas)
    .where(and(eq(empresas.ativa, true), eq(empresas.aClassificar, false)));
  if (ativas < 2) return [];
  return db
    .select({ id: usuarios.id, nome: usuarios.nome })
    .from(usuarios)
    .innerJoin(usuariosEmpresas, eq(usuariosEmpresas.usuarioId, usuarios.id))
    .innerJoin(empresas, eq(empresas.id, usuariosEmpresas.empresaId))
    .where(and(eq(usuarios.perfil, 'OPERADOR'), eq(usuarios.ativo, true), eq(empresas.ativa, true), eq(empresas.aClassificar, false)))
    .groupBy(usuarios.id, usuarios.nome)
    .having(sql`count(distinct ${empresas.id}) >= ${ativas}`)
    .orderBy(asc(usuarios.nome));
}
