-- (E34) Backfill da empresa. SO DADOS. Idempotente: roda de novo sem efeito colateral (a repeticao pos-deploy esta em scripts/e34/).
-- Empresa = cada conta do cadastro do ML (contas_bitbrain). O relatorio vai para a tabela empresas_backfill_relatorio
-- (o migrate.ts descarta RAISE NOTICE).
-- 1. Uma empresa por conta (inclusive as indisponiveis). Ativa quando a conta esta disponivel OU recebe devolucoes:
-- "disponivel" e passageiro (o Bitbrain pode tira-la da lista por um tempo) e uma empresa inativa some para os Operadores.
WITH base AS (
  SELECT c."empresa", (c."disponivel" OR c."recebe_devolucoes") AS "ativa",
    CASE WHEN char_length(btrim(c."nome")) >= 2 THEN left(btrim(c."nome"), 60) ELSE left(c."empresa", 60) END AS "nome"
  FROM "contas_bitbrain" c
  WHERE NOT EXISTS (SELECT 1 FROM "empresas" e WHERE e."conta_bitbrain" = c."empresa")
), numerada AS (
  SELECT b.*,
    count(*) OVER (PARTITION BY lower(b."nome")) AS "repetidos",
    EXISTS (SELECT 1 FROM "empresas" e WHERE lower(e."nome") = lower(b."nome")) AS "ja_existe"
  FROM base b
)
INSERT INTO "empresas" ("nome", "conta_bitbrain", "ativa")
SELECT
  CASE WHEN n."repetidos" > 1 OR n."ja_existe"
    THEN left(left(n."nome", greatest(2, 60 - char_length(' (' || n."empresa" || ')'))) || ' (' || n."empresa" || ')', 60)
    ELSE n."nome" END,
  n."empresa", n."ativa"
FROM numerada n
ON CONFLICT ("conta_bitbrain") WHERE "conta_bitbrain" IS NOT NULL DO NOTHING;
--> statement-breakpoint
-- 2. O balde "A classificar" (dados antigos sem conta).
INSERT INTO "empresas" ("nome", "a_classificar")
SELECT 'A classificar', true WHERE NOT EXISTS (SELECT 1 FROM "empresas" WHERE "a_classificar");
--> statement-breakpoint
-- 3. Contas distintas de cada devolucao ainda sem empresa (reclamacao ligada + venda dos pedidos).
DROP TABLE IF EXISTS "_e34_atribuicao";
--> statement-breakpoint
CREATE TEMP TABLE "_e34_atribuicao" AS
SELECT d."id" AS "devolucao_id", d."codigo",
  coalesce(array_agg(DISTINCT o."conta") FILTER (WHERE o."conta" IS NOT NULL), '{}'::text[]) AS "contas"
FROM "devolucoes" d
LEFT JOIN LATERAL (
  SELECT r."conta" FROM "reclamacoes_ml" r WHERE r."devolucao_id" = d."id"
  UNION
  SELECT v."conta" FROM "vendas_ml" v WHERE v."pedido_id" = ANY (d."pedidos_externos")
) o ON true
WHERE d."empresa_id" IS NULL
GROUP BY d."id", d."codigo";
--> statement-breakpoint
-- Exatamente uma conta, e ela esta no cadastro: essa e a empresa.
UPDATE "devolucoes" d SET "empresa_id" = e."id"
FROM "_e34_atribuicao" a
JOIN "empresas" e ON e."conta_bitbrain" = a."contas"[1]
WHERE d."id" = a."devolucao_id" AND d."empresa_id" IS NULL AND cardinality(a."contas") = 1;
--> statement-breakpoint
-- Mais de uma conta, conta fora do cadastro ou nenhuma: A classificar.
UPDATE "devolucoes" SET "empresa_id" = (SELECT "id" FROM "empresas" WHERE "a_classificar") WHERE "empresa_id" IS NULL;
--> statement-breakpoint
-- 4. Retiradas do Full: a retirada nao guarda conta.
UPDATE "retiradas_full" SET "empresa_id" = (SELECT "id" FROM "empresas" WHERE "a_classificar") WHERE "empresa_id" IS NULL;
--> statement-breakpoint
-- 4b. Com EXATAMENTE UMA empresa ativa fora do balde nao ha ambiguidade: tudo o que ficou no balde (devolucoes e retiradas)
-- vai para ela, senao as pendentes somem da Bancada e das fotos do Operador (que nunca e vinculado ao balde).
-- Com 2+ empresas nada muda: o Gestor tria pelo Corrigir > Mudar de empresa e o Recebimento pergunta "De qual empresa?".
-- Idempotente: na segunda vez o balde ja esta vazio (o relatorio grava quantidade 0).
WITH unica AS (
  SELECT (array_agg("id"))[1] AS "id" FROM "empresas" WHERE "ativa" AND NOT "a_classificar" HAVING count(*) = 1
), dev AS (
  UPDATE "devolucoes" d SET "empresa_id" = u."id"
  FROM unica u, "empresas" b
  WHERE b."a_classificar" AND d."empresa_id" = b."id"
  RETURNING d."id"
), ret AS (
  UPDATE "retiradas_full" r SET "empresa_id" = u."id"
  FROM unica u, "empresas" b
  WHERE b."a_classificar" AND r."empresa_id" = b."id"
  RETURNING r."id"
)
INSERT INTO "empresas_backfill_relatorio" ("chave", "quantidade", "detalhe")
SELECT 'balde_para_empresa_unica', (SELECT count(*) FROM dev) + (SELECT count(*) FROM ret),
  jsonb_build_object('empresaId', (SELECT "id" FROM unica), 'devolucoes', (SELECT count(*) FROM dev), 'retiradas', (SELECT count(*) FROM ret));
