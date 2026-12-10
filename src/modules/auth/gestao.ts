import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { empresas, sessoes, usuarios, usuariosEmpresas } from '@/db/schema';
import { ehUuid } from '@/lib/uuid';
import { registrarEvento } from '@/modules/historico/eventos';
import { ehPerfil, type Perfil } from './perfis';
import { pode } from './permissoes';
import { criarUsuario, type DadosNovoUsuario, type UsuarioSessao } from './usuarios';

export class ErroGestaoUsuario extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = 'ErroGestaoUsuario';
  }
}

export type UsuarioLista = {
  id: string;
  nome: string;
  email: string;
  perfil: Perfil;
  ativo: boolean;
  /** (extra) A conta já foi ligada ao Bitbrain (tem `bitbrain_id`). */
  entraPeloBitbrain: boolean;
  ultimaEntradaBitbrainEm: Date | null;
};

const MSG_ULTIMO_GESTOR = 'O sistema precisa de pelo menos um Gestor ativo.';

function exigirGestor(ator: UsuarioSessao) {
  if (!pode(ator.perfil, 'administrar')) throw new ErroGestaoUsuario('Só o Gestor gerencia usuários.');
}

function exigirOutroUsuario(alvoId: string, ator: UsuarioSessao, mensagem: string) {
  if (alvoId === ator.id) throw new ErroGestaoUsuario(mensagem);
  if (!ehUuid(alvoId)) throw new ErroGestaoUsuario('Usuário não encontrado.');
}

/**
 * Trava que serializa toda mudança de perfil ou de situação (ativo): o volume é minúsculo. Chave de duas partes
 * (espaço 2 = gestão de usuários) para não colidir com outras travas do sistema (espaço 1 = rastreio no recebimento).
 */
const ESPACO_TRAVA_USUARIOS = 2;
const TRAVA_GESTORES = 727_001;

/**
 * Primeira coisa de toda transação que muda perfil ou ativo. Sem ela, dois Gestores que se rebaixam ao mesmo tempo
 * travam cada um a linha do próprio alvo e esperam a do outro (deadlock). Com ela, uma operação por vez.
 */
async function serializarMudancas(tx: DbOuTx) {
  await tx.execute(sql`select pg_advisory_xact_lock(${ESPACO_TRAVA_USUARIOS}, ${TRAVA_GESTORES})`);
}

/** Dentro da transação (já serializada): confere que, tirando o alvo, ainda sobra um Gestor ativo. */
async function exigirOutroGestorAtivo(tx: DbOuTx, alvoId: string) {
  const outros = await tx
    .select({ id: usuarios.id })
    .from(usuarios)
    .where(and(eq(usuarios.perfil, 'GESTOR'), eq(usuarios.ativo, true), ne(usuarios.id, alvoId)));
  if (outros.length === 0) throw new ErroGestaoUsuario(MSG_ULTIMO_GESTOR);
}

export async function listarUsuarios(db: DbOuTx): Promise<UsuarioLista[]> {
  return db
    .select({
      id: usuarios.id,
      nome: usuarios.nome,
      email: usuarios.email,
      perfil: usuarios.perfil,
      ativo: usuarios.ativo,
      entraPeloBitbrain: sql<boolean>`${usuarios.bitbrainId} is not null`,
      ultimaEntradaBitbrainEm: usuarios.ultimaEntradaBitbrainEm,
    })
    .from(usuarios)
    .orderBy(desc(usuarios.ativo), asc(usuarios.nome));
}

/**
 * (extra) O Gestor desliga a conta do Bitbrain: limpa o vínculo (`bitbrain_id`) e apaga só as sessões abertas pelo
 * Bitbrain; a sessão por senha continua. Quem não está ligado não muda nada nem gera evento. A pessoa pode ser
 * ligada de novo na próxima entrada pelo Bitbrain.
 */
export async function desligarDoBitbrain(db: DbOuTx, alvoId: string, ator: UsuarioSessao): Promise<void> {
  exigirGestor(ator);
  if (!ehUuid(alvoId)) throw new ErroGestaoUsuario('Usuário não encontrado.');
  await db.transaction(async (tx) => {
    const [alvo] = await tx.select({ bitbrainId: usuarios.bitbrainId }).from(usuarios).where(eq(usuarios.id, alvoId)).for('update');
    if (!alvo) throw new ErroGestaoUsuario('Usuário não encontrado.');
    if (alvo.bitbrainId === null) return;
    await tx.update(usuarios).set({ bitbrainId: null }).where(eq(usuarios.id, alvoId));
    await tx.delete(sessoes).where(and(eq(sessoes.usuarioId, alvoId), eq(sessoes.origem, 'bitbrain')));
    await registrarEvento(tx, { entidade: 'usuario', entidadeId: alvoId, acao: 'usuario_desligado_bitbrain', usuarioId: ator.id });
  });
}

