import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { devolucoes, empresas, evidencias, retiradasFull, usuariosEmpresas } from '@/db/schema';
import { ehUuid } from '@/lib/uuid';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import {
  ErroEmpresa,
  MENSAGEM_DEVOLUCAO_NAO_ENCONTRADA,
  MENSAGEM_EMPRESA_NAO_ENCONTRADA,
  MENSAGEM_RETIRADA_NAO_ENCONTRADA,
  type Empresa,
} from './tipos';

const COLUNAS = {
  id: empresas.id,
  nome: empresas.nome,
  contaBitbrain: empresas.contaBitbrain,
  aClassificar: empresas.aClassificar,
  ativa: empresas.ativa,
};

/** Ativas primeiro, o balde por último, depois por nome. */
function ordenar(lista: Empresa[]): Empresa[] {
  return [...lista].sort(
    (a, b) => Number(b.ativa) - Number(a.ativa) || Number(a.aClassificar) - Number(b.aClassificar) || a.nome.localeCompare(b.nome, 'pt-BR'),
  );
}

/** Perfil que acessa todas as empresas sem linha em `usuarios_empresas`. */
function veTodas(usuario: UsuarioSessao): boolean {
  return usuario.perfil === 'GESTOR' || usuario.perfil === 'FISCAL';
}

/**
 * Empresas que o usuário acessa. Gestor e Fiscal: todas (as inativas também, para consultar o histórico; elas só não recebem
 * registro novo), mais o balde "A classificar" quando há registro nele ou ainda sem empresa. Operador: só as vinculadas e ativas.
 */
export async function empresasDoUsuario(db: DbOuTx, usuario: UsuarioSessao): Promise<Empresa[]> {
  if (veTodas(usuario)) {
    const todas = await db.select(COLUNAS).from(empresas).orderBy(asc(empresas.nome));
    const balde = todas.find((e) => e.aClassificar);
    let incluirBalde = false;
    if (balde) {
      const [d] = await db
        .select({ um: sql<number>`1` })
        .from(devolucoes)
        .where(or(isNull(devolucoes.empresaId), eq(devolucoes.empresaId, balde.id)))
        .limit(1);
      const [r] = d
        ? [d]
        : await db
            .select({ um: sql<number>`1` })
            .from(retiradasFull)
            .where(or(isNull(retiradasFull.empresaId), eq(retiradasFull.empresaId, balde.id)))
            .limit(1);
      incluirBalde = Boolean(r);
    }
    return ordenar(todas.filter((e) => !e.aClassificar || incluirBalde));
  }
  const vinculadas = await db
    .select(COLUNAS)
    .from(usuariosEmpresas)
    .innerJoin(empresas, eq(empresas.id, usuariosEmpresas.empresaId))
    .where(and(eq(usuariosEmpresas.usuarioId, usuario.id), eq(empresas.ativa, true), eq(empresas.aClassificar, false)));
  return ordenar(vinculadas);
}

/**
 * Confere o acesso à empresa; sem acesso responde "não encontrada" (igual a id inexistente). Com `escrita`, exige também
 * empresa ativa e fora do balde (nada novo nasce em empresa inativa nem no "A classificar").
 */
export async function exigirAcessoEmpresa(
  db: DbOuTx,
  usuario: UsuarioSessao,
  empresaId: string,
  opcoes: { escrita?: boolean } = {},
): Promise<Empresa> {
  if (!ehUuid(empresaId)) throw new ErroEmpresa(MENSAGEM_EMPRESA_NAO_ENCONTRADA);
  const empresa = (await empresasDoUsuario(db, usuario)).find((e) => e.id === empresaId);
  if (!empresa) throw new ErroEmpresa(MENSAGEM_EMPRESA_NAO_ENCONTRADA);
  if (opcoes.escrita && (!empresa.ativa || empresa.aClassificar)) {
    throw new ErroEmpresa('Esta empresa não recebe registros novos. Escolha outra.');
  }
  return empresa;
}

async function idDoBalde(db: DbOuTx): Promise<string | null> {
  const [b] = await db.select({ id: empresas.id }).from(empresas).where(eq(empresas.aClassificar, true)).limit(1);
  return b?.id ?? null;
}

