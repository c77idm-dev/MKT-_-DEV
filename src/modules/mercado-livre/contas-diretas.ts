import { and, asc, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import type { TokensML } from '@/conectores/marketplace/mercadolivre/oauth';
import type { DbOuTx } from '@/db/client';
import { contasBitbrain, contasMarketplace, usuarios } from '@/db/schema';
import { cifrar } from '@/lib/cifra';
import { pode } from '@/modules/auth/permissoes';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { registrarEvento } from '@/modules/historico/eventos';
import { chaveCriptografia, type ConfigML } from './config';
import { ErroContaML } from './contas';
import type { SituacaoConta } from './dominio';

/**
 * (extra) Conexão direta com o ML, conta por conta do Bitbrain. Não importa contas-bitbrain.ts (evita import circular
 * com fabrica-conector.ts): consulta o schema direto.
 */

export type MotivoRecusaDireta = 'conta_desconhecida' | 'conta_errada' | 'vendedor_repetido';

/** `vendedor` = o vendedor que o ML devolveu na autorização (id público, sem token). */
export class ErroContaDireta extends Error {
  constructor(
    public readonly motivo: MotivoRecusaDireta,
    public readonly vendedor: string,
  ) {
    super(`Conexão direta recusada (${motivo}).`);
    this.name = 'ErroContaDireta';
  }
}

export type ContaDireta = {
  id: string;
  conta: string;
  sellerId: string;
  situacao: SituacaoConta;
  conectadaEm: Date;
  conectadaPorNome: string | null;
};

export async function listarContasDiretas(db: DbOuTx): Promise<ContaDireta[]> {
  const linhas = await db
    .select({
      id: contasMarketplace.id,
      conta: contasMarketplace.conta,
      sellerId: contasMarketplace.sellerId,
      situacao: contasMarketplace.situacao,
      conectadaEm: contasMarketplace.conectadaEm,
      conectadaPorNome: usuarios.nome,
    })
    .from(contasMarketplace)
    .leftJoin(usuarios, eq(usuarios.id, contasMarketplace.conectadaPor))
    .where(isNotNull(contasMarketplace.conta))
    .orderBy(asc(contasMarketplace.conta));
  return linhas.flatMap((l) => (l.conta === null ? [] : [{ ...l, conta: l.conta }]));
}

export async function contaDiretaDe(db: DbOuTx, conta: string): Promise<{ id: string; sellerId: string; situacao: SituacaoConta } | null> {
  const [linha] = await db
    .select({ id: contasMarketplace.id, sellerId: contasMarketplace.sellerId, situacao: contasMarketplace.situacao })
    .from(contasMarketplace)
    .where(eq(contasMarketplace.conta, conta));
  return linha ?? null;
}

/** Chaves de contas_bitbrain cujo seller_id aparece em mais de uma linha. */
export async function contasComVendedorRepetido(db: DbOuTx): Promise<Set<string>> {
  const repetidos = db
    .select({ sellerId: contasBitbrain.sellerId })
    .from(contasBitbrain)
    .groupBy(contasBitbrain.sellerId)
    .having(sql`count(*) > 1`);
  const linhas = await db.select({ empresa: contasBitbrain.empresa }).from(contasBitbrain).where(inArray(contasBitbrain.sellerId, repetidos));
  return new Set(linhas.map((l) => l.empresa));
}

export async function conectarContaDireta(
  db: DbOuTx,
  p: { tokens: TokensML; conta: string; usuario: UsuarioSessao; config: ConfigML; agora: Date },
): Promise<{ contaId: string }> {
  const { tokens, conta, usuario, config, agora } = p;
  if (!pode(usuario.perfil, 'administrar')) throw new ErroContaML('Só o Gestor conecta a conta do Mercado Livre.');
  const chave = chaveCriptografia(config);
  const sellerId = String(tokens.userId);
  return db.transaction(async (tx) => {
    const [alvo] = await tx.select({ sellerId: contasBitbrain.sellerId }).from(contasBitbrain).where(eq(contasBitbrain.empresa, conta));
    if (!alvo) throw new ErroContaDireta('conta_desconhecida', sellerId);
    if ((await contasComVendedorRepetido(tx)).has(conta)) throw new ErroContaDireta('vendedor_repetido', sellerId);
    if (sellerId !== alvo.sellerId) throw new ErroContaDireta('conta_errada', sellerId);
    // Troca cruzada: a linha deste vendedor já é de OUTRA conta. Ligar esta moveria a linha e a outra deixaria de ser
    // direta sem evento. Linha com `conta` nula (antiga, do modo api) continua sendo adotada.
    const [dono] = await tx
      .select({ conta: contasMarketplace.conta })
      .from(contasMarketplace)
      .where(and(eq(contasMarketplace.canal, 'MERCADO_LIVRE'), eq(contasMarketplace.sellerId, sellerId)));
    if (dono?.conta != null && dono.conta !== conta) throw new ErroContaDireta('vendedor_repetido', sellerId);
    // O Bitbrain pode ter trocado o vendedor da conta desde a última conexão: a linha antiga (outro vendedor) sairia
    // pelo índice único de `conta`. A conta passa a valer com o vendedor que o Bitbrain lista hoje e o Gestor autorizou.
    await tx.delete(contasMarketplace).where(and(eq(contasMarketplace.conta, conta), ne(contasMarketplace.sellerId, sellerId)));
    const valores = {
      conta,
      accessToken: cifrar(tokens.accessToken, chave),
      refreshToken: cifrar(tokens.refreshToken, chave),
      expiraEm: new Date(tokens.expiraEm),
      situacao: 'ATIVA' as const,
      escopo: tokens.escopo || null,
      conectadaPor: usuario.id,
      conectadaEm: agora,
      atualizadaEm: agora,
    };
    const [linha] = await tx
      .insert(contasMarketplace)
      .values({ canal: 'MERCADO_LIVRE', sellerId, ...valores })
      .onConflictDoUpdate({ target: [contasMarketplace.canal, contasMarketplace.sellerId], set: valores })
      .returning({ id: contasMarketplace.id });
    await registrarEvento(tx, {
      entidade: 'conta_bitbrain',
      entidadeId: conta,
      acao: 'ml_conta_direta_conectada',
      usuarioId: usuario.id,
      dados: { sellerId },
      em: agora,
    });
    return { contaId: linha.id };
  });
}

/** Apaga a conexão direta da conta: ela volta a ser lida pelo Bitbrain. `false` (sem evento) quando não havia conexão. */
export async function voltarAoBitbrain(db: DbOuTx, conta: string, usuario: UsuarioSessao, agora: Date): Promise<boolean> {
  if (!pode(usuario.perfil, 'administrar')) throw new ErroContaML('Só o Gestor desconecta a conta do Mercado Livre.');
  return db.transaction(async (tx) => {
    const apagadas = await tx.delete(contasMarketplace).where(eq(contasMarketplace.conta, conta)).returning({ sellerId: contasMarketplace.sellerId });
    for (const apagada of apagadas) {
      await registrarEvento(tx, {
        entidade: 'conta_bitbrain',
        entidadeId: conta,
        acao: 'ml_conta_direta_desconectada',
        usuarioId: usuario.id,
        dados: { sellerId: apagada.sellerId },
        em: agora,
      });
    }
    return apagadas.length > 0;
  });
}
