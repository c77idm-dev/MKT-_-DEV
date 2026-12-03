DROP INDEX "evidencias_pacote_tipo_uq";
--> statement-breakpoint
-- (E34) As devolucoes que ja existem ficam no fluxo 1 (antigo); as novas nascem no fluxo 2. Sem backfill por criterio fragil.
ALTER TABLE "devolucoes" ADD COLUMN "fluxo_versao" smallint DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE "devolucoes" ALTER COLUMN "fluxo_versao" SET DEFAULT 2;
--> statement-breakpoint
ALTER TABLE "devolucoes" ADD COLUMN "enviada_analise_em" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "devolucoes" ADD COLUMN "enviada_analise_por" uuid;
--> statement-breakpoint
ALTER TABLE "devolucoes" ADD COLUMN "dados_versao" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "devolucoes" ADD COLUMN "decisao_versao" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "devolucoes" ADD COLUMN "analisada_em" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "devolucoes" ADD COLUMN "analisada_por" uuid;
--> statement-breakpoint
ALTER TABLE "devolucoes" ADD COLUMN "analise_observacao" text;
--> statement-breakpoint
ALTER TABLE "devolucoes" ADD COLUMN "editada_apos_decisao_em" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "devolucoes" ADD COLUMN "guardada_em" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "devolucoes" ADD COLUMN "guardada_por" uuid;
--> statement-breakpoint
ALTER TABLE "devolucoes" ADD COLUMN "correcao_pedida_motivo" text;
--> statement-breakpoint
ALTER TABLE "devolucoes" ADD COLUMN "correcao_pedida_em" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "evidencias" ADD COLUMN "origem_chat" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "devolucoes" ADD CONSTRAINT "devolucoes_enviada_analise_por_usuarios_id_fk" FOREIGN KEY ("enviada_analise_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "devolucoes" ADD CONSTRAINT "devolucoes_analisada_por_usuarios_id_fk" FOREIGN KEY ("analisada_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "devolucoes" ADD CONSTRAINT "devolucoes_guardada_por_usuarios_id_fk" FOREIGN KEY ("guardada_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "devolucoes_enviada_analise_por_idx" ON "devolucoes" USING btree ("enviada_analise_por");
--> statement-breakpoint
CREATE INDEX "devolucoes_analisada_por_idx" ON "devolucoes" USING btree ("analisada_por");
--> statement-breakpoint
CREATE INDEX "devolucoes_guardada_por_idx" ON "devolucoes" USING btree ("guardada_por");
--> statement-breakpoint
CREATE UNIQUE INDEX "evidencias_pacote_tipo_uq" ON "evidencias" USING btree ("devolucao_id","tipo") WHERE "item_id" is null and "tipo" <> 'EXTRA' and not "origem_chat";
--> statement-breakpoint
ALTER TABLE "devolucoes" ADD CONSTRAINT "devolucoes_fluxo_versao" CHECK ("fluxo_versao" in (1, 2));
--> statement-breakpoint
ALTER TABLE "devolucoes" ADD CONSTRAINT "devolucoes_versoes" CHECK ("dados_versao" >= 0 and "decisao_versao" >= 0);
--> statement-breakpoint
ALTER TABLE "devolucoes" ADD CONSTRAINT "devolucoes_analise_observacao" CHECK ("analise_observacao" is null or char_length("analise_observacao") <= 500);
--> statement-breakpoint
ALTER TABLE "devolucoes" ADD CONSTRAINT "devolucoes_correcao_motivo" CHECK ("correcao_pedida_motivo" is null or char_length("correcao_pedida_motivo") <= 500);
--> statement-breakpoint
ALTER TABLE "devolucoes" ADD CONSTRAINT "devolucoes_fluxo_estados_v2" CHECK ("status"::text not in ('AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR') or "fluxo_versao" = 2);
--> statement-breakpoint
ALTER TABLE "devolucoes" ADD CONSTRAINT "devolucoes_guardar_decidida" CHECK ("status"::text <> 'AGUARDANDO_GUARDAR' or "analisada_em" is not null);
--> statement-breakpoint
ALTER TABLE "devolucoes" ADD CONSTRAINT "devolucoes_analise_enviada" CHECK ("status"::text not in ('AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR') or "enviada_analise_em" is not null);
--> statement-breakpoint
ALTER TABLE "evidencias" ADD CONSTRAINT "evidencias_origem_chat" CHECK (not "origem_chat" or "tipo"::text = 'CHAT');
--> statement-breakpoint
-- (E34, revisao de seguranca) O historico nao se altera: UPDATE sempre recusado; DELETE so pelo expurgo da E29, que liga
-- app.expurgo na propria transacao (set_config local). TRUNCATE (testes) nao dispara gatilho de linha.
CREATE OR REPLACE FUNCTION "eventos_historico_imutavel"() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF TG_OP = 'DELETE' AND coalesce(current_setting('app.expurgo', true), '') = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'eventos_historico nao pode ser alterado nem apagado (%)', TG_OP;
END
$fn$;
--> statement-breakpoint
CREATE TRIGGER "eventos_historico_imutavel" BEFORE UPDATE OR DELETE ON "eventos_historico" FOR EACH ROW EXECUTE FUNCTION "eventos_historico_imutavel"();
