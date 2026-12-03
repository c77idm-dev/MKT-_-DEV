-- (E34.1) Empresa obrigatoria. ULTIMA migracao da E34: NAO esta em drizzle/ nem no journal.
-- Por que fora: o migrator do drizzle so roda migracao com `when` maior que o da ultima aplicada. Quando o usuario aprovar o E34.1,
-- gere a migracao com `npx drizzle-kit generate --custom --name empresa_obrigatoria` (que data `when` na hora, depois da 0027),
-- cole este SQL nela e atualize schema (empresaId .notNull() em devolucoes e retiradas_full).
-- Deploy: backup (pg_dump -Fc), parar web e worker, migrar, subir. Depois desta, voltar a imagem NAO e seguro (a antiga insere sem empresa).

-- 1. Reaplica o backfill por conta antes do fallback para o balde (mesma regra da 0023: exatamente uma conta no cadastro).
CREATE TEMP TABLE "_e34_atribuicao" AS
SELECT d."id" AS "devolucao_id",
  coalesce(array_agg(DISTINCT o."conta") FILTER (WHERE o."conta" IS NOT NULL), '{}'::text[]) AS "contas"
FROM "devolucoes" d
LEFT JOIN LATERAL (
  SELECT r."conta" FROM "reclamacoes_ml" r WHERE r."devolucao_id" = d."id"
  UNION
  SELECT v."conta" FROM "vendas_ml" v WHERE v."pedido_id" = ANY (d."pedidos_externos")
) o ON true
WHERE d."empresa_id" IS NULL
GROUP BY d."id";
--> statement-breakpoint
UPDATE "devolucoes" d SET "empresa_id" = e."id"
FROM "_e34_atribuicao" a JOIN "empresas" e ON e."conta_bitbrain" = a."contas"[1]
WHERE d."id" = a."devolucao_id" AND d."empresa_id" IS NULL AND cardinality(a."contas") = 1;
--> statement-breakpoint
DROP TABLE "_e34_atribuicao";
--> statement-breakpoint
-- 2. O que sobrar vai para o balde "A classificar".
UPDATE "devolucoes" SET "empresa_id" = (SELECT "id" FROM "empresas" WHERE "a_classificar") WHERE "empresa_id" IS NULL;
--> statement-breakpoint
UPDATE "retiradas_full" SET "empresa_id" = (SELECT "id" FROM "empresas" WHERE "a_classificar") WHERE "empresa_id" IS NULL;
--> statement-breakpoint
-- 3. NOT NULL sem varredura longa sob trava: CHECK NOT VALID, VALIDATE, SET NOT NULL, DROP CONSTRAINT.
ALTER TABLE "devolucoes" ADD CONSTRAINT "devolucoes_empresa_nn" CHECK ("empresa_id" IS NOT NULL) NOT VALID;
--> statement-breakpoint
ALTER TABLE "devolucoes" VALIDATE CONSTRAINT "devolucoes_empresa_nn";
--> statement-breakpoint
ALTER TABLE "devolucoes" ALTER COLUMN "empresa_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "devolucoes" DROP CONSTRAINT "devolucoes_empresa_nn";
--> statement-breakpoint
ALTER TABLE "retiradas_full" ADD CONSTRAINT "retiradas_full_empresa_nn" CHECK ("empresa_id" IS NOT NULL) NOT VALID;
--> statement-breakpoint
ALTER TABLE "retiradas_full" VALIDATE CONSTRAINT "retiradas_full_empresa_nn";
--> statement-breakpoint
ALTER TABLE "retiradas_full" ALTER COLUMN "empresa_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "retiradas_full" DROP CONSTRAINT "retiradas_full_empresa_nn";
