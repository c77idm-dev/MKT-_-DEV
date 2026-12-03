import { eq, sql } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { contasBitbrain, empresas } from '@/db/schema';
import { ErroEmpresa } from './tipos';

/** Nome de tela da empresa nascida de uma conta: 2 a 60 caracteres (CHECK do banco). */
export function nomeDaEmpresaDaConta(conta: { empresa: string; nome: string }): string {
  const nome = conta.nome.trim().slice(0, 60);
  return nome.length >= 2 ? nome : conta.empresa.trim().slice(0, 60).padEnd(2, '_');
}

/**
 * Sincronização do ML: garante a empresa da conta (cria na primeira vez) e devolve o id. Corrida entre workers: o mesmo
 * `ON CONFLICT` com predicado do índice parcial (revisão B); nunca altera empresa existente. Colisão de nome (outra
 * empresa com o mesmo nome): o nome ganha o `account_key` entre parênteses.
 */
export async function garantirEmpresaDaConta(tx: DbOuTx, conta: { empresa: string; nome: string }): Promise<string> {
  const [existente] = await tx.select({ id: empresas.id }).from(empresas).where(eq(empresas.contaBitbrain, conta.empresa));
  if (existente) return existente.id;
  const nome = nomeDaEmpresaDaConta(conta);
  const [colide] = await tx.select({ id: empresas.id }).from(empresas).where(sql`lower(${empresas.nome}) = lower(${nome})`);
  const nomeFinal = colide ? `${nome.slice(0, Math.max(2, 60 - conta.empresa.length - 3))} (${conta.empresa})`.slice(0, 60) : nome;
  const [criada] = await tx
    .insert(empresas)
    .values({ nome: nomeFinal, contaBitbrain: conta.empresa })
    .onConflictDoNothing({ target: empresas.contaBitbrain, where: sql`"conta_bitbrain" is not null` })
    .returning({ id: empresas.id });
  if (criada) return criada.id;
  const [outra] = await tx.select({ id: empresas.id }).from(empresas).where(eq(empresas.contaBitbrain, conta.empresa));
  if (!outra) throw new ErroEmpresa(`Não foi possível criar a empresa da conta ${conta.empresa}.`);
  return outra.id;
}

/**
 * A empresa de uma conta do ML. Conta nula (modo api, sem conta do cadastro): o balde "A classificar"; o Operador escolhe
 * a empresa ao receber (contrato R2). Conta que ainda não tem empresa: é criada a partir de `contas_bitbrain` (a conta
 * precisa estar no cadastro; senão, o balde).
 */
export async function empresaDaConta(tx: DbOuTx, conta: string | null): Promise<string> {
  if (conta) {
    const [e] = await tx.select({ id: empresas.id }).from(empresas).where(eq(empresas.contaBitbrain, conta));
    if (e) return e.id;
    const [c] = await tx.select({ empresa: contasBitbrain.empresa, nome: contasBitbrain.nome }).from(contasBitbrain).where(eq(contasBitbrain.empresa, conta));
    if (c) return garantirEmpresaDaConta(tx, c);
  }
  const [balde] = await tx.select({ id: empresas.id }).from(empresas).where(eq(empresas.aClassificar, true));
  if (balde) return balde.id;
  const [criada] = await tx
    .insert(empresas)
    .values({ nome: 'A classificar', aClassificar: true })
    .onConflictDoNothing()
    .returning({ id: empresas.id });
  if (criada) return criada.id;
  const [de] = await tx.select({ id: empresas.id }).from(empresas).where(eq(empresas.aClassificar, true));
  if (!de) throw new ErroEmpresa('Não foi possível achar a empresa "A classificar".');
  return de.id;
}
