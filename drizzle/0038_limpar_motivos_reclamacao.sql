-- (extra, 14/12) O texto do motivo da reclamação passa a juntar detail, description e name (o PDD9949 mostrava só "Chegou bem").
-- Os textos guardados antes são do jeito antigo: o cache é esvaziado e cada código é lido de novo na próxima sincronização ou
-- na releitura das reclamações (ml.pedidos-reclamacoes). Até lá, o quadro mostra o código do motivo. Só cache: nada se perde.
DELETE FROM "motivos_reclamacao_ml";
