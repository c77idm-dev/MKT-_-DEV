import { sql } from 'drizzle-orm';
import { bigserial, boolean, check, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { usuarios } from './auth';
import { contasBitbrain } from './contas-bitbrain';

/**
 * (extra, E34) Empresa = cada conta do Mercado Livre do cadastro (contas_bitbrain); as criadas à mão em Configurações ficam
 * sem conta. Independente do Fiscal (o emitente continua singleton). Nunca é apagada: `ativa = false` tira dos seletores.
 */
export const empresas = pgTable(
  'empresas',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    nome: text('nome').notNull(),
    /** Referência preguiçosa (ciclo de imports com mercado-livre.ts). */
    contaBitbrain: text('conta_bitbrain').references(() => contasBitbrain.empresa, { onDelete: 'restrict' }),
    /** Só informativo (14 dígitos); não substitui `configuracoes`. */
    cnpj: text('cnpj'),
    /**
     * (extra, 11/12) O código que o armazém do Full escreve à mão na sacola da retirada (ex.: IDMS). Opcional; letras e
     * números em maiúsculas, único entre as empresas quando preenchido. O Gestor preenche em Configurações › Empresas.
     */
    codigoSacola: text('codigo_sacola'),
    /** O balde do backfill: dados antigos sem conta. No máximo uma linha; só Gestor e Fiscal a veem. */
    aClassificar: boolean('a_classificar').notNull().default(false),
    ativa: boolean('ativa').notNull().default(true),
    criadaEm: timestamp('criada_em', { withTimezone: true }).notNull().defaultNow(),
    criadaPor: uuid('criada_por').references(() => usuarios.id, { onDelete: 'set null' }),
  },
  (t) => [
    uniqueIndex('empresas_nome_uq').on(sql`lower(${t.nome})`),
    uniqueIndex('empresas_conta_uq').on(t.contaBitbrain).where(sql`"conta_bitbrain" is not null`),
    uniqueIndex('empresas_balde_uq').on(t.aClassificar).where(sql`"a_classificar"`),
    uniqueIndex('empresas_codigo_sacola_uq').on(t.codigoSacola).where(sql`"codigo_sacola" is not null`),
    index('empresas_criada_por_idx').on(t.criadaPor),
    check('empresas_nome_tamanho', sql`char_length("nome") between 2 and 60`),
    check('empresas_balde_sem_conta', sql`not "a_classificar" or "conta_bitbrain" is null`),
    check('empresas_codigo_sacola_formato', sql`"codigo_sacola" is null or "codigo_sacola" ~ '^[A-Z0-9]{1,12}$'`),
  ],
);

/** Quais empresas cada Operador acessa (Gestor e Fiscal acessam todas, sem linhas aqui). */
export const usuariosEmpresas = pgTable(
  'usuarios_empresas',
  {
    usuarioId: uuid('usuario_id')
      .notNull()
      .references(() => usuarios.id, { onDelete: 'cascade' }),
    empresaId: uuid('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'restrict' }),
    criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
    criadoPor: uuid('criado_por').references(() => usuarios.id, { onDelete: 'set null' }),
  },
  (t) => [
    primaryKey({ columns: [t.usuarioId, t.empresaId] }),
    index('usuarios_empresas_empresa_idx').on(t.empresaId),
    index('usuarios_empresas_criado_por_idx').on(t.criadoPor),
  ],
);

/** Relatório do backfill da 0023, gravado em tabela (o migrate.ts descarta RAISE NOTICE). */
export const empresasBackfillRelatorio = pgTable('empresas_backfill_relatorio', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  chave: text('chave').notNull(),
  quantidade: integer('quantidade').notNull(),
  detalhe: jsonb('detalhe').$type<Record<string, unknown>>(),
});