export async function criarUsuarioPeloGestor(db: DbOuTx, dados: DadosNovoUsuario, ator: UsuarioSessao): Promise<UsuarioSessao> {
  exigirGestor(ator);
  // Usuário e evento do histórico na mesma transação: se o evento falhar, o usuário não fica criado sem registro.
  return db.transaction(async (tx) => {
    const novo = await criarUsuario(tx, dados);
    await registrarEvento(tx, { entidade: 'usuario', entidadeId: novo.id, acao: 'usuario_criado', para: novo.perfil, usuarioId: ator.id });
    if (novo.perfil === 'OPERADOR') await vincularOperadorATodasAsEmpresas(tx, novo.id, ator.id);
    return novo;
  });
}

/** A sessão aberta já passa a valer com o perfil novo: o perfil é lido do banco a cada página. */
export async function alterarPerfil(db: DbOuTx, alvoId: string, perfil: string, ator: UsuarioSessao): Promise<void> {
  exigirGestor(ator);
  exigirOutroUsuario(alvoId, ator, 'Você não pode mudar o próprio perfil.');
  if (!ehPerfil(perfil)) throw new ErroGestaoUsuario('Perfil inválido.');
  await db.transaction(async (tx) => {
    await serializarMudancas(tx);
    const [antes] = await tx.select({ perfil: usuarios.perfil, ativo: usuarios.ativo }).from(usuarios).where(eq(usuarios.id, alvoId));
    if (!antes) throw new ErroGestaoUsuario('Usuário não encontrado.');
    if (antes.perfil === perfil) return;
    if (antes.perfil === 'GESTOR' && antes.ativo) await exigirOutroGestorAtivo(tx, alvoId);
    await tx.update(usuarios).set({ perfil }).where(eq(usuarios.id, alvoId));
    await registrarEvento(tx, { entidade: 'usuario', entidadeId: alvoId, acao: 'perfil_alterado', de: antes.perfil, para: perfil, usuarioId: ator.id });
    if (perfil === 'OPERADOR') await vincularOperadorATodasAsEmpresas(tx, alvoId, ator.id);
  });
}

/** Spec §6.8: desativar encerra as sessões do usuário na hora. Reativar também zera o bloqueio por senha errada. */
export async function definirAtivo(db: DbOuTx, alvoId: string, ativo: boolean, ator: UsuarioSessao): Promise<void> {
  exigirGestor(ator);
  exigirOutroUsuario(alvoId, ator, 'Você não pode desativar o próprio usuário.');
  await db.transaction(async (tx) => {
    await serializarMudancas(tx);
    const [antes] = await tx.select({ perfil: usuarios.perfil, ativo: usuarios.ativo }).from(usuarios).where(eq(usuarios.id, alvoId));
    if (!antes) throw new ErroGestaoUsuario('Usuário não encontrado.');
    if (!ativo && antes.perfil === 'GESTOR' && antes.ativo) await exigirOutroGestorAtivo(tx, alvoId);
    await tx
      .update(usuarios)
      .set(ativo ? { ativo: true, falhasLogin: 0, bloqueadoAte: null } : { ativo: false })
      .where(eq(usuarios.id, alvoId));
    if (!ativo) await tx.delete(sessoes).where(eq(sessoes.usuarioId, alvoId));
    await registrarEvento(tx, {
      entidade: 'usuario',
      entidadeId: alvoId,
      acao: ativo ? 'usuario_reativado' : 'usuario_desativado',
      usuarioId: ator.id,
    });
  });
}

// --- (extra, E34; contrato §8.5) As empresas de cada Operador (`usuarios_empresas`). ---

/**
 * (extra, 07/12) O Operador trabalha com todas as empresas: ao nascer Operador (ou virar Operador sem nenhum vínculo),
 * fica vinculado a todas as empresas ativas fora do balde "A classificar". O Gestor pode desmarcar depois na tela de
 * Usuários. Quem já tem algum vínculo fica como está. Grava o evento `usuario_empresas_alteradas` com o antes e o depois.
 */
