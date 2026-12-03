import { boolean, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { usuarios } from './auth';

/** Fica em arquivo próprio para a tabela empresas (E34) referenciá-la sem o ciclo de imports com devolucoes.ts. */
/** Contas do ML que o Bitbrain tem (integração de 18/11, §4.3). O Gestor marca as que mandam devoluções para a bancada. */
export const contasBitbrain = pgTable('contas_bitbrain', {
  /** O account_key do Bitbrain (ex.: "megadino"). */
  empresa: text('empresa').primaryKey(),
  nome: text('nome').notNull(),
  sellerId: text('seller_id').notNull(),
  /** Nenhuma vem marcada (B3). */
  recebeDevolucoes: boolean('recebe_devolucoes').notNull().default(false),
  /** D2: false = sumiu da lista do Bitbrain (ou ele disse "empresa sem conta do ML"). Nunca é apagada. */
  disponivel: boolean('disponivel').notNull().default(true),
  /** Última varredura bem-sucedida desta conta: alerta "sincronização parada" por conta (spec §11). */
  ultimaSincronizacaoEm: timestamp('ultima_sincronizacao_em', { withTimezone: true }),
  /** Quando e por quem a marcação mudou. */
  atualizadaEm: timestamp('atualizada_em', { withTimezone: true }).notNull().defaultNow(),
  atualizadaPor: uuid('atualizada_por').references(() => usuarios.id, { onDelete: 'set null' }),
});
