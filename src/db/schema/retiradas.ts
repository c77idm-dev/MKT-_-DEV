import { sql } from 'drizzle-orm';
import { bigserial, boolean, check, index, integer, pgEnum, pgTable, smallint, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { SITUACOES_RETIRADA } from '../../modules/retiradas/dominio';
import { usuarios } from './auth';
import { produtos } from './catalogo';
import { destinoItemEnum, motivoItemEnum } from './devolucoes';
import { empresas } from './empresas';

export const situacaoRetiradaEnum = pgEnum('situacao_retirada_full', SITUACOES_RETIRADA);

/**
 * Melhoria 3: retirada do Full (mercadoria da empresa voltando do armazém do ML). Registro próprio, fora das devoluções:
 * não entra nas etapas, na Busca Avançada, na NF, no ML, nos lotes nem nos alertas.
 */
export const retiradasFull = pgTable(
  'retiradas_full',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    numero: bigserial('numero', { mode: 'number' }).notNull().unique(),
    /** RF-000001, gerado pelo banco a partir de `numero` (como o DEV e o LOT). */
    codigo: text('codigo')
      .notNull()
      .unique()
      .generatedAlwaysAs(sql`'RF-' || case when "numero" < 1000000 then lpad("numero"::text, 6, '0') else "numero"::text end`),
    codigoEtiqueta: text('codigo_etiqueta').notNull(),
    situacao: situacaoRetiradaEnum('situacao').notNull().default('ABERTA'),
    recebidaPor: uuid('recebida_por').references(() => usuarios.id, { onDelete: 'set null' }),
    recebidaEm: timestamp('recebida_em', { withTimezone: true }).notNull(),
    /** Entrada de estoque (ponte com a melhoria 4): a data em que a retirada ficou Conferida. */
    concluidaEm: timestamp('concluida_em', { withTimezone: true }),
    criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
    /** (extra, emenda E29) Apagar esconde, não exclui (`retiradaVisivel`); o Gestor restaura pela lista Apagadas. */
    apagadaEm: timestamp('apagada_em', { withTimezone: true }),
    apagadaPor: uuid('apagada_por').references(() => usuarios.id, { onDelete: 'set null' }),
    /** (extra, E34) A empresa dona da retirada; nula só até a migração do E34.1 (`scripts/e34/empresa_obrigatoria.sql`). */
    empresaId: uuid('empresa_id').references(() => empresas.id, { onDelete: 'restrict' }),
    /**
     * (extra, E35) Versão do processo: 1 = antigo (o Operador decide e conclui), 2 = o mesmo processo da devolução (12 fotos
     * por item, o Gestor decide, "Guardei" com foto). As que já existiam ficaram 1 (ADD COLUMN com default 1). O código
     * sempre grava o valor da chave `FLUXO_DAS_RETIRADAS` (`criarRetirada`). A 0027 tinha posto o default em 2; a 0028 o
     * volta a 1 (M1 da revisão da E35): uma imagem antiga, que não grava a coluna, não cria retirada v2 por engano.
     */
    fluxoVersao: smallint('fluxo_versao').notNull().default(1),
    /** (extra, E35) O último envio para o Gestor analisar. */
    enviadaAnaliseEm: timestamp('enviada_analise_em', { withTimezone: true }),
    enviadaAnalisePor: uuid('enviada_analise_por').references(() => usuarios.id, { onDelete: 'set null' }),
    /** (extra, E35) Sobe a cada envio e a cada foto refeita depois do envio (R4). */
    dadosVersao: integer('dados_versao').notNull().default(0),
    /** (extra, E35) Sobe a cada decisão do Gestor. */
    decisaoVersao: integer('decisao_versao').notNull().default(0),
    /** (extra, E35) A última decisão do Gestor (o "mesmo dia" do "Guardei" conta daqui). */
    analisadaEm: timestamp('analisada_em', { withTimezone: true }),
    analisadaPor: uuid('analisada_por').references(() => usuarios.id, { onDelete: 'set null' }),
    analiseObservacao: text('analise_observacao'),
    /** (extra, E35) Foto refeita depois da decisão: o Gestor revisa ("Revisar") e o "Guardei" espera. */
    editadaAposDecisaoEm: timestamp('editada_apos_decisao_em', { withTimezone: true }),
    /** (extra, E35) O "Guardei" (com a foto GUARDADO). */
    guardadaEm: timestamp('guardada_em', { withTimezone: true }),
    guardadaPor: uuid('guardada_por').references(() => usuarios.id, { onDelete: 'set null' }),
    /** (extra, E35) "Pedir correção" (Gestor): o motivo mostrado ao Operador; zerado ao reenviar. */
    correcaoPedidaMotivo: text('correcao_pedida_motivo'),
    correcaoPedidaEm: timestamp('correcao_pedida_em', { withTimezone: true }),
  },
  (t) => [
    index('retiradas_full_empresa_situacao_idx').on(t.empresaId, t.situacao),
    index('retiradas_full_etiqueta_idx').on(t.codigoEtiqueta),
    check('retiradas_full_concluida', sql`("situacao" = 'CONFERIDA') = ("concluida_em" is not null)`),
    // (extra, E35) Chave composta, alvo das FKs do chat da retirada (a empresa nunca diverge da retirada).
    unique('retiradas_full_id_empresa_uq').on(t.id, t.empresaId),
    index('retiradas_full_enviada_analise_por_idx').on(t.enviadaAnalisePor),
    index('retiradas_full_analisada_por_idx').on(t.analisadaPor),
    index('retiradas_full_guardada_por_idx').on(t.guardadaPor),
    // (extra, E35) CHECKs comparam a situação como texto (R1): os valores novos do enum não aparecem na própria migração.
    check('retiradas_full_fluxo_versao', sql`"fluxo_versao" in (1, 2)`),
    check('retiradas_full_versoes', sql`"dados_versao" >= 0 and "decisao_versao" >= 0`),
    check('retiradas_full_analise_observacao', sql`"analise_observacao" is null or char_length("analise_observacao") <= 500`),
    check('retiradas_full_correcao_motivo', sql`"correcao_pedida_motivo" is null or char_length("correcao_pedida_motivo") <= 500`),
    check('retiradas_full_fluxo_estados_v2', sql`"situacao"::text not in ('AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR') or "fluxo_versao" = 2`),
    check('retiradas_full_guardar_decidida', sql`"situacao"::text <> 'AGUARDANDO_GUARDAR' or "analisada_em" is not null`),
    check('retiradas_full_analise_enviada', sql`"situacao"::text not in ('AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR') or "enviada_analise_em" is not null`),
  ],
);

