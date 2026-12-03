-- (E34) Repeticao pos-deploy da atribuicao de empresa: pega o que o worker antigo possa ter escrito entre a 0023 e o codigo novo.
-- So atribui devolucoes e retiradas com empresa_id nulo. NAO mexe em vinculos de Operadores. Seguro rodar mais de uma vez.
-- Uso: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -1 -f scripts/e34/repetir-atribuicao.sql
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

UPDATE "devolucoes" d SET "empresa_id" = e."id"
FROM "_e34_atribuicao" a JOIN "empresas" e ON e."conta_bitbrain" = a."contas"[1]
WHERE d."id" = a."devolucao_id" AND d."empresa_id" IS NULL AND cardinality(a."contas") = 1;

UPDATE "devolucoes" SET "empresa_id" = (SELECT "id" FROM "empresas" WHERE "a_classificar") WHERE "empresa_id" IS NULL;
UPDATE "retiradas_full" SET "empresa_id" = (SELECT "id" FROM "empresas" WHERE "a_classificar") WHERE "empresa_id" IS NULL;

DROP TABLE "_e34_atribuicao";

SELECT 'devolucoes sem empresa' AS "conferencia", count(*) FROM "devolucoes" WHERE "empresa_id" IS NULL
UNION ALL SELECT 'retiradas sem empresa', count(*) FROM "retiradas_full" WHERE "empresa_id" IS NULL;
