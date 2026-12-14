ALTER TABLE "reclamacoes_ml" ADD COLUMN "mensagens_lidas_em" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reclamacoes_ml" ADD COLUMN "chat_pos_venda" jsonb;--> statement-breakpoint
ALTER TABLE "reclamacoes_ml" ADD COLUMN "chat_pos_venda_lido_em" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "reclamacoes_ml_mensagens_a_ler_idx" ON "reclamacoes_ml" USING btree ("conta") WHERE "mensagens_lidas_em" is null;