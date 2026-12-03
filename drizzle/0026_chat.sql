CREATE TABLE "conversas" (
	"devolucao_id" uuid PRIMARY KEY NOT NULL,
	"empresa_id" uuid NOT NULL,
	"situacao" text NOT NULL,
	"ultima_mensagem_em" timestamp with time zone NOT NULL,
	"ultima_do_perfil" text NOT NULL,
	"operador_visto_ate" timestamp with time zone,
	"gestor_visto_ate" timestamp with time zone,
	"gestor_visto_por" uuid,
	"resolvida_em" timestamp with time zone,
	"resolvida_por" uuid,
	CONSTRAINT "conversas_situacao" CHECK ("situacao" in ('AGUARDANDO_GESTOR', 'RESPONDIDA', 'RESOLVIDA')),
	CONSTRAINT "conversas_ultima_do_perfil" CHECK ("ultima_do_perfil" in ('OPERADOR', 'GESTOR')),
	CONSTRAINT "conversas_resolvida" CHECK (("situacao" = 'RESOLVIDA') = ("resolvida_em" is not null))
);
--> statement-breakpoint
CREATE TABLE "mensagens_devolucao" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"devolucao_id" uuid NOT NULL,
	"empresa_id" uuid NOT NULL,
	"autor_id" uuid,
	"autor_perfil" text NOT NULL,
	"texto" text,
	"evidencia_id" uuid,
	"tinha_foto" boolean DEFAULT false NOT NULL,
	"criada_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mensagens_devolucao_evidencia_id_unique" UNIQUE("evidencia_id"),
	CONSTRAINT "mensagens_autor_perfil" CHECK ("autor_perfil" in ('OPERADOR', 'GESTOR')),
	CONSTRAINT "mensagens_texto_tamanho" CHECK ("texto" is null or char_length(btrim("texto")) between 1 and 2000),
	CONSTRAINT "mensagens_texto_ou_foto" CHECK ("texto" is not null or "evidencia_id" is not null or "tinha_foto")
);
--> statement-breakpoint
ALTER TABLE "conversas" ADD CONSTRAINT "conversas_devolucao_id_devolucoes_id_fk" FOREIGN KEY ("devolucao_id") REFERENCES "public"."devolucoes"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "conversas" ADD CONSTRAINT "conversas_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "conversas" ADD CONSTRAINT "conversas_gestor_visto_por_usuarios_id_fk" FOREIGN KEY ("gestor_visto_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "conversas" ADD CONSTRAINT "conversas_resolvida_por_usuarios_id_fk" FOREIGN KEY ("resolvida_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "conversas" ADD CONSTRAINT "conversas_devolucao_empresa_fk" FOREIGN KEY ("devolucao_id","empresa_id") REFERENCES "public"."devolucoes"("id","empresa_id") ON DELETE no action ON UPDATE cascade;
--> statement-breakpoint
ALTER TABLE "mensagens_devolucao" ADD CONSTRAINT "mensagens_devolucao_devolucao_id_devolucoes_id_fk" FOREIGN KEY ("devolucao_id") REFERENCES "public"."devolucoes"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "mensagens_devolucao" ADD CONSTRAINT "mensagens_devolucao_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "mensagens_devolucao" ADD CONSTRAINT "mensagens_devolucao_autor_id_usuarios_id_fk" FOREIGN KEY ("autor_id") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "mensagens_devolucao" ADD CONSTRAINT "mensagens_devolucao_evidencia_id_evidencias_id_fk" FOREIGN KEY ("evidencia_id") REFERENCES "public"."evidencias"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "mensagens_devolucao" ADD CONSTRAINT "mensagens_devolucao_empresa_fk" FOREIGN KEY ("devolucao_id","empresa_id") REFERENCES "public"."devolucoes"("id","empresa_id") ON DELETE no action ON UPDATE cascade;
--> statement-breakpoint
CREATE INDEX "conversas_empresa_situacao_idx" ON "conversas" USING btree ("empresa_id","situacao","ultima_mensagem_em" DESC NULLS LAST);
--> statement-breakpoint
CREATE INDEX "conversas_gestor_visto_por_idx" ON "conversas" USING btree ("gestor_visto_por");
--> statement-breakpoint
CREATE INDEX "conversas_resolvida_por_idx" ON "conversas" USING btree ("resolvida_por");
--> statement-breakpoint
CREATE INDEX "mensagens_devolucao_devolucao_idx" ON "mensagens_devolucao" USING btree ("devolucao_id","criada_em");
--> statement-breakpoint
CREATE INDEX "mensagens_devolucao_empresa_idx" ON "mensagens_devolucao" USING btree ("empresa_id");
--> statement-breakpoint
CREATE INDEX "mensagens_devolucao_autor_idx" ON "mensagens_devolucao" USING btree ("autor_id");
