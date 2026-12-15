import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, jsonb, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import type { ItemVendaML, MensagemCompradorML } from '../../conectores/marketplace/mercadolivre/tipos';
import { SITUACOES_CATALOGO, SITUACOES_CONTA, STATUS_CONTESTACAO } from '../../modules/mercado-livre/dominio';
import type { AfetaReputacao, CondicaoTriagem, RespostaPendente, SituacaoDinheiro } from '../../modules/mercado-livre/dominio';
import { usuarios } from './auth';
import { contasBitbrain } from './contas-bitbrain';
import { canalEnum, devolucoes } from './devolucoes';

export { contasBitbrain };

export const situacaoContaEnum = pgEnum('situacao_conta', SITUACOES_CONTA);
export const situacaoCatalogoEnum = pgEnum('situacao_catalogo_ml', SITUACOES_CATALOGO);
export const statusContestacaoEnum = pgEnum('status_contestacao', STATUS_CONTESTACAO);

/** Spec §5.1 (ContaMarketplace). Os tokens ficam cifrados com AES-256-GCM (CHAVE_CRIPTOGRAFIA, spec §10). */
export const contasMarketplace = pgTable(
  'contas_marketplace',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    canal: canalEnum('canal').notNull(),
    sellerId: text('seller_id').notNull(),
    accessToken: text('access_token').notNull(),
    refreshToken: text('refresh_token').notNull(),
    expiraEm: timestamp('expira_em', { withTimezone: true }).notNull(),
    situacao: situacaoContaEnum('situacao').notNull().default('ATIVA'),
    escopo: text('escopo'),
    /** (extra) Conta do Bitbrain que esta conexão direta ao ML substitui; nula = conta única antiga. */
    conta: text('conta').references(() => contasBitbrain.empresa, { onDelete: 'restrict' }),
    /** Última varredura bem-sucedida: alerta "sincronização parada há mais de 1h" (spec §11). */
    ultimaSincronizacaoEm: timestamp('ultima_sincronizacao_em', { withTimezone: true }),
    conectadaPor: uuid('conectada_por').references(() => usuarios.id, { onDelete: 'set null' }),
    conectadaEm: timestamp('conectada_em', { withTimezone: true }).notNull().defaultNow(),
    atualizadaEm: timestamp('atualizada_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('contas_marketplace_canal_seller_uq').on(t.canal, t.sellerId),
    uniqueIndex('contas_marketplace_conta_uq').on(t.conta).where(sql`"conta" is not null`),
  ],
);