async function vincularOperadorATodasAsEmpresas(tx: DbOuTx, usuarioId: string, atorId: string): Promise<void> {
  const [jaTem] = await tx.select({ id: usuariosEmpresas.empresaId }).from(usuariosEmpresas).where(eq(usuariosEmpresas.usuarioId, usuarioId)).limit(1);
  if (jaTem) return;
  const ativas = await tx
    .select({ id: empresas.id })
    .from(empresas)
    .where(and(eq(empresas.ativa, true), eq(empresas.aClassificar, false)));
  if (ativas.length === 0) return;
  const depois = ativas.map((e) => e.id).sort();
  await tx.insert(usuariosEmpresas).values(depois.map((empresaId) => ({ usuarioId, empresaId, criadoPor: atorId }))).onConflictDoNothing();
  await registrarEvento(tx, {
    entidade: 'usuario',
    entidadeId: usuarioId,
    acao: 'usuario_empresas_alteradas',
    usuarioId: atorId,
    dados: { antes: [], depois, entraram: depois, sairam: [], origem: 'operador_novo' },
  });
}

/** As empresas vinculadas a cada usuário (ids), para a tela de Usuários. Gestor e Fiscal não têm vínculo: veem todas. */
export async function empresasDosUsuarios(db: DbOuTx): Promise<Map<string, string[]>> {
  const linhas = await db
    .select({ usuarioId: usuariosEmpresas.usuarioId, empresaId: usuariosEmpresas.empresaId })
    .from(usuariosEmpresas)
    .innerJoin(empresas, eq(empresas.id, usuariosEmpresas.empresaId))
    .orderBy(asc(empresas.nome));
  const mapa = new Map<string, string[]>();
  for (const l of linhas) mapa.set(l.usuarioId, [...(mapa.get(l.usuarioId) ?? []), l.empresaId]);
  return mapa;
}

/**
 * O Gestor define as empresas de um Operador (pode ser mais de uma; nenhuma = "Peça ao Gestor para liberar uma empresa").
 * Só empresas ativas e fora do balde "A classificar". Troca o conjunto inteiro numa transação e grava um evento
 * `usuario_empresas_alteradas` com o antes e o depois. A trava dos gestores (perfil e ativo) não se aplica.
 */
export async function definirEmpresasDoUsuario(
  db: DbOuTx,
  alvoId: string,
  empresaIds: readonly string[],
  ator: UsuarioSessao,
  agora: Date = new Date(),
): Promise<{ mudou: boolean }> {
  exigirGestor(ator);
  if (!ehUuid(alvoId)) throw new ErroGestaoUsuario('Usuário não encontrado.');
  if (empresaIds.some((id) => !ehUuid(id))) throw new ErroGestaoUsuario('Empresa não encontrada.');
  const depois = [...new Set(empresaIds)];
  return db.transaction(async (tx) => {
    const [alvo] = await tx.select({ perfil: usuarios.perfil }).from(usuarios).where(eq(usuarios.id, alvoId)).for('update');
    if (!alvo) throw new ErroGestaoUsuario('Usuário não encontrado.');
    if (alvo.perfil !== 'OPERADOR') throw new ErroGestaoUsuario('Gestor e Fiscal acessam todas as empresas: o vínculo é só do Operador.');
    if (depois.length > 0) {
      const validas = await tx
        .select({ id: empresas.id })
        .from(empresas)
        .where(and(inArray(empresas.id, depois), eq(empresas.ativa, true), eq(empresas.aClassificar, false)));
      if (validas.length !== depois.length) throw new ErroGestaoUsuario('Empresa não encontrada ou inativa.');
    }
    const antes = (await tx.select({ id: usuariosEmpresas.empresaId }).from(usuariosEmpresas).where(eq(usuariosEmpresas.usuarioId, alvoId))).map(
      (l) => l.id,
    );
    const sair = antes.filter((id) => !depois.includes(id));
    const entrar = depois.filter((id) => !antes.includes(id));
    if (sair.length === 0 && entrar.length === 0) return { mudou: false };
    if (sair.length > 0) {
      await tx.delete(usuariosEmpresas).where(and(eq(usuariosEmpresas.usuarioId, alvoId), inArray(usuariosEmpresas.empresaId, sair)));
    }
    if (entrar.length > 0) {
      await tx.insert(usuariosEmpresas).values(entrar.map((empresaId) => ({ usuarioId: alvoId, empresaId, criadoPor: ator.id, criadoEm: agora })));
    }
    await registrarEvento(tx, {
      entidade: 'usuario',
      entidadeId: alvoId,
      acao: 'usuario_empresas_alteradas',
      usuarioId: ator.id,
      em: agora,
      dados: { antes: [...antes].sort(), depois: [...depois].sort(), entraram: entrar, sairam: sair },
    });
    return { mudou: true };
  });
}
