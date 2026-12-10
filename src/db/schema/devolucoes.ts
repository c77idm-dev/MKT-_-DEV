import { sql } from 'drizzle-orm';
import {
  bigserial,
  boolean,
  check,
  date,
  index,
  integer,
  pgEnum,
  smallint,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { CANAIS, DESTINOS_ITEM, MOTIVOS_ITEM, ORIGENS, STATUS_DEVOLUCAO, STATUS_ITEM, TIPOS_DEVOLUCAO } from '../../modules/devolucoes/dominio';
import { RESULTADOS_FORNECEDOR } from '../../modules/lotes/dominio';
import { usuarios } from './auth';
import { produtos } from './catalogo';
import { empresas } from './empresas';
import { lotes } from './lotes';

export const canalEnum = pgEnum('canal', CANAIS);
export const origemDevolucaoEnum = pgEnum('origem_devolucao', ORIGENS);
export const tipoDevolucaoEnum = pgEnum('tipo_devolucao', TIPOS_DEVOLUCAO);
export const statusDevolucaoEnum = pgEnum('status_devolucao', STATUS_DEVOLUCAO);
export const statusItemEnum = pgEnum('status_item', STATUS_ITEM);
export const destinoItemEnum = pgEnum('destino_item', DESTINOS_ITEM);
export const motivoItemEnum = pgEnum('motivo_item', MOTIVOS_ITEM);
/** Fica aqui (e não em lotes.ts) por causa do ciclo de imports: só referências preguiçosas cruzam o ciclo. */
export const resultadoFornecedorEnum = pgEnum('resultado_fornecedor', RESULTADOS_FORNECEDOR);

/** Spec §5.1 (Devolucao): o pacote. A trava e as datas da conferência entram na Fase 2. */
export const devolucoes = pgTable(
  'devolucoes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    numero: bigserial('numero', { mode: 'number' }).notNull().unique(),
    /** DEV-000123, gerado pelo banco a partir de `numero`. */
    codigo: text('codigo')
      .notNull()
      .unique()
      .generatedAlwaysAs(sql`'DEV-' || case when "numero" < 1000000 then lpad("numero"::text, 6, '0') else "numero"::text end`),
    /** Vazio só no pacote não identificado (regra no banco: devolucoes_canal_obrigatorio). */
    canal: canalEnum('canal'),
    origem: origemDevolucaoEnum('origem').notNull(),
    pedidosExternos: text('pedidos_externos').array().notNull().default(sql`'{}'::text[]`),
    reclamacaoId: text('reclamacao_id'),
    devolucaoExternaId: text('devolucao_externa_id'),
    tipo: tipoDevolucaoEnum('tipo').notNull().default('DEVOLUCAO'),
    rastreio: text('rastreio'),
    transportadora: text('transportadora'),
    status: statusDevolucaoEnum('status').notNull(),
    statusCanal: text('status_canal'),
    entregueSegundoCanalEm: timestamp('entregue_segundo_canal_em', { withTimezone: true }),
    prazoConferenciaCanal: timestamp('prazo_conferencia_canal', { withTimezone: true }),
    naoIdentificada: boolean('nao_identificada').notNull().default(false),
    motivoCliente: text('motivo_cliente'),
    postadaEm: date('postada_em', { mode: 'string' }),
    observacoes: text('observacoes'),
    criadoPor: uuid('criado_por').references(() => usuarios.id, { onDelete: 'set null' }),
    criadaEm: timestamp('criada_em', { withTimezone: true }).notNull().defaultNow(),
    recebidaEm: timestamp('recebida_em', { withTimezone: true }),
    recebidaPor: uuid('recebida_por').references(() => usuarios.id, { onDelete: 'set null' }),
    /** Trava da conferência (spec §5.1, §11). Fica gravado depois de concluir. */
    conferenteId: uuid('conferente_id').references(() => usuarios.id, { onDelete: 'set null' }),
    conferenciaIniciadaEm: timestamp('conferencia_iniciada_em', { withTimezone: true }),
    /** EM_CONFERENCIA → AGUARDANDO_NF. */
    conferidaEm: timestamp('conferida_em', { withTimezone: true }),
    /** → CONCLUIDA. */
    concluidaEm: timestamp('concluida_em', { withTimezone: true }),
    atualizadaEm: timestamp('atualizada_em', { withTimezone: true }).notNull().defaultNow(),
    /**
     * (extra, emenda E29) Apagar esconde, não exclui: com `apagada_em`, a devolução some de tudo (`devolucaoVisivel`) e fica
     * na lista Apagadas, de onde o Gestor restaura. A sincronização do ML continua achando a linha e não cria outra.
     */
    apagadaEm: timestamp('apagada_em', { withTimezone: true }),
    apagadaPor: uuid('apagada_por').references(() => usuarios.id, { onDelete: 'set null' }),
    /** (extra, E29) A tarefa dos 90 dias já apagou de vez o conteúdo; na do ML fica só a linha mínima, escondida. */
    expurgadaEm: timestamp('expurgada_em', { withTimezone: true }),
    /**
     * (extra, E34) A empresa dona do pacote. Nula só até a migração 0028 (empresa obrigatória, E34.1): as 0022 a 0027 são
     * aditivas para a imagem anterior continuar funcionando. Sem `.notNull()` de propósito.
     */
    empresaId: uuid('empresa_id').references(() => empresas.id, { onDelete: 'restrict' }),
    /** (extra, E34) 1 = fluxo antigo (Operador decide); 2 = E34. As existentes ficam 1 (a 0025 cria com default 1 e troca para 2). */
    fluxoVersao: smallint('fluxo_versao').notNull().default(2),
    enviadaAnaliseEm: timestamp('enviada_analise_em', { withTimezone: true }),
    enviadaAnalisePor: uuid('enviada_analise_por').references(() => usuarios.id, { onDelete: 'set null' }),
    /** Sobe a cada envio e a cada edição do Operador: o Gestor decide sobre a versão que viu. */
    dadosVersao: integer('dados_versao').notNull().default(0),
    /** Sobe a cada decisão do Gestor: o "Guardei" leva a versão que o Operador viu. */
    decisaoVersao: integer('decisao_versao').notNull().default(0),
    analisadaEm: timestamp('analisada_em', { withTimezone: true }),
    analisadaPor: uuid('analisada_por').references(() => usuarios.id, { onDelete: 'set null' }),
    analiseObservacao: text('analise_observacao'),
    editadaAposDecisaoEm: timestamp('editada_apos_decisao_em', { withTimezone: true }),
    guardadaEm: timestamp('guardada_em', { withTimezone: true }),
    guardadaPor: uuid('guardada_por').references(() => usuarios.id, { onDelete: 'set null' }),
    /** `pedirCorrecao` (Gestor): o motivo mostrado ao Operador; zerado ao reenviar. */
    correcaoPedidaMotivo: text('correcao_pedida_motivo'),
    correcaoPedidaEm: timestamp('correcao_pedida_em', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('devolucoes_canal_externa_uq').on(t.canal, t.devolucaoExternaId),
    index('devolucoes_status_idx').on(t.status),
    index('devolucoes_rastreio_idx').on(t.rastreio),
    /** A sobreposição (&&) de codigosAtivosPorPedido roda a cada devolução criada ou linha importada. */
    index('devolucoes_pedidos_externos_gin').using('gin', t.pedidosExternos),
    check('devolucoes_canal_obrigatorio', sql`"canal" is not null or "nao_identificada"`),
    // (extra, E34) Chave composta, alvo das FKs de conversas e mensagens (a empresa nunca diverge da devolução).
    unique('devolucoes_id_empresa_uq').on(t.id, t.empresaId),
    index('devolucoes_empresa_status_idx').on(t.empresaId, t.status),
    index('devolucoes_empresa_criada_idx').on(t.empresaId, t.criadaEm.desc()),
    index('devolucoes_enviada_analise_por_idx').on(t.enviadaAnalisePor),
    index('devolucoes_analisada_por_idx').on(t.analisadaPor),
    index('devolucoes_guardada_por_idx').on(t.guardadaPor),
    // Status novos comparados como texto: o enum novo só vale depois do commit da migração (contrato §0 item 6).
    check('devolucoes_fluxo_versao', sql`"fluxo_versao" in (1, 2)`),
    check('devolucoes_versoes', sql`"dados_versao" >= 0 and "decisao_versao" >= 0`),
    check('devolucoes_analise_observacao', sql`"analise_observacao" is null or char_length("analise_observacao") <= 500`),
    check('devolucoes_correcao_motivo', sql`"correcao_pedida_motivo" is null or char_length("correcao_pedida_motivo") <= 500`),
    check('devolucoes_fluxo_estados_v2', sql`"status"::text not in ('AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR') or "fluxo_versao" = 2`),
    check('devolucoes_guardar_decidida', sql`"status"::text <> 'AGUARDANDO_GUARDAR' or "analisada_em" is not null`),
    check('devolucoes_analise_enviada', sql`"status"::text not in ('AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR') or "enviada_analise_em" is not null`),
  ],
);

/** Spec §5.1 (ItemDevolucao): uma linha por unidade física. O resto dos campos da conferência entra na Fase 2. */
export const itensDevolucao = pgTable(
  'itens_devolucao',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    devolucaoId: uuid('devolucao_id')
      .notNull()
      .references(() => devolucoes.id, { onDelete: 'cascade' }),
    /** 1, 2, 3... dentro da devolução. */
    unidade: integer('unidade').notNull(),
    sku: text('sku').notNull(),
    produtoEsperadoId: uuid('produto_esperado_id').references(() => produtos.id, { onDelete: 'set null' }),
    /** Preenchido na conferência (Fase 2); já existe para o filtro "Serial Number" da Busca Avançada. */
    serial: text('serial'),
    produtoRecebidoId: uuid('produto_recebido_id').references(() => produtos.id, { onDelete: 'set null' }),
    eanLido: text('ean_lido'),
    /**
     * (extra) Bipar pelo EAN ou pelo SKU: o que a última leitura foi ('EAN', 'SKU' ou 'DESCONHECIDO'). Vazio sem leitura; as
     * linhas antigas ficam vazias e valem EAN. Com 'SKU' ou 'DESCONHECIDO', `ean_lido` guarda o texto lido e NÃO é um EAN:
     * quem lê `ean_lido` para algo que supõe EAN usa os auxiliares de `modules/catalogo/leitura-codigo.ts` (`eanLidoDeVerdade`,
     * `skuLido`) ou, em SQL, `eanLidoDeVerdadeSql` (`modules/catalogo/codigo-lido.ts`).
     */
    codigoLidoTipo: text('codigo_lido_tipo'),
    /** O "Lote" da Foto 4 (não confundir com o lote de remessa da Fase 5). */
    loteFabricacao: text('lote_fabricacao'),
    /** Como está impresso (ex.: 12/2027). */
    validade: text('validade'),
    /** Vazio até a decisão; vazio também quando a unidade é AUSENTE. */
    destino: destinoItemEnum('destino'),
    motivo: motivoItemEnum('motivo'),
    observacao: text('observacao'),
    status: statusItemEnum('status').notNull().default('PENDENTE'),
    /** Fase 5: o lote de remessa em que a unidade está (CHECK itens_lote_status). */
    loteId: uuid('lote_id').references((): AnyPgColumn => lotes.id, { onDelete: 'set null' }),
    resultadoFornecedor: resultadoFornecedorEnum('resultado_fornecedor'),
    /**
     * (extra, E29, revisão) A data em que a unidade entrou na planilha Volta ao armazém, a da primeira conclusão em que
     * ela foi para o Estoque Bom. Reabrir a conferência e concluir de novo a mantém (o estoque não é lançado duas vezes);
     * a unidade nova (ou que só virou Bom depois) ganha a data da conclusão em que virou. Vazia: vale a conclusão da
     * devolução (`conferida_em`), como antes.
     */
    entrouNaPlanilhaEm: timestamp('entrou_na_planilha_em', { withTimezone: true }),
    criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('itens_devolucao_devolucao_idx').on(t.devolucaoId),
    index('itens_devolucao_produto_esperado_idx').on(t.produtoEsperadoId),
    uniqueIndex('itens_devolucao_unidade_uq').on(t.devolucaoId, t.unidade),
    index('itens_devolucao_produto_recebido_idx').on(t.produtoRecebidoId),
    index('itens_devolucao_lote_idx').on(t.loteId),
    check('itens_lote_status', sql`("lote_id" is not null) = ("status" in ('EM_LOTE', 'ENVIADO', 'RESOLVIDO'))`),
    check('itens_resultado_resolvido', sql`("resultado_fornecedor" is not null) = ("status" = 'RESOLVIDO')`),
    check(
      'itens_destino_motivo',
      sql`("destino" is not null and "destino" = 'BOM' and "motivo" is null)
        or ("destino" is not null and "destino" = 'PROBLEMA' and "motivo" is not null and "motivo" <> 'AUSENTE')
        or ("destino" is null and ("motivo" is null or "motivo" = 'AUSENTE'))`,
    ),
  ],
);