/** Spec §5.1 (ContestacaoCanal): uma por devolução (D8). `evidencias` = ids das fotos (o vídeo não vai ao ML). */
export const contestacoesCanal = pgTable(
  'contestacoes_canal',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    devolucaoId: uuid('devolucao_id')
      .notNull()
      .unique()
      .references(() => devolucoes.id, { onDelete: 'cascade' }),
    motivoCanal: text('motivo_canal').notNull(),
    mensagem: text('mensagem').notNull(),
    evidencias: uuid('evidencias').array().notNull().default(sql`'{}'::uuid[]`),
    prazo: timestamp('prazo', { withTimezone: true }),
    status: statusContestacaoEnum('status').notNull().default('AGUARDANDO_GESTOR'),
    /** Gestor que pediu o envio. AGUARDANDO_GESTOR com revisor = envio pedido, esperando a tarefa. */
    revisadoPor: uuid('revisado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    erro: text('erro'),
    criadaEm: timestamp('criada_em', { withTimezone: true }).notNull().defaultNow(),
    enviadaEm: timestamp('enviada_em', { withTimezone: true }),
    atualizadaEm: timestamp('atualizada_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('contestacoes_canal_status_prazo_idx').on(t.status, t.prazo),
    check('contestacoes_canal_motivo', sql`"motivo_canal" in ('SRF2', 'SRF3', 'SRF4', 'SRF5', 'SRF6')`),
  ],
);

/** Estado da sincronização de cada reclamação do ML (o "mapeamento" da spec §14). `low_cost` fica sem devolução (D10). */
export const reclamacoesMl = pgTable(
  'reclamacoes_ml',
  {
    claimId: text('claim_id').primaryKey(),
    returnId: text('return_id'),
    subtipo: text('subtipo'),
    statusReclamacao: text('status_reclamacao'),
    statusDevolucao: text('status_devolucao'),
    /** `reason_id` da reclamação (ex.: "PDD9949"; melhoria 1). O texto fica em motivos_reclamacao_ml. */
    motivoId: text('motivo_id'),
    devolucaoId: uuid('devolucao_id').references(() => devolucoes.id, { onDelete: 'set null' }),
    atualizadaNoMlEm: timestamp('atualizada_no_ml_em', { withTimezone: true }),
    sincronizadaEm: timestamp('sincronizada_em', { withTimezone: true }).notNull(),
    /** Empresa do Bitbrain (contas_bitbrain.empresa); nula no modo api e nas antigas (§4.3). */
    conta: text('conta'),
    /** Extras (§4.5): nulo = o ML não informou. */
    acaoPendente: text('acao_pendente'),
    urgente: boolean('urgente'),
    afetaReputacao: text('afeta_reputacao').$type<AfetaReputacao>(),
    ehFull: boolean('eh_full'),
    triagemCondicao: text('triagem_condicao').$type<CondicaoTriagem>(),
    triagemEtapa: text('triagem_etapa'),
    dinheiro: text('dinheiro').$type<SituacaoDinheiro>(),
    /** Modo bitbrain (§4.6): 'OK' = falta responder "OK" no ML, à mão. */
    respostaPendente: text('resposta_pendente').$type<RespostaPendente>(),
    /**
     * (extra, 11/12) O que o comprador escreveu nas mensagens da reclamação: só o texto e a data, no máximo 10 de 2000
     * caracteres. Nulo = nunca lidas (ex.: a rota do Bitbrain ainda sem o caminho); uma leitura que falha não apaga as de antes.
     */
    mensagensComprador: jsonb('mensagens_comprador').$type<MensagemCompradorML[]>(),
    /**
     * (extra, 14/12) O pedido do ML da reclamação (`resource_id` quando `resource` = "order"). Liga o item da Retirada do Full
     * (pedido da etiqueta amarela) à reclamação. Nulo = o ML não informou ou a reclamação ainda não foi relida; uma leitura sem
     * o pedido nunca apaga o que já se sabia.
     */
    pedidoId: text('pedido_id'),
    /**
     * (extra, 14/12) Quando a reclamação foi lida por último para saber o pedido (sincronização ou busca das antigas,
     * `ml.pedidos-reclamacoes`). Nulo = ainda não procurado: a busca das antigas ainda vai ler esta reclamação.
     */
    pedidoLidoEm: timestamp('pedido_lido_em', { withTimezone: true }),
    /**
     * (extra, 14/12) Quando as mensagens da reclamação foram lidas por último, já com a mediação do ML (`mensagens_comprador`
     * guarda o comprador e a mediação, com o papel). Nulo = nunca lidas ou lidas no formato antigo (só o comprador): a
     * releitura das reclamações (`ml.pedidos-reclamacoes`) ainda vai ler.
     */
    mensagensLidasEm: timestamp('mensagens_lidas_em', { withTimezone: true }),
    /**
     * (extra, 14/12) O chat do pós-venda do pedido (caminho 16 da rota do Bitbrain): só as mensagens do comprador, no máximo 10
     * de 2000 caracteres. Nulo = nunca lido (ou a rota ainda sem o caminho); uma leitura que falha não apaga o de antes.
     */
    chatPosVenda: jsonb('chat_pos_venda').$type<MensagemCompradorML[]>(),
    chatPosVendaLidoEm: timestamp('chat_pos_venda_lido_em', { withTimezone: true }),
  },
  (t) => [
    index('reclamacoes_ml_pedido_idx').on(t.pedidoId),
    // (extra, 14/12) A busca das antigas: as que ainda não foram lidas, por conta.
    index('reclamacoes_ml_pedido_a_ler_idx').on(t.conta).where(sql`"pedido_lido_em" is null`),
    // (extra, 14/12) A releitura das mensagens: as que ainda não foram lidas com a mediação, por conta.
    index('reclamacoes_ml_mensagens_a_ler_idx').on(t.conta).where(sql`"mensagens_lidas_em" is null`),
    check('reclamacoes_ml_pedido_formato', sql`"pedido_id" is null or "pedido_id" ~ '^[0-9]{1,20}$'`),
    index('reclamacoes_ml_resposta_pendente_idx').on(t.respostaPendente),
    check('reclamacoes_ml_afeta_reputacao', sql`"afeta_reputacao" in ('AFETA', 'NAO_AFETA', 'NAO_SE_APLICA')`),
    check('reclamacoes_ml_triagem_condicao', sql`"triagem_condicao" in ('VENDAVEL', 'NAO_VENDAVEL', 'DESCARTE', 'FALTANDO')`),
    check('reclamacoes_ml_dinheiro', sql`"dinheiro" in ('RETIDO', 'DEVOLVIDO', 'LIBERADO')`),
    check('reclamacoes_ml_resposta_pendente', sql`"resposta_pendente" in ('OK')`),
    index('reclamacoes_ml_devolucao_idx').on(t.devolucaoId),
    index('reclamacoes_ml_return_idx').on(t.returnId),
    index('reclamacoes_ml_subtipo_idx').on(t.subtipo),
  ],
);

/** Cache dos textos dos motivos de reclamação do ML (melhoria 1): um código já consultado não é pedido de novo. */
export const motivosReclamacaoMl = pgTable('motivos_reclamacao_ml', {
  id: text('id').primaryKey(),
  nome: text('nome').notNull(),
  consultadoEm: timestamp('consultado_em', { withTimezone: true }).notNull(),
});

/**
 * Ficha da venda (extra, emenda E27): o básico de cada pedido do ML que está numa devolução, gravado pela sincronização
 * (mesma transação da reclamação). Uma linha por pedido: o mesmo pedido pode estar em mais de uma devolução. Sem dados
 * pessoais: no modo bitbrain a rota já os tira, e no modo api só estes campos são gravados. Regra da D8 no conflito:
 * o que veio vazio não apaga o que já havia (itens só trocam por uma lista com algum item).
 */
export const vendasMl = pgTable('vendas_ml', {
  pedidoId: text('pedido_id').primaryKey(),
  /** Empresa do Bitbrain (contas_bitbrain.empresa); nula no modo api. */
  conta: text('conta'),
  vendidaEm: timestamp('vendida_em', { withTimezone: true }),
  /** Código do ML (ex.: "paid"); o rótulo em pt-BR vem de modules/mercado-livre/venda.ts. */
  situacao: text('situacao'),
  /** Status do envio da venda (ex.: "delivered"). */
  situacaoEnvio: text('situacao_envio'),
  itens: jsonb('itens').$type<ItemVendaML[]>().notNull().default(sql`'[]'::jsonb`),
  atualizadaEm: timestamp('atualizada_em', { withTimezone: true }).notNull(),
});

/** (extra, catálogo do ML) A situação da importação de cada conta: só a última execução, sem histórico. */
export const importacoesCatalogoMl = pgTable('importacoes_catalogo_ml', {
  /** A empresa do Bitbrain (contas_bitbrain.empresa) ou 'api' no modo api. */
  conta: text('conta').primaryKey(),
  situacao: situacaoCatalogoEnum('situacao').notNull(),
  total: integer('total'),
  lidos: integer('lidos').notNull().default(0),
  criados: integer('criados').notNull().default(0),
  completados: integer('completados').notNull().default(0),
  semSku: integer('sem_sku').notNull().default(0),
  erros: integer('erros').notNull().default(0),
  vinculos: integer('vinculos').notNull().default(0),
  ausentes: integer('ausentes').notNull().default(0),
  semEanRepetido: integer('sem_ean_repetido').notNull().default(0),
  mensagem: text('mensagem'),
  pedidaEm: timestamp('pedida_em', { withTimezone: true }).notNull(),
  pedidaPor: uuid('pedida_por').references(() => usuarios.id, { onDelete: 'set null' }),
  iniciadaEm: timestamp('iniciada_em', { withTimezone: true }),
  terminadaEm: timestamp('terminada_em', { withTimezone: true }),
  atualizadaEm: timestamp('atualizada_em', { withTimezone: true }).notNull().defaultNow(),
});
