-- (extra, E35) Retirada do Full no mesmo processo da devolucao. Migracao unica e aditiva (plano R1 e §4).
-- Os valores novos do enum NAO sao usados nesta migracao (o drizzle migra numa transacao): os CHECKs comparam
-- "situacao"::text e nenhum predicado de indice usa cast de enum.
ALTER TYPE "public"."situacao_retirada_full" ADD VALUE IF NOT EXISTS 'AGUARDANDO_ANALISE';--> statement-breakpoint
ALTER TYPE "public"."situacao_retirada_full" ADD VALUE IF NOT EXISTS 'AGUARDANDO_GUARDAR';--> statement-breakpoint
CREATE TABLE "conversas_retirada" (
	"retirada_id" uuid PRIMARY KEY NOT NULL,
	"empresa_id" uuid NOT NULL,
	"situacao" text NOT NULL,
	"ultima_mensagem_em" timestamp with time zone NOT NULL,
	"ultima_do_perfil" text NOT NULL,
	"operador_visto_ate" timestamp with time zone,
	"gestor_visto_ate" timestamp with time zone,
	"gestor_visto_por" uuid,
	"resolvida_em" timestamp with time zone,
	"resolvida_por" uuid,
	CONSTRAINT "conversas_retirada_situacao" CHECK ("situacao" in ('AGUARDANDO_GESTOR', 'RESPONDIDA', 'RESOLVIDA')),
	CONSTRAINT "conversas_retirada_ultima_do_perfil" CHECK ("ultima_do_perfil" in ('OPERADOR', 'GESTOR')),
	CONSTRAINT "conversas_retirada_resolvida" CHECK (("situacao" = 'RESOLVIDA') = ("resolvida_em" is not null))
);
--> statement-breakpoint
CREATE TABLE "mensagens_retirada" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"retirada_id" uuid NOT NULL,
	"empresa_id" uuid NOT NULL,
	"autor_id" uuid,
	"autor_perfil" text NOT NULL,
	"texto" text,
	"evidencia_id" uuid,
	"tinha_foto" boolean DEFAULT false NOT NULL,
	"criada_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mensagens_retirada_evidencia_id_unique" UNIQUE("evidencia_id"),
	CONSTRAINT "mensagens_retirada_autor_perfil" CHECK ("autor_perfil" in ('OPERADOR', 'GESTOR')),
	CONSTRAINT "mensagens_retirada_texto_tamanho" CHECK ("texto" is null or char_length(btrim("texto")) between 1 and 2000),
	CONSTRAINT "mensagens_retirada_texto_ou_foto" CHECK ("texto" is not null or "evidencia_id" is not null or "tinha_foto")
);
--> statement-breakpoint
DROP INDEX "evidencias_retirada_tipo_uq";--> statement-breakpoint
ALTER TABLE "itens_retirada_full" ADD COLUMN "sem_defeito" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- (E35, R2) As retiradas que ja existem ficam no fluxo 1 (antigo); as novas nascem 2 pelo banco. Sem backfill.
ALTER TABLE "retiradas_full" ADD COLUMN "fluxo_versao" smallint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "retiradas_full" ALTER COLUMN "fluxo_versao" SET DEFAULT 2;--> statement-breakpoint
ALTER TABLE "retiradas_full" ADD COLUMN "enviada_analise_em" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "retiradas_full" ADD COLUMN "enviada_analise_por" uuid;--> statement-breakpoint
ALTER TABLE "retiradas_full" ADD COLUMN "dados_versao" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "retiradas_full" ADD COLUMN "decisao_versao" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "retiradas_full" ADD COLUMN "analisada_em" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "retiradas_full" ADD COLUMN "analisada_por" uuid;--> statement-breakpoint
ALTER TABLE "retiradas_full" ADD COLUMN "analise_observacao" text;--> statement-breakpoint
ALTER TABLE "retiradas_full" ADD COLUMN "editada_apos_decisao_em" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "retiradas_full" ADD COLUMN "guardada_em" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "retiradas_full" ADD COLUMN "guardada_por" uuid;--> statement-breakpoint
ALTER TABLE "retiradas_full" ADD COLUMN "correcao_pedida_motivo" text;--> statement-breakpoint
ALTER TABLE "retiradas_full" ADD COLUMN "correcao_pedida_em" timestamp with time zone;--> statement-breakpoint
-- (E35) Alvo das FKs compostas do chat da retirada: precisa vir antes delas.
ALTER TABLE "retiradas_full" ADD CONSTRAINT "retiradas_full_id_empresa_uq" UNIQUE("id","empresa_id");--> statement-breakpoint
ALTER TABLE "conversas_retirada" ADD CONSTRAINT "conversas_retirada_retirada_id_retiradas_full_id_fk" FOREIGN KEY ("retirada_id") REFERENCES "public"."retiradas_full"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversas_retirada" ADD CONSTRAINT "conversas_retirada_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversas_retirada" ADD CONSTRAINT "conversas_retirada_gestor_visto_por_usuarios_id_fk" FOREIGN KEY ("gestor_visto_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversas_retirada" ADD CONSTRAINT "conversas_retirada_resolvida_por_usuarios_id_fk" FOREIGN KEY ("resolvida_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversas_retirada" ADD CONSTRAINT "conversas_retirada_retirada_empresa_fk" FOREIGN KEY ("retirada_id","empresa_id") REFERENCES "public"."retiradas_full"("id","empresa_id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "mensagens_retirada" ADD CONSTRAINT "mensagens_retirada_retirada_id_retiradas_full_id_fk" FOREIGN KEY ("retirada_id") REFERENCES "public"."retiradas_full"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mensagens_retirada" ADD CONSTRAINT "mensagens_retirada_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mensagens_retirada" ADD CONSTRAINT "mensagens_retirada_autor_id_usuarios_id_fk" FOREIGN KEY ("autor_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mensagens_retirada" ADD CONSTRAINT "mensagens_retirada_evidencia_id_evidencias_id_fk" FOREIGN KEY ("evidencia_id") REFERENCES "public"."evidencias"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mensagens_retirada" ADD CONSTRAINT "mensagens_retirada_empresa_fk" FOREIGN KEY ("retirada_id","empresa_id") REFERENCES "public"."retiradas_full"("id","empresa_id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
CREATE INDEX "conversas_retirada_empresa_situacao_idx" ON "conversas_retirada" USING btree ("empresa_id","situacao","ultima_mensagem_em" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "conversas_retirada_gestor_visto_por_idx" ON "conversas_retirada" USING btree ("gestor_visto_por");--> statement-breakpoint
CREATE INDEX "conversas_retirada_resolvida_por_idx" ON "conversas_retirada" USING btree ("resolvida_por");--> statement-breakpoint
CREATE INDEX "mensagens_retirada_retirada_idx" ON "mensagens_retirada" USING btree ("retirada_id","criada_em");--> statement-breakpoint
CREATE INDEX "mensagens_retirada_empresa_idx" ON "mensagens_retirada" USING btree ("empresa_id");--> statement-breakpoint
CREATE INDEX "mensagens_retirada_autor_idx" ON "mensagens_retirada" USING btree ("autor_id");--> statement-breakpoint
ALTER TABLE "retiradas_full" ADD CONSTRAINT "retiradas_full_enviada_analise_por_usuarios_id_fk" FOREIGN KEY ("enviada_analise_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retiradas_full" ADD CONSTRAINT "retiradas_full_analisada_por_usuarios_id_fk" FOREIGN KEY ("analisada_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "retiradas_full" ADD CONSTRAINT "retiradas_full_guardada_por_usuarios_id_fk" FOREIGN KEY ("guardada_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "retiradas_full_enviada_analise_por_idx" ON "retiradas_full" USING btree ("enviada_analise_por");--> statement-breakpoint
CREATE INDEX "retiradas_full_analisada_por_idx" ON "retiradas_full" USING btree ("analisada_por");--> statement-breakpoint
CREATE INDEX "retiradas_full_guardada_por_idx" ON "retiradas_full" USING btree ("guardada_por");--> statement-breakpoint
CREATE UNIQUE INDEX "evidencias_retirada_tipo_uq" ON "evidencias" USING btree ("retirada_id","tipo") WHERE "retirada_id" is not null and "item_retirada_id" is null and not "origem_chat";--> statement-breakpoint
ALTER TABLE "retiradas_full" ADD CONSTRAINT "retiradas_full_fluxo_versao" CHECK ("fluxo_versao" in (1, 2));--> statement-breakpoint
ALTER TABLE "retiradas_full" ADD CONSTRAINT "retiradas_full_versoes" CHECK ("dados_versao" >= 0 and "decisao_versao" >= 0);--> statement-breakpoint
ALTER TABLE "retiradas_full" ADD CONSTRAINT "retiradas_full_analise_observacao" CHECK ("analise_observacao" is null or char_length("analise_observacao") <= 500);--> statement-breakpoint
ALTER TABLE "retiradas_full" ADD CONSTRAINT "retiradas_full_correcao_motivo" CHECK ("correcao_pedida_motivo" is null or char_length("correcao_pedida_motivo") <= 500);--> statement-breakpoint
ALTER TABLE "retiradas_full" ADD CONSTRAINT "retiradas_full_fluxo_estados_v2" CHECK ("situacao"::text not in ('AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR') or "fluxo_versao" = 2);--> statement-breakpoint
ALTER TABLE "retiradas_full" ADD CONSTRAINT "retiradas_full_guardar_decidida" CHECK ("situacao"::text <> 'AGUARDANDO_GUARDAR' or "analisada_em" is not null);--> statement-breakpoint
ALTER TABLE "retiradas_full" ADD CONSTRAINT "retiradas_full_analise_enviada" CHECK ("situacao"::text not in ('AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR') or "enviada_analise_em" is not null);