/** Decide o acesso a um registro pela empresa dele (nula = balde, só Gestor e Fiscal). */
async function acessoAoRegistro(db: DbOuTx, usuario: UsuarioSessao, empresaId: string | null, mensagem: string): Promise<{ empresaId: string }> {
  if (veTodas(usuario)) {
    const id = empresaId ?? (await idDoBalde(db));
    if (!id) throw new ErroEmpresa(mensagem);
    return { empresaId: id };
  }
  if (!empresaId) throw new ErroEmpresa(mensagem);
  const permitidas = await empresasDoUsuario(db, usuario);
  if (!permitidas.some((e) => e.id === empresaId)) throw new ErroEmpresa(mensagem);
  return { empresaId };
}

/** Acesso por id (detalhe, foto, dossiê, ação). Fora do acesso: "não encontrada". Não filtra apagada (as ações de Apagadas precisam dela). */
export async function exigirAcessoDevolucao(db: DbOuTx, usuario: UsuarioSessao, devolucaoId: string): Promise<{ empresaId: string }> {
  if (!ehUuid(devolucaoId)) throw new ErroEmpresa(MENSAGEM_DEVOLUCAO_NAO_ENCONTRADA);
  const [d] = await db.select({ empresaId: devolucoes.empresaId }).from(devolucoes).where(eq(devolucoes.id, devolucaoId));
  if (!d) throw new ErroEmpresa(MENSAGEM_DEVOLUCAO_NAO_ENCONTRADA);
  return acessoAoRegistro(db, usuario, d.empresaId, MENSAGEM_DEVOLUCAO_NAO_ENCONTRADA);
}

export async function exigirAcessoRetirada(db: DbOuTx, usuario: UsuarioSessao, retiradaId: string): Promise<{ empresaId: string }> {
  if (!ehUuid(retiradaId)) throw new ErroEmpresa(MENSAGEM_RETIRADA_NAO_ENCONTRADA);
  const [r] = await db.select({ empresaId: retiradasFull.empresaId }).from(retiradasFull).where(eq(retiradasFull.id, retiradaId));
  if (!r) throw new ErroEmpresa(MENSAGEM_RETIRADA_NAO_ENCONTRADA);
  return acessoAoRegistro(db, usuario, r.empresaId, MENSAGEM_RETIRADA_NAO_ENCONTRADA);
}

/** O mesmo acesso pelo código DEV-… (rotas de arquivo e dossiê). Código que não existe também responde "não encontrada". */
export async function exigirAcessoDevolucaoPorCodigo(db: DbOuTx, usuario: UsuarioSessao, codigo: string): Promise<{ empresaId: string; devolucaoId: string }> {
  const [d] = await db.select({ id: devolucoes.id }).from(devolucoes).where(eq(devolucoes.codigo, codigo));
  if (!d) throw new ErroEmpresa(MENSAGEM_DEVOLUCAO_NAO_ENCONTRADA);
  return { ...(await exigirAcessoDevolucao(db, usuario, d.id)), devolucaoId: d.id };
}

/**
 * O acesso a uma evidência pela empresa do dono (devolução ou retirada). Fora do acesso: "não encontrada".
 * Usado pelo link assinado de mídia: o link vale para quem pode ver a devolução. Arquivo que NÃO é evidência (DANFE e XML da NF,
 * que o /api/arquivos também serve e são do Fiscal, fora do escopo por empresa da E34) segue só com sessão e assinatura.
 */
export async function exigirAcessoEvidenciaPorCaminho(db: DbOuTx, usuario: UsuarioSessao, caminho: string): Promise<void> {
  const [e] = await db.select({ devolucaoId: evidencias.devolucaoId, retiradaId: evidencias.retiradaId }).from(evidencias).where(eq(evidencias.caminho, caminho)).limit(1);
  if (!e) return;
  if (e.devolucaoId) await exigirAcessoDevolucao(db, usuario, e.devolucaoId);
  else if (e.retiradaId) await exigirAcessoRetirada(db, usuario, e.retiradaId);
  else throw new ErroEmpresa('Arquivo não encontrado.');
}

/** Empresas pelo id, na ordem pedida (uso interno: nomes em telas e relatórios). */
export async function empresasPorId(db: DbOuTx, ids: string[]): Promise<Empresa[]> {
  if (ids.length === 0) return [];
  return db.select(COLUNAS).from(empresas).where(inArray(empresas.id, ids));
}
