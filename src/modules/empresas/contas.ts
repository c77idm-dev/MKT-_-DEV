import { and, eq, sql } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { contasBitbrain, empresas, usuarios, usuariosEmpresas } from '@/db/schema';
import { registrarEvento } from '@/modules/historico/eventos';
import { ErroEmpresa } from './tipos';

/** Nome de tela da empresa nascida de uma conta: 2 a 60 caracteres (CHECK do banco). */
export function nomeDaEmpresaDaConta(conta: { empresa: string; nome: string }): string {
  const nome = conta.nome.trim().slice(0, 60);
  return nome.length >= 2 ? nome : conta.empresa.trim().slice(0, 60).padEnd(2, '_');
}

/**
 * Sincronização do ML: garante a empresa da conta (cria na primeira vez) e devolve o id. Corrida entre workers: o mesmo
 * `ON CONFLICT` com predicado do índice parcial (revisão B); nunca altera empresa existente. Colisão de nome (outra
 * empresa com o mesmo nome): o nome ganha o `account_key` entre parênteses. Quando o INSERT de fato cria a empresa (conta
 * nova do ML), vincula na mesma transação todos os Operadores ativos a ela, com um evento `usuario_empresas_alteradas` por
 * vínculo, como o passo de vínculo da 0023 (o alerta "Operadores com acesso a todas as empresas" cobre a poda). Os caminhos
 * "já existia" e "outro worker criou antes" não vinculam nada.
 */
export async function garantirEmpresaDaConta(tx: DbOuTx, conta: { empresa: string; nome: string }): Promise<string> {
  const [existente] = await tx.select({ id: empresas.id }).from(empresas).where(eq(empresas.contaBitbrain, conta.empresa));
  if (existente) return existente.id;
  const nome = nomeDaEmpresaDaConta(conta);
  const [colide] = await tx.select({ id: empresas.id }).from(empresas).where(sql`lower(${empresas.nome}) = lower(${nome})`);
  const nomeFinal = colide ? `${nome.slice(0, Math.max(2, 60 - conta.empresa.length - 3))} (${conta.empresa})`.slice(0, 60) : nome;
  const criadaId = await tx.transaction(async (t) => {
    const [criada] = await t
      .insert(empresas)
      .values({ nome: nomeFinal, contaBitbrain: conta.empresa })
      .onConflictDoNothing({ target: empresas.contaBitbrain, where: sql`"conta_bitbrain" is not null` })
      .returning({ id: empresas.id, nome: empresas.nome });
    if (!criada) return null;
    await vincularOperadoresAtivos(t, criada);
    return criada.id;
  });
  if (criadaId) return criadaId;
  const [outra] = await tx.select({ id: empresas.id }).from(empresas).where(eq(empresas.contaBitbrain, conta.empresa));
  if (!outra) throw new ErroEmpresa(`Não foi possível criar a empresa da conta ${conta.empresa}.`);
  return outra.id;
}

/** Vincula todos os Operadores ativos à empresa recém-criada (um evento por vínculo, sem ator: é a sincronização). */
async function vincularOperadoresAtivos(tx: DbOuTx, empresa: { id: string; nome: string }): Promise<void> {
  const operadores = await tx
    .select({ id: usuarios.id })
    .from(usuarios)
    .where(and(eq(usuarios.perfil, 'OPERADOR'), eq(usuarios.ativo, true)));
  if (operadores.length === 0) return;
  const novos = await tx
    .insert(usuariosEmpresas)
    .values(operadores.map((o) => ({ usuarioId: o.id, empresaId: empresa.id })))
    .onConflictDoNothing()
    .returning({ usuarioId: usuariosEmpresas.usuarioId });
  for (const n of novos) {
    await registrarEvento(tx, {
      entidade: 'usuario',
      entidadeId: n.usuarioId,
      acao: 'usuario_empresas_alteradas',
      usuarioId: null,
      dados: { acao: 'vinculada', empresaId: empresa.id, empresa: empresa.nome, origem: 'conta_nova_ml' },
    });
  }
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
