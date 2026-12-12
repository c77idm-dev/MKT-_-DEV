import { and, asc, count, eq, isNull, ne, sql } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { ehViolacaoDeUnicidade } from '@/db/erros';
import { contasBitbrain, empresas, usuarios, usuariosEmpresas } from '@/db/schema';
import { ehUuid } from '@/lib/uuid';
import { pode } from '@/modules/auth/permissoes';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { empresasDoUsuario } from '@/modules/empresas/acesso';
import { registrarEvento } from '@/modules/historico/eventos';
import { ErroCadastroEmpresa, validarDadosEmpresa, type DadosEmpresa } from './dominio';

/**
 * (extra, E34; contrato §8.5) Configurações › Empresas, só de quem tem `gerir_empresas` (Gestor): criar, renomear, ligar
 * ou desligar a conta do ML, desativar e reativar. A empresa nunca é apagada. O balde "A classificar" não se edita (é do
 * backfill) e só aparece quando tem registro (a regra de `empresasDoUsuario`). Cada mudança vira evento na entidade
 * `empresa` com `{ antes, depois }`.
 */
export type EmpresaCadastro = {
  id: string;
  nome: string;
  cnpj: string | null;
  contaBitbrain: string | null;
  contaNome: string | null;
  /** (extra, 11/12) O código escrito na sacola do Full (null = sem código). */
  codigoSacola: string | null;
  aClassificar: boolean;
  ativa: boolean;
  /** Operadores ativos vinculados. */
  operadores: number;
};

function exigirGestorDeEmpresas(ator: UsuarioSessao): void {
  if (!pode(ator.perfil, 'gerir_empresas')) throw new ErroCadastroEmpresa('Só o Gestor cadastra empresas.');
}

export async function listarEmpresasCadastro(db: DbOuTx, ator: UsuarioSessao): Promise<EmpresaCadastro[]> {
  exigirGestorDeEmpresas(ator);
  const visiveis = await empresasDoUsuario(db, ator);
  if (visiveis.length === 0) return [];
  const linhas = await db
    .select({ id: empresas.id, cnpj: empresas.cnpj, contaNome: contasBitbrain.nome, codigoSacola: empresas.codigoSacola })
    .from(empresas)
    .leftJoin(contasBitbrain, eq(contasBitbrain.empresa, empresas.contaBitbrain));
  const operadores = await db
    .select({ empresaId: usuariosEmpresas.empresaId, total: count() })
    .from(usuariosEmpresas)
    .innerJoin(usuarios, eq(usuarios.id, usuariosEmpresas.usuarioId))
    .where(and(eq(usuarios.perfil, 'OPERADOR'), eq(usuarios.ativo, true)))
    .groupBy(usuariosEmpresas.empresaId);
  const extra = new Map(linhas.map((l) => [l.id, l]));
  const porEmpresa = new Map(operadores.map((o) => [o.empresaId, Number(o.total)]));
  return visiveis.map((e) => ({
    id: e.id,
    nome: e.nome,
    cnpj: extra.get(e.id)?.cnpj ?? null,
    contaBitbrain: e.contaBitbrain,
    contaNome: extra.get(e.id)?.contaNome ?? null,
    codigoSacola: extra.get(e.id)?.codigoSacola ?? null,
    aClassificar: e.aClassificar,
    ativa: e.ativa,
    operadores: porEmpresa.get(e.id) ?? 0,
  }));
}

/** As contas do ML do cadastro que ainda não são de nenhuma empresa (a ligação é uma conta, uma empresa). */
export async function contasSemEmpresa(db: DbOuTx): Promise<{ conta: string; nome: string }[]> {
  return db
    .select({ conta: contasBitbrain.empresa, nome: contasBitbrain.nome })
    .from(contasBitbrain)
    .leftJoin(empresas, eq(empresas.contaBitbrain, contasBitbrain.empresa))
    .where(isNull(empresas.id))
    .orderBy(asc(contasBitbrain.nome));
}

async function exigirConta(db: DbOuTx, conta: string | null, empresaId: string | null): Promise<void> {
  if (!conta) return;
  const [c] = await db.select({ empresa: contasBitbrain.empresa }).from(contasBitbrain).where(eq(contasBitbrain.empresa, conta));
  if (!c) throw new ErroCadastroEmpresa('Conta do Mercado Livre não encontrada no cadastro.');
  const [outra] = await db
    .select({ nome: empresas.nome })
    .from(empresas)
    .where(and(eq(empresas.contaBitbrain, conta), empresaId ? ne(empresas.id, empresaId) : undefined));
  if (outra) throw new ErroCadastroEmpresa(`Esta conta do Mercado Livre já é da empresa ${outra.nome}.`);
}

/** (extra, 11/12) O código da sacola é de uma empresa só: a mensagem diz de qual (o índice único do banco confere de novo). */
async function exigirCodigoSacolaLivre(db: DbOuTx, codigo: string | null, empresaId: string | null): Promise<void> {
  if (!codigo) return;
  const [outra] = await db
    .select({ nome: empresas.nome })
    .from(empresas)
    .where(and(eq(empresas.codigoSacola, codigo), empresaId ? ne(empresas.id, empresaId) : undefined));
  if (outra) throw new ErroCadastroEmpresa(`O código da sacola ${codigo} já é da empresa ${outra.nome}.`);
}

