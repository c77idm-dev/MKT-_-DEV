CREATE TYPE "public"."situacao_catalogo_ml" AS ENUM('NA_FILA', 'RODANDO', 'CONCLUIDA', 'ERRO');--> statement-breakpoint
CREATE TABLE "ean_repetido_catalogo" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"empresa_id" uuid NOT NULL,
	"sku" text NOT NULL,
	"sku_dono" text NOT NULL,
	"ean" text NOT NULL,
	"titulo" text NOT NULL,
	"titulo_dono" text NOT NULL,
	"visto_em" timestamp with time zone NOT NULL,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "produto_anuncio" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"produto_id" uuid NOT NULL,
	"empresa_id" uuid NOT NULL,
	"ml_item_id" text NOT NULL,
	"variacao_id" text DEFAULT '' NOT NULL,
	"status_ml" text NOT NULL,
	"lido_em" timestamp with time zone NOT NULL,
	"ausente_desde" timestamp with time zone,
	"criado_em" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "produto_anuncio_status_ml" CHECK ("status_ml" in ('active', 'paused'))
);
--> statement-breakpoint
CREATE TABLE "importacoes_catalogo_ml" (
	"conta" text PRIMARY KEY NOT NULL,
	"situacao" "situacao_catalogo_ml" NOT NULL,
	"total" integer,
	"lidos" integer DEFAULT 0 NOT NULL,
	"criados" integer DEFAULT 0 NOT NULL,
	"completados" integer DEFAULT 0 NOT NULL,
	"sem_sku" integer DEFAULT 0 NOT NULL,
	"erros" integer DEFAULT 0 NOT NULL,
	"vinculos" integer DEFAULT 0 NOT NULL,
	"ausentes" integer DEFAULT 0 NOT NULL,
	"sem_ean_repetido" integer DEFAULT 0 NOT NULL,
	"mensagem" text,
	"pedida_em" timestamp with time zone NOT NULL,
	"pedida_por" uuid,
	"iniciada_em" timestamp with time zone,
	"terminada_em" timestamp with time zone,
	"atualizada_em" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ean_repetido_catalogo" ADD CONSTRAINT "ean_repetido_catalogo_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "produto_anuncio" ADD CONSTRAINT "produto_anuncio_produto_id_produtos_id_fk" FOREIGN KEY ("produto_id") REFERENCES "public"."produtos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "produto_anuncio" ADD CONSTRAINT "produto_anuncio_empresa_id_empresas_id_fk" FOREIGN KEY ("empresa_id") REFERENCES "public"."empresas"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "importacoes_catalogo_ml" ADD CONSTRAINT "importacoes_catalogo_ml_pedida_por_usuarios_id_fk" FOREIGN KEY ("pedida_por") REFERENCES "public"."usuarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ean_repetido_catalogo_uq" ON "ean_repetido_catalogo" USING btree ("empresa_id","sku","sku_dono","ean");--> statement-breakpoint
CREATE INDEX "ean_repetido_catalogo_empresa_idx" ON "ean_repetido_catalogo" USING btree ("empresa_id");--> statement-breakpoint
CREATE UNIQUE INDEX "produto_anuncio_uq" ON "produto_anuncio" USING btree ("empresa_id","ml_item_id","variacao_id");--> statement-breakpoint
CREATE INDEX "produto_anuncio_produto_idx" ON "produto_anuncio" USING btree ("produto_id");