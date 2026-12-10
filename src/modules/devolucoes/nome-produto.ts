import { sql, type SQL } from 'drizzle-orm';

/**
 * (extra, 10/12) O nome do produto na Planilha, no cartão do Quadro e na busca. Ordem: o nome do cadastro de Produtos
 * (Produtos e Fornecedores); sem ele, o título do anúncio que o ML já mandou na venda (`vendas_ml.itens`, pelo pedido e
 * pelo SKU). Nada aqui chama o ML: só lê o que já está guardado. Os dois são trechos de SQL para entrar dentro das
 * consultas que já respeitam o escopo da empresa (a venda só é lida pelos pedidos de uma devolução que já está no escopo).
 */

/** Título do anúncio do item de SKU `sku` entre as vendas dos `pedidos` (text[]); null sem venda, sem item com esse SKU ou sem título. */
export function tituloDoAnuncioSql(sku: SQL, pedidos: SQL): SQL {
  return sql`(
    select nullif(btrim("vi"."elem"->>'titulo'), '')
    from "vendas_ml" "vm" cross join lateral jsonb_array_elements("vm"."itens") as "vi"("elem")
    where "vm"."pedido_id" = any(${pedidos})
      and upper(btrim("vi"."elem"->>'sku')) = upper(btrim(${sku}))
      and nullif(btrim("vi"."elem"->>'titulo'), '') is not null
    order by "vm"."pedido_id"
    limit 1
  )`;
}

/** Todos os títulos de anúncio das vendas dos `pedidos` (text[]) num texto só, para a busca. */
export function titulosDosPedidosSql(pedidos: SQL): SQL {
  return sql`(
    select string_agg("vi"."elem"->>'titulo', ' ')
    from "vendas_ml" "vm" cross join lateral jsonb_array_elements("vm"."itens") as "vi"("elem")
    where "vm"."pedido_id" = any(${pedidos})
  )`;
}
