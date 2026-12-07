import { sql } from 'drizzle-orm';
import { boolean, check, foreignKey, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { usuarios } from './auth';
import { devolucoes } from './devolucoes';
import { empresas } from './empresas';
import { evidencias } from './evidencias';
import { retiradasFull } from './retiradas';

/** (extra, E34) Uma conversa por devolução, criada na primeira mensagem. A empresa vem da devolução (FK composta, on update cascade). */
export const conversas = pgTable(
  'conversas',
  {
    devolucaoId: uuid('devolucao_id')
      .primaryKey()
      .references(() => devolucoes.id, { onDelete: 'cascade' }),
    empresaId: uuid('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'restrict' }),
    situacao: text('situacao').notNull(),
    ultimaMensagemEm: timestamp('ultima_mensagem_em', { withTimezone: true }).notNull(),
    ultimaDoPerfil: text('ultima_do_perfil').notNull(),
    operadorVistoAte: timestamp('operador_visto_ate', { withTimezone: true }),
    gestorVistoAte: timestamp('gestor_visto_ate', { withTimezone: true }),
    gestorVistoPor: uuid('gestor_visto_por').references(() => usuarios.id, { onDelete: 'set null' }),
    resolvidaEm: timestamp('resolvida_em', { withTimezone: true }),
    resolvidaPor: uuid('resolvida_por').references(() => usuarios.id, { onDelete: 'set null' }),
  },
  (t) => [
    foreignKey({ columns: [t.devolucaoId, t.empresaId], foreignColumns: [devolucoes.id, devolucoes.empresaId], name: 'conversas_devolucao_empresa_fk' }).onUpdate('cascade'),
    index('conversas_empresa_situacao_idx').on(t.empresaId, t.situacao, t.ultimaMensagemEm.desc()),
    index('conversas_gestor_visto_por_idx').on(t.gestorVistoPor),
    index('conversas_resolvida_por_idx').on(t.resolvidaPor),
    check('conversas_situacao', sql`"situacao" in ('AGUARDANDO_GESTOR', 'RESPONDIDA', 'RESOLVIDA')`),
    check('conversas_ultima_do_perfil', sql`"ultima_do_perfil" in ('OPERADOR', 'GESTOR')`),
    check('conversas_resolvida', sql`("situacao" = 'RESOLVIDA') = ("resolvida_em" is not null)`),
  ],
);

/** Mensagem do chat: não se edita nem se apaga (some só com a devolução expurgada). */
export const mensagensDevolucao = pgTable(
  'mensagens_devolucao',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    devolucaoId: uuid('devolucao_id')
      .notNull()
      .references(() => devolucoes.id, { onDelete: 'cascade' }),
    empresaId: uuid('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'restrict' }),
    autorId: uuid('autor_id').references(() => usuarios.id, { onDelete: 'set null' }),
    /** Retrato do perfil na hora. */
    autorPerfil: text('autor_perfil').notNull(),
    texto: text('texto'),
    evidenciaId: uuid('evidencia_id')
      .unique()
      .references(() => evidencias.id, { onDelete: 'set null' }),
    /** A foto pode sumir (prazo de guarda): o CHECK continua valendo. */
    tinhaFoto: boolean('tinha_foto').notNull().default(false),
    criadaEm: timestamp('criada_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.devolucaoId, t.empresaId], foreignColumns: [devolucoes.id, devolucoes.empresaId], name: 'mensagens_devolucao_empresa_fk' }).onUpdate('cascade'),
    index('mensagens_devolucao_devolucao_idx').on(t.devolucaoId, t.criadaEm),
    index('mensagens_devolucao_empresa_idx').on(t.empresaId),
    index('mensagens_devolucao_autor_idx').on(t.autorId),
    check('mensagens_autor_perfil', sql`"autor_perfil" in ('OPERADOR', 'GESTOR')`),
    check('mensagens_texto_tamanho', sql`"texto" is null or char_length(btrim("texto")) between 1 and 2000`),
    check('mensagens_texto_ou_foto', sql`"texto" is not null or "evidencia_id" is not null or "tinha_foto"`),
  ],
);

/**
 * (extra, E35, D13) Uma conversa por retirada do Full, criada na primeira mensagem: as mesmas colunas e regras de `conversas`,
 * em tabela própria (a das devoluções tem a devolução como chave primária e está em produção). A empresa vem da retirada
 * (FK composta, on update cascade: "Mudar de empresa" leva a conversa junto).
 */
export const conversasRetirada = pgTable(
  'conversas_retirada',
  {
    retiradaId: uuid('retirada_id')
      .primaryKey()
      .references(() => retiradasFull.id, { onDelete: 'cascade' }),
    empresaId: uuid('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'restrict' }),
    situacao: text('situacao').notNull(),
    ultimaMensagemEm: timestamp('ultima_mensagem_em', { withTimezone: true }).notNull(),
    ultimaDoPerfil: text('ultima_do_perfil').notNull(),
    operadorVistoAte: timestamp('operador_visto_ate', { withTimezone: true }),
    gestorVistoAte: timestamp('gestor_visto_ate', { withTimezone: true }),
    gestorVistoPor: uuid('gestor_visto_por').references(() => usuarios.id, { onDelete: 'set null' }),
    resolvidaEm: timestamp('resolvida_em', { withTimezone: true }),
    resolvidaPor: uuid('resolvida_por').references(() => usuarios.id, { onDelete: 'set null' }),
  },
  (t) => [
    foreignKey({ columns: [t.retiradaId, t.empresaId], foreignColumns: [retiradasFull.id, retiradasFull.empresaId], name: 'conversas_retirada_retirada_empresa_fk' }).onUpdate(
      'cascade',
    ),
    index('conversas_retirada_empresa_situacao_idx').on(t.empresaId, t.situacao, t.ultimaMensagemEm.desc()),
    index('conversas_retirada_gestor_visto_por_idx').on(t.gestorVistoPor),
    index('conversas_retirada_resolvida_por_idx').on(t.resolvidaPor),
    check('conversas_retirada_situacao', sql`"situacao" in ('AGUARDANDO_GESTOR', 'RESPONDIDA', 'RESOLVIDA')`),
    check('conversas_retirada_ultima_do_perfil', sql`"ultima_do_perfil" in ('OPERADOR', 'GESTOR')`),
    check('conversas_retirada_resolvida', sql`("situacao" = 'RESOLVIDA') = ("resolvida_em" is not null)`),
  ],
);

/** (extra, E35) Mensagem do chat da retirada: não se edita nem se apaga (some só com a retirada expurgada). */
export const mensagensRetirada = pgTable(
  'mensagens_retirada',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    retiradaId: uuid('retirada_id')
      .notNull()
      .references(() => retiradasFull.id, { onDelete: 'cascade' }),
    empresaId: uuid('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'restrict' }),
    autorId: uuid('autor_id').references(() => usuarios.id, { onDelete: 'set null' }),
    /** Retrato do perfil na hora. */
    autorPerfil: text('autor_perfil').notNull(),
    texto: text('texto'),
    evidenciaId: uuid('evidencia_id')
      .unique()
      .references(() => evidencias.id, { onDelete: 'set null' }),
    /** A foto pode sumir (prazo de guarda): o CHECK continua valendo. */
    tinhaFoto: boolean('tinha_foto').notNull().default(false),
    criadaEm: timestamp('criada_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({ columns: [t.retiradaId, t.empresaId], foreignColumns: [retiradasFull.id, retiradasFull.empresaId], name: 'mensagens_retirada_empresa_fk' }).onUpdate('cascade'),
    index('mensagens_retirada_retirada_idx').on(t.retiradaId, t.criadaEm),
    index('mensagens_retirada_empresa_idx').on(t.empresaId),
    index('mensagens_retirada_autor_idx').on(t.autorId),
    check('mensagens_retirada_autor_perfil', sql`"autor_perfil" in ('OPERADOR', 'GESTOR')`),
    check('mensagens_retirada_texto_tamanho', sql`"texto" is null or char_length(btrim("texto")) between 1 and 2000`),
    check('mensagens_retirada_texto_ou_foto', sql`"texto" is not null or "evidencia_id" is not null or "tinha_foto"`),
  ],
);
