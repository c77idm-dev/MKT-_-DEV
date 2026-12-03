-- (E34) PRE-REQUISITO DE DEPLOY: pendentes que cairao no balde "A classificar" e precisam ser achadas pelo codigo no Recebimento
-- (o Operador responde "De qual empresa?"). Rode ANTES do deploy (na producao, so leitura) e guarde o resultado.
-- Uso: psql "$DATABASE_URL" -f scripts/e34/pendentes-no-balde.sql
-- Devolucoes sem nenhuma conta do ML ligada (reclamacao ou venda), ainda nao recebidas ou nao concluidas:
SELECT d."codigo", d."status", d."origem", d."rastreio", d."nao_identificada"
FROM "devolucoes" d
WHERE d."apagada_em" IS NULL
  AND d."status"::text IN ('PENDENTE_CHEGADA', 'AGUARDANDO_CONFERENCIA', 'NO_CD_MARKETPLACE', 'EM_CONFERENCIA', 'AGUARDANDO_NF')
  AND NOT EXISTS (SELECT 1 FROM "reclamacoes_ml" r WHERE r."devolucao_id" = d."id" AND r."conta" IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM "vendas_ml" v WHERE v."pedido_id" = ANY (d."pedidos_externos") AND v."conta" IS NOT NULL)
ORDER BY d."numero";

-- Retiradas do Full ainda abertas (todas vao para o balde):
SELECT r."codigo", r."codigo_etiqueta", r."recebida_em"
FROM "retiradas_full" r
WHERE r."apagada_em" IS NULL AND r."situacao"::text = 'ABERTA'
ORDER BY r."numero";

-- Devolucoes cujas contas sao ambiguas (mais de uma conta ligada):
SELECT d."codigo", array_agg(DISTINCT o."conta") AS "contas"
FROM "devolucoes" d
JOIN LATERAL (
  SELECT r."conta" FROM "reclamacoes_ml" r WHERE r."devolucao_id" = d."id" AND r."conta" IS NOT NULL
  UNION
  SELECT v."conta" FROM "vendas_ml" v WHERE v."pedido_id" = ANY (d."pedidos_externos") AND v."conta" IS NOT NULL
) o ON true
GROUP BY d."id", d."codigo" HAVING count(DISTINCT o."conta") > 1;

-- Pre-condicao BLOQUEANTE de reverter a imagem depois do deploy: devolucoes nos status novos (deve ser 0 para voltar sem restore).
SELECT count(*) AS "devolucoes_nos_status_novos" FROM "devolucoes" WHERE "status"::text IN ('AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR');