function traduzirUnicidade(erro: unknown): never {
  if (ehViolacaoDeUnicidade(erro)) {
    throw new ErroCadastroEmpresa('Já existe uma empresa com esse nome (ou essa conta do ML, ou esse código da sacola, já é de outra empresa).');
  }
  throw erro;
}

export async function criarEmpresa(
  db: DbOuTx,
  entrada: { nome: string; cnpj?: string | null; contaBitbrain?: string | null; codigoSacola?: string | null },
  ator: UsuarioSessao,
  agora: Date = new Date(),
): Promise<{ id: string }> {
  exigirGestorDeEmpresas(ator);
  const { dados, erros } = validarDadosEmpresa(entrada);
  if (!dados) throw new ErroCadastroEmpresa(erros.join(' '));
  return db.transaction(async (tx) => {
    await exigirConta(tx, dados.contaBitbrain, null);
    await exigirCodigoSacolaLivre(tx, dados.codigoSacola, null);
    const [criada] = await tx
      .insert(empresas)
      .values({ nome: dados.nome, cnpj: dados.cnpj, contaBitbrain: dados.contaBitbrain, codigoSacola: dados.codigoSacola, criadaPor: ator.id, criadaEm: agora })
      .returning({ id: empresas.id })
      .catch(traduzirUnicidade);
    await registrarEvento(tx, { entidade: 'empresa', entidadeId: criada.id, acao: 'empresa_criada', usuarioId: ator.id, em: agora, dados: { depois: dados } });
    return { id: criada.id };
  });
}

async function travarEmpresa(tx: DbOuTx, id: string) {
  if (!ehUuid(id)) throw new ErroCadastroEmpresa('Empresa não encontrada.');
  const [e] = await tx.select().from(empresas).where(eq(empresas.id, id)).for('update');
  if (!e) throw new ErroCadastroEmpresa('Empresa não encontrada.');
  if (e.aClassificar) throw new ErroCadastroEmpresa('A empresa "A classificar" é do sistema e não se edita: mude a empresa de cada registro dela.');
  return e;
}

/**
 * Renomear, informar o CNPJ e ligar (ou desligar, com vazio) a conta do ML. (extra, 11/12) Também o código da sacola (vazio
 * tira; sem o campo, fica o de hoje). Sem mudança, nada é gravado.
 */
export async function alterarEmpresa(
  db: DbOuTx,
  id: string,
  entrada: { nome: string; cnpj?: string | null; contaBitbrain?: string | null; codigoSacola?: string | null },
  ator: UsuarioSessao,
  agora: Date = new Date(),
): Promise<{ mudou: boolean }> {
  exigirGestorDeEmpresas(ator);
  const { dados, erros } = validarDadosEmpresa(entrada);
  if (!dados) throw new ErroCadastroEmpresa(erros.join(' '));
  return db.transaction(async (tx) => {
    const e = await travarEmpresa(tx, id);
    const antes: DadosEmpresa = { nome: e.nome, cnpj: e.cnpj, contaBitbrain: e.contaBitbrain, codigoSacola: e.codigoSacola };
    if (entrada.codigoSacola === undefined) dados.codigoSacola = antes.codigoSacola;
    if (
      antes.nome === dados.nome &&
      antes.cnpj === dados.cnpj &&
      antes.contaBitbrain === dados.contaBitbrain &&
      antes.codigoSacola === dados.codigoSacola
    ) {
      return { mudou: false };
    }
    if (dados.contaBitbrain !== antes.contaBitbrain) await exigirConta(tx, dados.contaBitbrain, e.id);
    if (dados.codigoSacola !== antes.codigoSacola) await exigirCodigoSacolaLivre(tx, dados.codigoSacola, e.id);
    await tx
      .update(empresas)
      .set({ nome: dados.nome, cnpj: dados.cnpj, contaBitbrain: dados.contaBitbrain, codigoSacola: dados.codigoSacola })
      .where(eq(empresas.id, e.id))
      .catch(traduzirUnicidade);
    await registrarEvento(tx, { entidade: 'empresa', entidadeId: e.id, acao: 'empresa_alterada_cadastro', usuarioId: ator.id, em: agora, dados: { antes, depois: dados } });
    return { mudou: true };
  });
}

/** Desativar tira a empresa dos seletores e ela não recebe registro novo; o que já existe continua consultável. */
export async function definirEmpresaAtiva(db: DbOuTx, id: string, ativa: boolean, ator: UsuarioSessao, agora: Date = new Date()): Promise<void> {
  exigirGestorDeEmpresas(ator);
  await db.transaction(async (tx) => {
    const e = await travarEmpresa(tx, id);
    if (e.ativa === ativa) return;
    if (!ativa) {
      const [{ outras }] = await tx
        .select({ outras: sql<number>`count(*)::int` })
        .from(empresas)
        .where(and(eq(empresas.ativa, true), eq(empresas.aClassificar, false), ne(empresas.id, e.id)));
      if (outras === 0) throw new ErroCadastroEmpresa('O sistema precisa de pelo menos uma empresa ativa.');
    }
    await tx.update(empresas).set({ ativa }).where(eq(empresas.id, e.id));
    await registrarEvento(tx, {
      entidade: 'empresa',
      entidadeId: e.id,
      acao: 'empresa_alterada_cadastro',
      usuarioId: ator.id,
      em: agora,
      dados: { antes: { ativa: e.ativa }, depois: { ativa } },
    });
  });
}
