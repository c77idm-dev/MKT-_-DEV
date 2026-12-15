import { sql } from 'drizzle-orm';
import { check, index, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { empresas } from './empresas';

/** Spec §5.1 (Fornecedor). CNPJ sem pontuação, numérico ou alfanumérico. */
export const fornecedores = pgTable('fornecedores', {
  id: uuid('id').primaryKey().defaultRandom(),
  razaoSocial: text('razao_social').notNull(),
  cnpj: text('cnpj').notNull().unique(),
  ie: text('ie'),
  logradouro: text('logradouro'),
  numero: text('numero'),
  complemento: text('complemento'),
  bairro: text('bairro'),
  cidade: text('cidade'),
  uf: text('uf'),
  cep: text('cep'),
  contatoSac: text('contato_sac'),
  emailSac: text('email_sac'),
  criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  atualizadoEm: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
});

/** Spec §5.1 (Produto). SKU único, em maiúsculas. */
export const produtos = pgTable(
  'produtos',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    sku: text('sku').notNull().unique(),
    ean: text('ean'),
    descricao: text('descricao').notNull(),
    fornecedorId: uuid('fornecedor_id').references(() => fornecedores.id, { onDelete: 'set null' }),
    ncm: text('ncm'),
    custo: numeric('custo', { precision: 12, scale: 2 }),
    unidade: text('unidade'),
    /** Produtos do ML (extra, emenda E22): foto principal do anúncio (só https) e o id do anúncio (MLB...). A sincronização só preenche vazios. */
    fotoUrl: text('foto_url'),
    mlItemId: text('ml_item_id'),
    criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
    atualizadoEm: timestamp('atualizado_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('produtos_ean_idx').on(t.ean),
    index('produtos_fornecedor_idx').on(t.fornecedorId),
    // (extra, catálogo do ML) A procura do dono do EAN compara sem zeros à esquerda (`ltrim(ean, '0') = ltrim($1, '0')`) e roda
    // milhares de vezes por importação: a expressão do índice tem de ser igual à da consulta.
    index('produtos_ean_sem_zeros_idx').on(sql`ltrim(${t.ean}, '0')`),
  ],
);

/**
 * (extra, catálogo do ML por empresa) Onde cada produto é anunciado: uma linha por (empresa, anúncio, variação). O produto
 * continua um por SKU. `variacao_id` vazio = anúncio sem variações. `ausente_desde`: uma leitura completa não viu mais o
 * anúncio (fechado, removido ou trocado); a ligação nunca é apagada.
 */
export const produtoAnuncio = pgTable(
  'produto_anuncio',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    produtoId: uuid('produto_id')
      .notNull()
      .references(() => produtos.id, { onDelete: 'cascade' }),
    empresaId: uuid('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'restrict' }),
    mlItemId: text('ml_item_id').notNull(),
    variacaoId: text('variacao_id').notNull().default(''),
    statusMl: text('status_ml').notNull(),
    lidoEm: timestamp('lido_em', { withTimezone: true }).notNull(),
    ausenteDesde: timestamp('ausente_desde', { withTimezone: true }),
    criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('produto_anuncio_uq').on(t.empresaId, t.mlItemId, t.variacaoId),
    index('produto_anuncio_produto_idx').on(t.produtoId),
    check('produto_anuncio_status_ml', sql`"status_ml" in ('active', 'paused')`),
  ],
);

/**
 * (extra, catálogo do ML) EAN repetido: o SKU que ficou sem EAN porque o GTIN do anúncio já era de outro produto (o primeiro
 * SKU lido fica com ele; E22). Uma linha por (empresa, SKU, SKU dono, EAN): reimportar só renova `visto_em`. Tabela e não jsonb
 * da importação para deduplicar entre importações e entre contas, sem teto na gravação (a tela lê com teto). Sem dado de cliente.
 */
export const eanRepetidoCatalogo = pgTable(
  'ean_repetido_catalogo',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    empresaId: uuid('empresa_id')
      .notNull()
      .references(() => empresas.id, { onDelete: 'restrict' }),
    sku: text('sku').notNull(),
    skuDono: text('sku_dono').notNull(),
    ean: text('ean').notNull(),
    titulo: text('titulo').notNull(),
    tituloDono: text('titulo_dono').notNull(),
    vistoEm: timestamp('visto_em', { withTimezone: true }).notNull(),
    criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('ean_repetido_catalogo_uq').on(t.empresaId, t.sku, t.skuDono, t.ean), index('ean_repetido_catalogo_empresa_idx').on(t.empresaId)],
);