--> statement-breakpoint
-- 5. Todo Operador ativo ja existente fica vinculado a todas as empresas ativas (menos o balde), com um evento por vinculo.
WITH novos AS (
  INSERT INTO "usuarios_empresas" ("usuario_id", "empresa_id")
  SELECT u."id", e."id" FROM "usuarios" u CROSS JOIN "empresas" e
  WHERE u."perfil" = 'OPERADOR' AND u."ativo" AND e."ativa" AND NOT e."a_classificar"
  ON CONFLICT DO NOTHING
  RETURNING "usuario_id", "empresa_id"
)
INSERT INTO "eventos_historico" ("entidade", "entidade_id", "acao", "usuario_id", "dados")
SELECT 'usuario', n."usuario_id"::text, 'usuario_empresas_alteradas', NULL,
  jsonb_build_object('acao', 'vinculada', 'empresaId', n."empresa_id", 'empresa', e."nome", 'origem', 'backfill_e34')
FROM novos n JOIN "empresas" e ON e."id" = n."empresa_id";
--> statement-breakpoint
-- 6. Relatorio (substitui o RAISE NOTICE, que o migrate.ts descarta). A cada execucao grava um lote novo.
INSERT INTO "empresas_backfill_relatorio" ("chave", "quantidade", "detalhe")
SELECT 'devolucoes_por_empresa', count(d."id"), jsonb_build_object('empresaId', e."id", 'empresa', e."nome", 'aClassificar', e."a_classificar")
FROM "empresas" e LEFT JOIN "devolucoes" d ON d."empresa_id" = e."id"
GROUP BY e."id", e."nome", e."a_classificar";
--> statement-breakpoint
INSERT INTO "empresas_backfill_relatorio" ("chave", "quantidade", "detalhe")
SELECT 'devolucoes_ambiguas', count(*),
  jsonb_build_object('codigos', coalesce((SELECT jsonb_agg(x."codigo") FROM (SELECT "codigo" FROM "_e34_atribuicao" WHERE cardinality("contas") > 1 OR (cardinality("contas") = 1 AND NOT EXISTS (SELECT 1 FROM "empresas" e WHERE e."conta_bitbrain" = "contas"[1])) ORDER BY "codigo" LIMIT 200) x), '[]'::jsonb))
FROM "_e34_atribuicao" WHERE cardinality("contas") > 1 OR (cardinality("contas") = 1 AND NOT EXISTS (SELECT 1 FROM "empresas" e WHERE e."conta_bitbrain" = "contas"[1]));
--> statement-breakpoint
INSERT INTO "empresas_backfill_relatorio" ("chave", "quantidade", "detalhe")
SELECT 'devolucoes_sem_conta', count(*), '{}'::jsonb FROM "_e34_atribuicao" WHERE cardinality("contas") = 0;
--> statement-breakpoint
INSERT INTO "empresas_backfill_relatorio" ("chave", "quantidade", "detalhe")
SELECT 'retiradas_no_balde', count(*), '{}'::jsonb FROM "retiradas_full" r JOIN "empresas" e ON e."id" = r."empresa_id" AND e."a_classificar";
--> statement-breakpoint
INSERT INTO "empresas_backfill_relatorio" ("chave", "quantidade", "detalhe")
SELECT 'operadores_vinculados', count(DISTINCT "usuario_id"), '{}'::jsonb FROM "usuarios_empresas";
--> statement-breakpoint
DROP TABLE "_e34_atribuicao";