/** Um produto (ou um EAN fora do cadastro) e a quantidade que chegou. */
export const itensRetiradaFull = pgTable(
  'itens_retirada_full',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    retiradaId: uuid('retirada_id')
      .notNull()
      .references(() => retiradasFull.id, { onDelete: 'cascade' }),
    /** Vazio no item "sem cadastro" (então a descrição é obrigatória). */
    produtoId: uuid('produto_id').references(() => produtos.id, { onDelete: 'restrict' }),
    eanLido: text('ean_lido'),
    descricao: text('descricao'),
    quantidade: integer('quantidade').notNull(),
    /**
     * (extra, E29, revisão) A data em que o item entrou na planilha Volta ao armazém, a da primeira conclusão da retirada
     * com ele. Reabrir e concluir de novo a mantém; o item novo ganha a da nova conclusão. Vazia: vale `concluida_em`.
     */
    entrouNaPlanilhaEm: timestamp('entrou_na_planilha_em', { withTimezone: true }),
    /**
     * (extra, E30) Para onde o Operador mandou o item: BOM ou PROBLEMA. Vazio = "ainda não decidido" (item novo, ou de
     * retirada Aberta anterior à E30); a retirada só conclui com todos decididos. As já Conferidas foram marcadas BOM (0020).
     */
    destino: destinoItemEnum('destino'),
    /** (extra, E30) Só no PROBLEMA, o mesmo conjunto de motivos da devolução (sem AUSENTE). */
    motivo: motivoItemEnum('motivo'),
    /** (extra, E30) Observação livre do Operador (até 500). */
    observacao: text('observacao'),
    /** (extra, E35) "Sem defeito" do item no fluxo 2: dispensa a foto do Defeito daquele item (sobrevive a recarregar). */
    semDefeito: boolean('sem_defeito').notNull().default(false),
    /**
     * (extra, 14/12) "Pedido da etiqueta amarela" do item (fluxo 2): o ID do pedido do ML (2000 + 12 dígitos) impresso na
     * etiqueta amarela do produto que voltou do Full. Opcional; liga o item à reclamação do cliente (o motivo e o que ele disse).
     */
    pedidoMl: text('pedido_ml'),
    criadoEm: timestamp('criado_em', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('itens_retirada_full_retirada_idx').on(t.retiradaId),
    check('itens_retirada_full_pedido_ml', sql`"pedido_ml" is null or "pedido_ml" ~ '^2000[0-9]{12}$'`),
    // (extra, E30) Sem UNIQUE por produto/EAN: o item dividido tem duas linhas do mesmo produto (uma por destino).
    // A inclusão por EAN soma na linha existente sob a trava da retirada (FOR UPDATE).
    check(
      'itens_retirada_full_destino_motivo',
      sql`("destino" is null and "motivo" is null) or ("destino" = 'BOM' and "motivo" is null) or ("destino" = 'PROBLEMA' and "motivo" is not null and "motivo" <> 'AUSENTE')`,
    ),
    check('itens_retirada_full_observacao', sql`"observacao" is null or length("observacao") <= 500`),
    check('itens_retirada_full_quantidade', sql`"quantidade" > 0`),
    check('itens_retirada_full_descricao', sql`"produto_id" is not null or ("descricao" is not null and length(trim("descricao")) > 0)`),
  ],
);
