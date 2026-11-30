ALTER TABLE "itens_retirada_full" ADD COLUMN "destino" "destino_item";--> statement-breakpoint
ALTER TABLE "itens_retirada_full" ADD COLUMN "motivo" "motivo_item";--> statement-breakpoint
ALTER TABLE "itens_retirada_full" ADD COLUMN "observacao" text;--> statement-breakpoint
ALTER TABLE "itens_retirada_full" ADD CONSTRAINT "itens_retirada_full_destino_motivo" CHECK (("destino" is null and "motivo" is null) or ("destino" = 'BOM' and "motivo" is null) or ("destino" = 'PROBLEMA' and "motivo" is not null and "motivo" <> 'AUSENTE'));--> statement-breakpoint
ALTER TABLE "itens_retirada_full" ADD CONSTRAINT "itens_retirada_full_observacao" CHECK ("observacao" is null or length("observacao") <= 500);--> statement-breakpoint
-- (E30) As retiradas já Conferidas continuam lançadas como Estoque Bom (a planilha Volta ao armazém não muda).
-- Os itens de retirada ainda Aberta ficam sem destino ("não decidido"): o Operador decide antes de concluir.
UPDATE "itens_retirada_full" AS i SET "destino" = 'BOM' FROM "retiradas_full" AS r WHERE r."id" = i."retirada_id" AND r."situacao" = 'CONFERIDA';
