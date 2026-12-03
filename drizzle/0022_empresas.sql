CREATE TABLE "empresas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"nome" text NOT NULL,
	"conta_bitbrain" text,
	"cnpj" text,
	"a_classificar" boolean DEFAULT false NOT NULL,
	"ativa" boolean DEFAULT true NOT NULL,
	"criada_em" timestamp with time zone DEFAULT now() NOT NULL,
	"criada_por" uuid,
	CONSTRAINT "empresas_nome_tamanho" CHECK (char_length("nome") between 2 and 60),
	CONSTRAINT "empresas_balde_sem_conta" CHECK (not "a_classificar" or "conta_bitbrain" is null)
);
--> statement-breakpoint
CREATE TABLE "empresas_backfill_relatorio" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"chave" text NOT NULL,
	"quantidade" integer NOT NULL,
	"detalhe" jsonb
);
--> statement-breakpoint
CREATE TABLE "usuarios_empresas" (
	"usuario_id" uuid NOT NULL,
	"empresa_id" uuid NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	"criado_por" uuid,
	CONSTRAINT "usuarios_empresas_usuario_id_empresa_id_pk" PRIMARY KEY("usuario_id","empresa_id")
);
--> statement-breakpoint
ALTER TABLE "empresas" ADD CONSTRAINT "empresas_conta_bitbrain_contas_bitbrain_empresa_fk" FOREIGN KEY ("conta_bitbrain") REFERENCES "public"."contas_bitbrain"("empresa") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "empresas" ADD CONSTRAINT "empresas_criada_por_usuarios_id_fk" FOREIGN KEY ("criada_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "usuarios_empresas" ADD CONSTRAINT "usuarios_empresas_usuario_id_usuarios_id_fk" FOREIGN KEY ("usuario_id") REFERENCES "public"."usuarios"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "usuarios_empresas" ADD CONSTRAINT "usuarios_empresas_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "usuarios_empresas" ADD CONSTRAINT "usuarios_empresas_criado_por_usuarios_id_fk" FOREIGN KEY ("criado_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "empresas_nome_uq" ON "empresas" USING btree (lower("nome"));
--> statement-breakpoint
CREATE UNIQUE INDEX "empresas_conta_uq" ON "empresas" USING btree ("conta_bitbrain") WHERE "conta_bitbrain" is not null;
--> statement-breakpoint
CREATE UNIQUE INDEX "empresas_balde_uq" ON "empresas" USING btree ("a_classificar") WHERE "a_classificar";
--> statement-breakpoint
CREATE INDEX "empresas_criada_por_idx" ON "empresas" USING btree ("criada_por");
--> statement-breakpoint
CREATE INDEX "usuarios_empresas_empresa_idx" ON "usuarios_empresas" USING btree ("empresa_id");
--> statement-breakpoint
CREATE INDEX "usuarios_empresas_criado_por_idx" ON "usuarios_empresas" USING btree ("criado_por");
--> statement-breakpoint
ALTER TABLE "devolucoes" ADD COLUMN "empresa_id" uuid;
--> statement-breakpoint
ALTER TABLE "retiradas_full" ADD COLUMN "empresa_id" uuid;
--> statement-breakpoint
ALTER TABLE "devolucoes" ADD CONSTRAINT "devolucoes_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "retiradas_full" ADD CONSTRAINT "retiradas_full_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "devolucoes_empresa_status_idx" ON "devolucoes" USING btree ("empresa_id","status");
--> statement-breakpoint
CREATE INDEX "devolucoes_empresa_criada_idx" ON "devolucoes" USING btree ("empresa_id","criada_em" DESC NULLS LAST);
--> statement-breakpoint
CREATE INDEX "retiradas_full_empresa_situacao_idx" ON "retiradas_full" USING btree ("empresa_id","situacao");
--> statement-breakpoint
ALTER TABLE "devolucoes" ADD CONSTRAINT "devolucoes_id_empresa_uq" UNIQUE("id","empresa_id");
