ALTER TABLE "itens_devolucao" ADD COLUMN "entrou_na_planilha_em" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "itens_retirada_full" ADD COLUMN "entrou_na_planilha_em" timestamp with time zone;--> statement-breakpoint
-- O que já está na planilha Volta ao armazém guarda a data de hoje (a da conclusão): reabrir e concluir de novo não a muda.
UPDATE "itens_devolucao" AS i SET "entrou_na_planilha_em" = d."conferida_em" FROM "devolucoes" AS d WHERE d."id" = i."devolucao_id" AND d."conferida_em" IS NOT NULL AND i."destino" = 'BOM' AND i."status" NOT IN ('PENDENTE', 'AUSENTE');--> statement-breakpoint
UPDATE "itens_retirada_full" AS i SET "entrou_na_planilha_em" = r."concluida_em" FROM "retiradas_full" AS r WHERE r."id" = i."retirada_id" AND r."situacao" = 'CONFERIDA' AND r."concluida_em" IS NOT NULL;
