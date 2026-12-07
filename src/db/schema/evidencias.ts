import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { SITUACOES_PROCESSAMENTO, TIPOS_EVIDENCIA } from '../../modules/midia/dominio';
import { usuarios } from './auth';
import { devolucoes, itensDevolucao } from './devolucoes';
import { itensRetiradaFull, retiradasFull } from './retiradas';

export const tipoEvidenciaEnum = pgEnum('tipo_evidencia', TIPOS_EVIDENCIA);
export const situacaoProcessamentoEnum = pgEnum('situacao_processamento', SITUACOES_PROCESSAMENTO);

/** Spec §5.1 (Evidencia) e §9. Uma linha por foto ou vídeo; o arquivo final fica no armazenamento (contrato §5.2). */
export const evidencias = pgTable(
  'evidencias',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    /** O dono é a devolução ou a retirada do Full (melhoria 3): exatamente um dos dois (check evidencias_dono). */
    devolucaoId: uuid('devolucao_id').references(() => devolucoes.id, { onDelete: 'cascade' }),
    retiradaId: uuid('retirada_id').references(() => retiradasFull.id, { onDelete: 'cascade' }),
    /** Foto opcional de um item da retirada (tipo FOTO_3_PRODUTO). */
    itemRetiradaId: uuid('item_retirada_id').references(() => itensRetiradaFull.id, { onDelete: 'cascade' }),
    /** Obrigatório só nas Fotos 3 e 4 (check). */
    itemId: uuid('item_id').references(() => itensDevolucao.id, { onDelete: 'cascade' }),
    tipo: tipoEvidenciaEnum('tipo').notNull(),
    /** image/jpeg, video/mp4, video/quicktime... */
    tipoConteudo: text('tipo_conteudo').notNull(),
    /** Chave no armazenamento final (vazia até PRONTA). */
    caminho: text('caminho'),
    /** Arquivo do upload em MIDIA_TMP_DIR, até o processamento. */
    caminhoTemporario: text('caminho_temporario'),
    /** 'disco' ou 's3': onde está o `caminho` (a troca de provedor não quebra os links antigos). */
    provedor: text('provedor'),
    tamanhoOriginal: bigint('tamanho_original', { mode: 'number' }).notNull(),
    tamanho: bigint('tamanho', { mode: 'number' }),
    /** Calculado ao terminar o upload (spec §9). */
    sha256Original: text('sha256_original').notNull(),
    sha256Final: text('sha256_final'),
    situacaoProcessamento: situacaoProcessamentoEnum('situacao_processamento').notNull().default('RECEBIDA'),
    erroProcessamento: text('erro_processamento'),
    /** Idempotência do envio pelo celular. */
    idCliente: uuid('id_cliente').notNull().unique(),
    enviadoPor: uuid('enviado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    enviadoEm: timestamp('enviado_em', { withTimezone: true }).notNull().defaultNow(),
    processadoEm: timestamp('processado_em', { withTimezone: true }),
    /**
     * (extra, E34) Foto da conversa (tipo CHAT). Coluna não-enum de propósito: o predicado do índice parcial abaixo tem que ser
     * IMMUTABLE e o cast enum para text é STABLE.
     */
    origemChat: boolean('origem_chat').notNull().default(false),
  },
  (t) => [
    index('evidencias_devolucao_idx').on(t.devolucaoId),
    index('evidencias_retirada_idx').on(t.retiradaId),
    uniqueIndex('evidencias_pacote_tipo_uq').on(t.devolucaoId, t.tipo).where(sql`"item_id" is null and "tipo" <> 'EXTRA' and not "origem_chat"`),
    // Melhoria 2: várias fotos da avaria (EXTRA) por unidade.
    uniqueIndex('evidencias_item_tipo_uq').on(t.itemId, t.tipo).where(sql`"item_id" is not null and "tipo" <> 'EXTRA'`),
    // Melhoria 3: fotos da retirada do Full (etiqueta e uma por item).
    // (extra, E35) Sem as fotos do chat: várias fotos de conversa por retirada; uma etiqueta e um GUARDADO por retirada.
    uniqueIndex('evidencias_retirada_tipo_uq').on(t.retiradaId, t.tipo).where(sql`"retirada_id" is not null and "item_retirada_id" is null and not "origem_chat"`),
    uniqueIndex('evidencias_item_retirada_tipo_uq').on(t.itemRetiradaId, t.tipo).where(sql`"item_retirada_id" is not null`),
    check('evidencias_origem_chat', sql`not "origem_chat" or "tipo"::text = 'CHAT'`),
    check('evidencias_dono', sql`num_nonnulls("devolucao_id", "retirada_id") = 1`),
    check('evidencias_item_retirada', sql`"item_retirada_id" is null or ("retirada_id" is not null and "item_id" is null)`),
    check(
      'evidencias_item_obrigatorio',
      sql`"tipo" not in ('FOTO_3_PRODUTO', 'FOTO_4_CODIGO_SERIAL') or "item_id" is not null or "item_retirada_id" is not null`,
    ),
  ],
);
