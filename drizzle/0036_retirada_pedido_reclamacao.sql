ALTER TABLE "reclamacoes_ml" ADD COLUMN "pedido_id" text;--> statement-breakpoint
ALTER TABLE "reclamacoes_ml" ADD COLUMN "pedido_lido_em" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "itens_retirada_full" ADD COLUMN "pedido_ml" text;--> statement-breakpoint
CREATE INDEX "reclamacoes_ml_pedido_idx" ON "reclamacoes_ml" USING btree ("pedido_id");--> statement-breakpoint
CREATE INDEX "reclamacoes_ml_pedido_a_ler_idx" ON "reclamacoes_ml" USING btree ("conta") WHERE "pedido_lido_em" is null;--> statement-breakpoint
ALTER TABLE "reclamacoes_ml" ADD CONSTRAINT "reclamacoes_ml_pedido_formato" CHECK ("pedido_id" is null or "pedido_id" ~ '^[0-9]{1,20}$');--> statement-breakpoint
ALTER TABLE "itens_retirada_full" ADD CONSTRAINT "itens_retirada_full_pedido_ml" CHECK ("pedido_ml" is null or "pedido_ml" ~ '^2000[0-9]{12}$');