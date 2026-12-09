import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { PERFIS } from '../../modules/auth/perfis';

export const perfilEnum = pgEnum('perfil', PERFIS);

export const usuarios = pgTable(
  'usuarios',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    nome: text('nome').notNull(),
    email: text('email').notNull().unique(),
    senhaHash: text('senha_hash').notNull(),
    perfil: perfilEnum('perfil').notNull(),
    ativo: boolean('ativo').notNull().default(true),
    falhasLogin: integer('falhas_login').notNull().default(0),
    bloqueadoAte: timestamp('bloqueado_ate', { withTimezone: true }),
    criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
    // (extra) Entrada pelo Bitbrain: o id da pessoa no Bitbrain, ligado pelo e-mail na primeira entrada.
    bitbrainId: text('bitbrain_id'),
    ultimaEntradaBitbrainEm: timestamp('ultima_entrada_bitbrain_em', { withTimezone: true }),
  },
  (t) => [uniqueIndex('usuarios_bitbrain_id_uq').on(t.bitbrainId).where(sql`"bitbrain_id" is not null`)],
);

export const sessoes = pgTable(
  'sessoes',
  {
    // SHA-256 (hex) do token. O token em si fica só no cookie do navegador.
    id: text('id').primaryKey(),
    usuarioId: uuid('usuario_id')
      .notNull()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    expiraEm: timestamp('expira_em', { withTimezone: true }).notNull(),
    criadaEm: timestamp('criada_em', { withTimezone: true }).notNull().defaultNow(),
    // (extra) Como a pessoa entrou: com a senha das Devoluções ou pelo passe do Bitbrain.
    origem: text('origem').notNull().default('senha'),
  },
  (t) => [index('sessoes_usuario_idx').on(t.usuarioId), check('sessoes_origem', sql`"origem" in ('senha','bitbrain')`)],
);

/** (extra) Passes do Bitbrain já usados (jti): cada passe vale uma vez só. A linha some depois de expira_em. */
export const passesBitbrainUsados = pgTable('passes_bitbrain_usados', {
  jti: text('jti').primaryKey(),
  expiraEm: timestamp('expira_em', { withTimezone: true }).notNull(),
});
