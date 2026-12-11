# Catálogo do ML no cadastro de produtos (extra)

Data: 19/11/2026. Pedido do usuário: "buscar o catálogo inteiro das empresas". Vale junto com:
- a spec da integração ([2026-11-18-integracao-bitbrain-design.md](2026-11-18-integracao-bitbrain-design.md));
- a branch `produtos-do-ml`, em construção. Este desenho fica **por cima** dela.

Tudo aqui é **(extra)**: o PDF não fala de catálogo do ML. O contrato da rota está em [../../integracao/bitbrain-rota-catalogo.md](../../integracao/bitbrain-rota-catalogo.md).

> **Atualização de 11/12/2026 (vale mais que o resto deste texto onde houver conflito).** O desenho de 19/11 foi escrito antes de três coisas que já estão no `main`: a branch `produtos-do-ml` (juntada: `produtos-anuncio.ts`, migração `0015`), a empresa = conta do ML (E34) e a conexão direta com o ML por conta (fábrica `criarConectorML`/`obterConectorDaConta`). O pedido do dono de 11/12 acrescenta **separar os produtos por empresa**. Tudo isso está na **seção 12 (Por empresa, 11/12)**; a seção 13 lista as decisões tomadas e as dúvidas só do dono. Mudanças que a seção 12 faz neste texto: migração **0032** (não 0016); o produto continua um por SKU, mas cada anúncio lido ganha uma **ligação com a empresa**; a leitura passa **sempre pela fábrica** do conector.

## 1. O que faz
- Traz para `produtos` **todos os anúncios ativos e pausados** das contas marcadas em Configurações › Mercado Livre (`recebe_devolucoes` e `disponivel`), e não só os que aparecem nas devoluções.
- Cada produto ganha o título (vira a descrição), o EAN, a foto e o id do anúncio, pela **função de produtos-do-ml**. O fornecedor fica vazio, porque o ML não tem fornecedor.
- **Nunca sobrescreve o que as pessoas preencheram:**
  - só completa `foto_url`, `ean` e `ml_item_id` que estiverem vazios;
  - não mexe em descrição, fornecedor, NCM, custo nem unidade.

## 2. Decisões
| # | Decisão |
|---|---|
| K1 | **Leitura:** a busca `scan` dos anúncios do vendedor (`limit=100` na 1ª página) e a leitura em lote de 20 (`/items/bulk`; o ML pediu a migração do `/items?ids=` para ele até 25/10/2026). São as mesmas chamadas no modo `bitbrain`, pela rota, e no modo `api`, direto no ML. |
| K2 | **Ativos e pausados**, em duas buscas (`status=active` e `status=paused`), para não depender do padrão do ML. Os encerrados (`closed`) ficam fora: são anúncios mortos, e os que ainda aparecem em devoluções já entram por produtos-do-ml. |
| K3 | **Um produto por SKU**, na mesma ordem do `skuDoPedido`, para o SKU casar com o da devolução. **Com variações**, um produto por variação: `SELLER_SKU` da variação, senão `seller_custom_field` da variação. **Sem variações:** `SELLER_SKU` do anúncio, senão `seller_custom_field`. Sem SKU: pula e conta. O SKU passa por `normalizarSku`; acima de 60 caracteres, conta como erro. |
| K4 | **Reuso.** A extração (título, GTIN, foto, MLB; hoje `produtoDoAnuncio`) e a gravação, que cria ou só completa (hoje `cadastrarProdutosDosAnuncios`), são **as de produtos-do-ml**. Não há regra nova de produto aqui. |
| K5 | **Tarefa nova `ml.catalogo`** (emenda E23 ao contrato §5.1; a E22 é de produtos-do-ml), uma por conta. A fila roda uma de cada vez (`localConcurrency: 1`). A linha da conta impede pedir de novo enquanto ela está na fila ou rodando, no pedido do Gestor e na semanal. |
| K6 | **Ritmo:** no máximo 1 chamada por segundo por conta, ou 60/min, metade do `DEVOLUCOES_RPM`. A cota do ML é por aplicação (a do Bitbrain), e o catálogo roda uma conta por vez. A varredura das devoluções continua com folga. |
| K7 | **Retomar é recomeçar.** O `scroll_id` vence em 5 min, então a nova tentativa recomeça a busca. Cada busca vai até o fim antes da primeira leitura em lote, para o scroll nunca ficar parado. A gravação é idempotente: o que já foi feito passa sem mudança. |
| K8 | **Gatilhos:** o botão do Gestor **"Importar catálogo do ML"** (extra), em Cadastros › Produtos, e a reimportação semanal (extra), segunda às 4h, só das contas que o Gestor já importou uma vez. |
| K9 | **A situação de cada conta** fica numa tabela pequena (migração **`0032`**, ver §12.1), só com a última execução. Sem histórico. |

## 3. Leituras novas no `ConectorML`
Valem nos modos `api` e `bitbrain`; só o transporte (`ClienteML`) muda.
- **`buscarAnunciosDaConta(status: 'active' | 'paused'): Promise<{ ids: string[]; total: number }>`** esgota o scroll só com buscas, sem nenhuma outra chamada entre as páginas:
  - a 1ª chamada é `GET /users/{seller}/items/search?search_type=scan&limit=100&status=<status>`;
  - as seguintes repetem `search_type` e `status`, com `scroll_id=<último>` codificado e **sem `limit`** (o FAQ do 429 não aceita `limit` com `scroll_id`);
  - termina quando `results` vem vazio ou o `scroll_id` vem nulo. Não para só porque a soma chegou ao `total`: o FAQ pede consumir o scroll até o fim;
  - guarda os ids num `Set`, sem repetir; o `total` é o `paging.total` da 1ª página;
  - trava: no máximo `ceil(total/50) + 2` páginas, porque 50 é o menor tamanho de página da doc. Se passar da trava sem o fim, lança `ErroBuscaSemFim`;
  - o zod lê `results` (ids `MLB…`), `paging.total` e `scroll_id`.
- **`lerAnunciosEmLote(ids: string[]): Promise<{ anuncios: AnuncioJson[]; falhas: number }>`:**
  - tira os ids repetidos antes de chamar (a rota recusa id repetido com 403); mais de 20 ids distintos lança;
  - `GET /items/bulk?ids=<ids>&include_attributes=all&attributes=body.id,body.title,body.status,body.pictures,body.secure_thumbnail,body.attributes,body.variations,body.seller_custom_field`;
  - a resposta é `[{ id, status_code, body }]`; aceita também `code`, do formato antigo;
  - conta em `falhas` todo id pedido que não voltou com `status_code` 200 e corpo válido, comparando pelo `id` do corpo: também o id que a resposta omitiu (revisão de 11/12);
  - o `body` passa pelo esquema do anúncio de produtos-do-ml.
- **Leitura do anúncio das devoluções** (`obterReclamacao`, de produtos-do-ml): passa a ser `/items/{id}?include_attributes=all`, para as variações trazerem o `SELLER_SKU` e o GTIN. É o uso da mudança B do contrato, e só vai para a VPS depois que o Bitbrain publicar o adendo.
- **Erros:** seguem o `ClienteML` de hoje. O 429 espera e tenta de novo; o 401, o 403 e o 404 da rota viram `ErroBitbrain`.

## 4. Do anúncio ao produto
- Uma função pura, `produtosDoAnuncio(anuncio) → { itens: { sku, variacaoId }[]; semSku; invalidos }`.
- Cada item passa pela extração de produtos-do-ml com `(anuncio, variacaoId)` e vai para a gravação. Ela já devolve as listas `criados` e `completados`, e o catálogo conta pelo tamanho delas. Duas mudanças na gravação:
  - a `origem` passa a ser `{ reclamacaoId } | { catalogo: conta }`, e o evento grava a origem certa;
  - ela devolve também `semTitulo`, o SKU novo que ela pula porque o anúncio não tem título. Conta em `erros`.

| Anúncio | Produtos | Contagem |
|---|---|---|
| sem variações, `SELLER_SKU` `FONE-01` | `FONE-01` | criado ou completado |
| 3 variações, 2 com SKU | 2 | +1 sem SKU |
| sem nenhum SKU | 0 | +1 sem SKU |
| `status_code` 404 no lote | 0 | +1 erro |
| SKU novo, anúncio sem título | 0 | +1 erro |

## 5. Tarefa `ml.catalogo`
- **Dados:** `{ conta?: string; pedidaEm?: string }`.
  - Com `conta`, importa essa conta: a `empresa` no modo `bitbrain`, ou `'api'` no modo `api`. O `pedidaEm` vem junto: é o `pedida_em` gravado na linha pelo pedido (ISO).
  - Sem `conta` (a agenda semanal), pede uma importação por conta já importada que continua marcada, pela **mesma função de trava** do pedido do Gestor: conta `NA_FILA` ou `RODANDO` não ganha outra tarefa.
- **Configuração:** 5 tentativas (spec §11), `expiraEmSegundos: 7200` e agenda `0 4 * * 1`.
- **Passos:**
  1. se a linha da conta já for de outro pedido (`pedida_em` diferente do `pedidaEm`), termina sem fazer nada; senão, marca `RODANDO`;
  2. busca todos os ids ativos e depois os pausados, só com buscas (1/s; 10 mil ≈ 100 s), sem ler lotes entre as páginas; grava o `total` (soma dos `paging.total`) quando as buscas terminam;
  3. tira os ids repetidos entre as duas buscas. Se sobrarem menos ids que o `total`, a diferença conta em `erros`;
  4. depois, lê esses ids em lotes de 20; grava cada lote numa transação e atualiza a linha;
  5. marca como `CONCLUIDA`.
- **Toda escrita na linha filtra pelo `pedida_em`.** Assim, a tarefa antiga que o pg-boss devolve depois de o worker cair (até expirar, em 2 h) nunca mexe na linha de um pedido novo.
- **Contadores:**
  - `total` (soma dos `paging.total`), `lidos` (ids lidos nos lotes), `criados`, `completados`, `sem_sku` e `erros`;
  - numa nova tentativa da mesma execução, o `total` volta a nulo e `lidos`, `sem_sku` e `erros` voltam a zero;
  - `criados` e `completados` continuam, porque cada produto só é criado ou completado uma vez.

## 6. Tela (celular primeiro)
- **Em Cadastros › Produtos, só o Gestor vê:** um cartão-link "Catálogo do Mercado Livre", com o resumo da última importação. Ele leva a `/cadastros/produtos/catalogo-ml`.
- **A página tem:**
  - o título (`h1`) "Catálogo do Mercado Livre";
  - uma linha de explicação: "Cadastra os produtos dos anúncios ativos e pausados das contas marcadas, com título, EAN e foto. Não muda o que já foi preenchido.";
  - o botão **"Importar catálogo do ML"**, de 56 px e largura total no celular;
  - um cartão por conta (`article` com o nome da conta), com:
    - **situação:** "Ainda não importado", "Na fila", "Importando: buscando os anúncios" (sem `total` ainda), "Importando: 340 de 1.200 anúncios", "Concluída em 19/11 às 14:32" ou "Erro: …";
    - **resultado:** "12 criados · 3 completados · 2 sem SKU · 0 erros".
  - **Singular e plural:** "1 criado", "1 completado", "1 erro", "de 1 anúncio" e "para 1 conta"; com outro número, o plural. "sem SKU" não muda.
- **Enquanto alguma conta está na fila ou rodando,** a página se atualiza sozinha a cada 5 s. Usa o `AtualizarEnquantoProcessa`, com um texto próprio.
- **Mensagens ao pedir (`role="status"`):**
  - "Importação pedida para 1 conta." ou "Importação pedida para N contas.";
  - se todas já estavam rodando: "Já tem importação em andamento.";
  - sem conta marcada: "Nenhuma conta marcada. Marque em Configurações › Mercado Livre.", com o link.
- **Conta parada:** "Importando" sem avançar há mais de 30 min (o worker caiu) aparece como "Erro: A importação parou. Toque em Importar de novo.", e o botão volta a valer para essa conta. "Na fila" não é parada (a fila roda uma conta por vez): só passa a parada depois de 6 horas esperando (`NA_FILA_PARADA_APOS_MS`; revisão de 11/12). Se a tarefa antiga voltar depois, ela termina sem fazer nada (§5, passo 1).
- **Histórico:** o evento `ml_catalogo_pedido` (entidade `catalogo_ml`, id = conta) guarda quem pediu.

## 7. Erros
| Situação | O que acontece | Mensagem na conta |
|---|---|---|
| 403 da rota (`caminho não permitido`) | para, sem nova tentativa | "A rota do Bitbrain recusou a leitura do catálogo (adendo não publicado ou pedido fora do contrato)." |
| 404 da rota (empresa sem conta) | para; a conta fica indisponível (D21) | a do `ErroBitbrain` |
| 401 da rota | para | "Bitbrain recusou: confira o BITBRAIN_TOKEN (HTTP 401)." |
| 403 ou 404 do ML na busca | para | "O Mercado Livre recusou a lista de anúncios desta conta (HTTP n)." |
| a busca passa da trava sem chegar ao fim | para, sem nova tentativa | "A lista de anúncios do ML não terminou." |
| 429 | o cliente espera (até 60 s, 3 vezes); se continuar, a tarefa tenta de novo | — |
| 5xx, rede ou scroll vencido | tenta de novo, até 5 vezes; na última, `ERRO` e vai para Falhas | "O Mercado Livre não respondeu. Tente de novo mais tarde." |
| resposta fora do formato | para | "O Mercado Livre respondeu fora do formato esperado." |
| a busca termina com menos ids que o `total` | segue até `CONCLUIDA`; a diferença conta em `erros` | — |
| anúncio diferente de 200 no lote | segue e conta em `erros` | — |

- Uma conta que falha não para as outras, porque cada conta é uma tarefa.
- Os logs seguem a regra de hoje: conta, caminho sem a query e código. Num 403 da rota, também o tamanho do caminho com a query, sem os valores, para separar o adendo que falta de um pedido fora do contrato.

## 8. Modo `api` (`ML_CONECTOR=api`)
- Usa o `obterConectorML(db)` da conta `ATIVA`: as mesmas chamadas, direto no ML, com o token renovado como hoje e o mesmo ritmo.
- A tela mostra um cartão só, "Conta do Mercado Livre". Sem conta `ATIVA`, o cartão-link não aparece.

## 9. Falsos e testes
- **ML falso:** `tests/fixtures/ml-falso/catalogo.json`, do vendedor `123456789` (a Loja Falsa 1), com 5 anúncios `MLB8…`:
  - um com SKU e GTIN;
  - um com 2 variações, cada uma com SKU;
  - um sem SKU;
  - um pausado, só com `seller_custom_field`;
  - um que o lote devolve com 404.
  - A busca anda de 2 em 2, para exercitar o scroll, e o `scroll_id` tem `=` e `:`.
  - O `/items/{id}` aceita `?include_attributes=all`.
- **Bitbrain falso:**
  - a lista fechada com o 13, o 14 e o `include_attributes=all` no 8, igual ao contrato;
  - a `loja-falsa-2` responde 403 no 13 e no 14, como a rota antes do adendo;
  - o envio passa a manter `logistic`.
- **Unidade:** as leituras novas (com a trava e os ids repetidos), `produtosDoAnuncio`, os falsos e o ritmo.
- **Integração:**
  - importar a Loja Falsa 1;
  - produto existente só completado;
  - rodar de novo sem mudar nada;
  - a Loja Falsa 2 com a mensagem da rota;
  - 5xx com nova tentativa;
  - a busca sem fim (trava) dá `ERRO`;
  - pedir duas vezes;
  - a tarefa antiga não mexe no pedido novo;
  - a semanal;
  - o modo `api`.
- **e2e:**
  - o Gestor importa e vê as duas contas;
  - o produto novo aparece com a foto;
  - o Fiscal não vê o botão;
  - nos projetos `computador` e `celular`, nos dois modos.

## 10. Suposições (conferir na conferência ao vivo do Bitbrain ou na 1ª importação real)
- **S1.** As páginas seguintes vão sem `limit` (o FAQ do 429 não aceita `limit` com `scroll_id`) e trazem 100, como a 1ª, ou 50, o padrão. A trava conta com 50, então os dois casos funcionam. A conferência (a) diz quantos ids vêm na 2ª página.
- **S2.** O `/items/bulk` aceita `include_attributes=all` (a doc só o mostra no `/items/{id}`) e traz `variations[].attributes` (`SELLER_SKU`, `GTIN`) e o `seller_custom_field`. Se o `attributes=` cortar os atributos das variações, tiramos o `attributes=`, porque a rota aceita sem ele. A extração de produtos-do-ml já procura o código de barras em `GTIN` e `EAN`; se a (b) mostrar outro id (ex.: `UPC`), acrescentamos lá.
- **S3.** O `status` vale na busca `scan`, também nas páginas seguintes, que o repetem. A (b) conta quantos vêm `active`.
- **S4.** O volume é de alguns milhares de anúncios por conta: cerca de 3 min para 3.000 anúncios. A (a) traz o maior total. Só acima de ~25 mil por status a busca passaria de 5 min, se o prazo do scroll contar da criação.
- **S5.** O `/items/bulk` aceita 20 ids por chamada (a doc só dá o máximo do endpoint antigo). Se recusar, o lote diminui só do nosso lado; a rota aceita de 1 a 20.

## 11. Fora deste passo
- Anúncios encerrados, estoque, preço, atualizar a descrição e o fornecedor.
- Magalu e Shopee.
- **Notificações `items` do ML.** A doc diz que a busca não substitui essas notificações. Ficam para depois, se a reimportação semanal não bastar.

## 12. Por empresa (11/12) (extra)
Pedido do dono (11/12): "importar para Cadastros › Produtos todos os produtos das contas do ML e separar por empresa". Tamanho esperado em produção (anúncios do ML: total / ativos / SKUs diferentes): Megadino 8.479 / 2.588 / 2.111; IDM Shop 5.709 / 1.067 / 1.973; General 5.590 / 383 / 2.139; Biociclo 1.646 / 213 / 553; HOW 21 / 9 / 13. Só ativos e pausados: de poucos minutos a uns 15 por conta, a 60 chamadas por minuto.

### 12.1 O que existe hoje no código (conferido em 11/12)
- `produtos` (`src/db/schema/catalogo.ts`) é **global**: não tem `empresa_id`, o SKU é único no sistema todo, o campo do texto é `descricao` (não há `nome`) e **não há campo de origem** (se veio do ML ou de mão). Já tem `foto_url` e `ml_item_id` (migração `0015`). Quem enxerga o cadastro é quem tem `gerir_catalogo` (Fiscal e Gestor, que acessam **todas** as empresas). Por isso o teste de arquitetura do escopo (`escopo.arquitetura.test.ts`) não cobre `produtos`, e a tabela nova de ligação também não entra na lista dele. O escopo é respeitado do mesmo jeito: a tela só lista as empresas de `empresasDoUsuario`.
- A gravação (`cadastrarProdutosDosAnuncios`, `src/modules/mercado-livre/produtos-anuncio.ts`) cria o produto do SKU que falta e, no que já existe, só completa `foto_url`, `ean` e `ml_item_id` vazios. Nunca mexe em descrição, fornecedor, NCM, custo e unidade. O EAN só entra se nenhum outro produto o tiver (`eanLivre`, comparando sem zeros à esquerda). Cada criação ou complemento grava um evento no histórico do produto. No fim, liga a `produto_esperado_id` os itens de devolução sem produto e sem leitura, com o mesmo SKU.
- A extração (`produtoDoAnuncio(anuncio, variacaoId)`, `gtinDoAnuncio`, tipo `ProdutoDoAnuncioML`) está em `mapeamento.ts`/`tipos.ts` do conector. O esquema `esquemaAnuncio` **ainda não lê `status` nem `seller_custom_field`**; as variações só trazem `attributes` com `include_attributes=all`.
- A empresa de uma conta: `empresaDaConta(tx, conta)` (`src/modules/empresas/contas.ts`) acha ou cria a empresa de `empresas.conta_bitbrain = conta`; sem conta (modo `api`) devolve o balde "A classificar".
- O conector: `criarConectorML(db, { conta })` (`fabrica-conector.ts`) devolve o `ConectorML` já com o transporte certo da conta (Bitbrain ou direto no ML). A importação **nunca** monta o cliente do Bitbrain sozinha.
- Só o transporte do Bitbrain corta a query do caminho nos erros (`semQuery`); o cliente direto (`cliente.ts`) guarda o caminho **com** a query em `ErroML.caminho` e na mensagem, e o `logErroML` o imprime. Na busca scan, a query tem o `scroll_id`, e no lote, os ids. Por isso as leituras novas reescrevem o erro sem a query (§12.8).
- Fila: cada tarefa tem a sua fila no pg-boss, com `localConcurrency: 1`. `ml.catalogo` roda uma conta por vez e **não segura** a `ml.varredura` nem as outras. A `CONFIG_TAREFAS` guarda `expiraEmSegundos` (a transcodificação usa 3.600).

### 12.2 Modelo: um produto por SKU, uma ligação por empresa
`produtos` não muda de forma e continua com um produto por SKU. Nasce a tabela **`produto_anuncio`** (migração **0032**, só acrescenta), uma linha por (empresa, anúncio, variação):

| Coluna | Tipo | Regra |
|---|---|---|
| `id` | uuid, PK | `defaultRandom` |
| `produto_id` | uuid, não nulo | FK `produtos.id`, `on delete cascade` |
| `empresa_id` | uuid, não nulo | FK `empresas.id`, `on delete restrict` (a empresa nunca é apagada) |
| `ml_item_id` | texto, não nulo | `MLB…` |
| `variacao_id` | texto, não nulo, padrão `''` | `''` = anúncio sem variações (assim a chave única não depende de nulo) |
| `status_ml` | texto, não nulo | `CHECK in ('active', 'paused')`: o último status que a leitura viu |
| `lido_em` | timestamptz, não nulo | a última leitura em que o anúncio apareceu |
| `ausente_desde` | timestamptz, nulo | preenchido quando uma leitura completa não o viu mais (§12.4); volta a nulo se reaparecer |
| `criado_em` | timestamptz, não nulo | `defaultNow` |

Índices: **único** `(empresa_id, ml_item_id, variacao_id)` (é a chave do pedido, e também serve de índice por empresa); `(produto_id)` (a lista de Produtos e o filtro por empresa). Um índice por `(empresa_id, ausente_desde)` não é preciso: a marcação de ausentes lê pelo prefixo do único. Nada de `unique(produto_id, empresa_id)`: a mesma empresa pode ter dois anúncios do mesmo SKU (ex.: anúncio clássico e premium) e a tela mostra uma empresa só uma vez.

- **Mesmo SKU em duas empresas:** um `produtos` só e duas linhas em `produto_anuncio`, uma por empresa.
- **Título e dados do produto:** valem os do produto. Quem criou primeiro dá o título, a foto e o EAN. As leituras seguintes, de qualquer empresa, **nunca mudam a `descricao`** (§12.5).
- **`produtos.ml_item_id` continua como hoje:** só é preenchido se estiver vazio e guarda **um** anúncio (o primeiro visto). Quem já lê esse campo (a ficha do produto, a E22) não muda. A lista completa e por empresa vive em `produto_anuncio`.
- Se o SKU de um anúncio mudar no ML, a leitura seguinte **move a ligação** para o produto do SKU novo (`on conflict … do update set produto_id`). O produto antigo fica como estava.
- A ligação é gravada para **todo** SKU lido, tenha o produto sido criado agora, já existisse ou não precisasse de nenhum complemento.

### 12.3 Anúncio sem SKU
Sem `SELLER_SKU` na variação nem no anúncio (e sem `seller_custom_field`), **não cria produto nem ligação**: só soma em `sem_sku`. O resumo mostra "N anúncios sem SKU" (singular: "1 anúncio sem SKU"). O contador é por anúncio ou variação sem SKU, como na §4. Os ids desses anúncios **não são guardados** (nem em log). Se o dono quiser a lista para corrigir no ML, é outra tela (dúvida D1).

### 12.4 Anúncio que sumiu, fechou ou trocou de status
- **Não se apaga a ligação.** O produto é do cadastro do dono; o anúncio é só uma informação sobre onde ele está à venda, e uma ligação apagada perderia o "já esteve aqui".
- **Pausado:** continua ligado; só `status_ml` vira `paused` (e volta a `active`). A tela mostra o chip da empresa com "pausado".
- **Sumiu ou fechou:** só se sabe por ausência (não lemos os encerrados; K2). Ao **fim de uma leitura completa**, as ligações da empresa com `lido_em` anterior ao início daquela leitura e ainda sem `ausente_desde` ganham `ausente_desde = agora`. "Completa" quer dizer: as duas buscas terminaram no fim do scroll, o número de ids é pelo menos o `total` e **nenhum** lote teve falha. Leitura incompleta (qualquer erro, ids a menos, lote com 404) **não marca nada**, para um erro do ML não "fechar" o catálogo.
- **Reapareceu:** a ligação volta a `ausente_desde = null`.
- **Na tela:** a ligação ausente não aparece como chip e não entra no filtro "Empresa". O produto continua na lista (só some da empresa). O resumo da importação mostra "N sumiram" (extra).

### 12.5 Título e edição à mão
`produtos` não tem campo de origem, e a E22 já resolve a regra: o texto de `descricao` só é escrito **na criação**. O catálogo segue a mesma regra, sem coluna nova: criou, fica; existe, não mexe. Isso vale tanto para o que o Gestor editou na mão quanto para o título que veio de outra empresa. O custo é que um título mudado depois no ML não chega ao produto. Se o dono quiser que o título acompanhe o ML enquanto ninguém o editou, precisa de uma coluna de origem da descrição (`ML` ou `MANUAL`, marcada na edição) na mesma migração: está em D2 e **não** entra na 0032 sem a resposta.

### 12.6 Quais contas e qual empresa
- **Contas:** as de `contasParaVarrer` (marcadas em Configurações › Mercado Livre em `recebe_devolucoes`, e `disponivel` ou com conexão direta), como na §5; no modo `api`, a conta `ATIVA` (conta `'api'`). A conta HOW (21 anúncios) segue a marcação como as outras (dúvida D3).
- **Empresa:** `empresaDaConta(db, conta)`; no modo `api`, o balde "A classificar".
- **Transporte:** `criarConectorML(db, { conta })`, a fábrica. A conta com conexão direta é lida pelo ML com o token dela; as outras, pela rota do Bitbrain (caminhos 13 e 14, ver o contrato). No transporte direto não há a lista fechada de caminhos, mas valem as **mesmas regras**: scan esgotado sem outra chamada no meio, sem `limit` com `scroll_id`, ritmo de no máximo 60 por minuto e nada de `scroll_id` nem ids em log.

### 12.7 Tela
- **Cadastros › Produtos** (Fiscal e Gestor), por cima da busca atual:
  - **Filtro "Empresa":** uma linha de botões em chip, "Todas" e uma por empresa de `empresasDoUsuario` que tenha anúncio (o balde só aparece se tiver). Fica em `?empresa=<id>` e mantém a busca; a página volta para a 1ª. Alvo de toque de 44 px, quebra de linha no celular, sem rolagem lateral, `aria-current` no escolhido. Empresa de `?empresa=` que não é do usuário é ignorada (volta a "Todas").
  - **Em cada produto:** uma linha de chips com o nome das empresas onde ele está anunciado (só ligações sem `ausente_desde`), e "· pausado" quando o único anúncio da empresa está pausado. Produto sem ligação (cadastrado à mão) não mostra linha.
  - O total passa a respeitar o filtro: "N produtos" e a paginação.
- **Botão "Importar catálogo do ML"** (só Gestor), na página `/cadastros/produtos/catalogo-ml` (§6), com um cartão-link em Produtos. O cartão de cada conta mostra o andamento e, no fim, o resumo: "{n} novos · {n} atualizados · {n} sem SKU · {n} erros" (e "· {n} sumiram" se houver). Textos fixos e singular/plural no plano. Botões preenchidos usam `BOTAO_PRIMARIO` de `src/components/estilos.ts`.
- **"novos"** = produtos criados nesta importação; **"atualizados"** = produtos que já existiam e ganharam foto, EAN ou anúncio (a mesma contagem de `completados`). As ligações novas ou renovadas não entram nesses números, mas o cartão mostra "{n} anúncios ligados à empresa" (extra).

### 12.8 O que muda no resto do desenho
- **Gravação (§4):** além de `origem: { reclamacaoId } | { catalogo: conta }` e `semTitulo`, ela passa a devolver `ids` (SKU → produto) dos produtos tocados (criados, completados e inalterados), para o gravador de ligações. Cada anúncio lido vira, para cada SKU, uma ligação. Uma função nova, `gravarLigacoesDoCatalogo`, faz o `insert … on conflict do update` das ligações do lote na **mesma transação** da gravação dos produtos.
- **Marcar ausentes:** função própria, chamada uma vez no fim da importação completa (§12.4), numa transação.
- **Erros do transporte direto:** `buscarAnunciosDaConta` e `lerAnunciosEmLote` pegam o `ErroML`, tiram a query de `caminho` e da mensagem e relançam um `ErroML` igual (mesmo `status`, `empresa` e corpo não enumerável). O teste fixa que nenhum `scroll_id` nem id aparece em `message`, `caminho` nem no JSON do log.
- **Tarefa (§5):** os passos não mudam, só o 5º: antes de `CONCLUIDA`, marca os ausentes se a leitura foi completa, e grava `ausentes` (extra) e `vinculos` na linha da conta. `iniciada_em` é regravada a cada tentativa e é o corte do `lido_em`.
- **Ritmo e prazo:** o ritmo de 1 chamada por segundo vale por conta (a fila já roda uma de cada vez). Pior caso estimado de uma conta: ~5.000 ids = 50 páginas de busca + 250 lotes = 300 chamadas = ~5 min, muito abaixo dos 7.200 s de `expiraEmSegundos`; o limite real é o scroll de 5 min, e a busca termina antes de qualquer leitura em lote (K7).
- **EAN repetido (importante para a conferência):**
  - A importação **não cria** dois produtos com o mesmo EAN: `eanLivre` compara, sem zeros à esquerda, dentro da transação do lote; o segundo SKU com o mesmo GTIN entra com `ean` nulo. Não há índice único no banco (`produtos_ean_idx` é comum), então a planilha e o cadastro à mão podem repetir EAN, e uma corrida com a sincronização das devoluções era possível. Desde a revisão de 11/12, `cadastrarProdutosDosAnuncios` pede uma trava por EAN (`pg_advisory_xact_lock`, sem zeros à esquerda, em ordem) antes de procurar o dono, e a procura usa o índice `produtos_ean_sem_zeros_idx` (migração 0033).
  - **Leitura por EAN com repetição, hoje** (`codigo-lido.ts`, `acharPorEan`): traz até 5 produtos com o mesmo EAN ordenados por SKU; se o produto esperado do item está entre eles, ele vence; senão, vale o primeiro por SKU, que não é o esperado, e a conferência marca divergente. A regra da conferência (o código precisa ser do produto esperado) **não muda**.
  - **Risco novo:** variações e kits muitas vezes usam o mesmo GTIN. O primeiro SKU lido leva o EAN e os outros ficam sem; ler o EAN do SKU B, esperado, acharia o A (divergente), até a pessoa bipar pelo SKU. Mitigação possível, para o dono decidir (D4): não gravar o EAN quando o mesmo GTIN aparece em mais de um SKU da mesma conta, o que pede dois passos (ler tudo e só então gravar).
  - **Efeito colateral bom:** a gravação liga `produto_esperado_id` aos itens de devolução abertos que tenham o SKU e ainda não foram lidos; com milhares de produtos, muitos itens antigos passam a ter produto esperado (e a foto e o EAN na conferência).

## 13. Decisões tomadas e dúvidas do dono (11/12)
**Decisões (D = decisão tomada; muda se o dono disser outra coisa):**
1. Tabela `produto_anuncio`, chave única `(empresa, anúncio, variação)`, variação vazia = `''`; migração **0032**, que também cria `importacoes_catalogo_ml` e os dois enums.
2. Anúncio que some **não é apagado**: marca-se `ausente_desde`, só depois de leitura completa; pausado só muda `status_ml`.
3. `descricao` do produto **nunca** é atualizada pelo catálogo (sem coluna de origem). Quem cria dá o título.
4. Anúncio sem SKU: só conta; sem produto, sem ligação, sem guardar o id.
5. Contas importadas: as marcadas (`contasParaVarrer`); modo `api` usa a conta ativa e o balde "A classificar".
6. Leitura sempre pela fábrica `criarConectorML(db, { conta })`; erro das leituras novas sai sem a query.
7. Filtro "Empresa" em chips e linha de empresas em cada produto, só com as empresas do usuário; o cartão de importação fica em página própria, só do Gestor.
8. Um evento de histórico por produto criado ou completado (como na E22) e um por pedido de importação; sem evento por ligação.
9. A semanal (segunda, 4h) só reimporta contas já importadas uma vez e ainda marcadas.
10. Sem endereço do Bitbrain novo: a rota já aceita os caminhos 13 e 14, `include_attributes=all` e 2.000 caracteres (conferido pelo dono em 11/12). O `obterReclamacao` passa a mandar `include_attributes=all` (mudança B do contrato) na Tarefa 3.
11. **Revisão do ramo (11/12):** id omitido pelo `/items/bulk` conta como falha (leitura incompleta, nada marcado como sumido); "Na fila" só vira parada depois de 6 h, "Importando" depois de 30 min sem avançar; trava por EAN antes da procura do dono; índice de expressão `ltrim(ean, '0')` na migração **0033** (só aditiva); `sem_ean_repetido` conta SKUs por execução, não por lote.

**Dúvidas só do dono:**
- **D1.** Quer a lista dos anúncios sem SKU (id e título, para corrigir no ML)? Hoje só a contagem.
- **D2.** O título do produto deve acompanhar o do ML enquanto ninguém o editou? (Exige coluna `descricao_origem`; hoje nunca muda depois de criado.)
- **D3.** Importar só as contas marcadas em Configurações (como hoje), ou todas as contas disponíveis, mesmo as que não recebem devoluções (ex.: HOW)?
- **D4.** GTIN repetido entre SKUs (variações, kits): manter "o primeiro SKU lido fica com o EAN" ou não gravar EAN ambíguo? A segunda opção deixa a conferência por EAN sem achar o produto e obriga o SKU.
- **D5.** Anúncio ausente: tudo bem só esconder o chip da empresa, ou quer um aviso na ficha do produto ("não está mais anunciado na empresa X")?

**Respostas às dúvidas (decisão do controlador em 11/12, a confirmar com o dono):**
- **D1:** só a contagem "N anúncios sem SKU" no resumo; sem lista e sem guardar ids.
- **D2:** o título não acompanha o ML; vale a regra de hoje (descrição só na criação). Sem coluna nova.
- **D3:** só as contas marcadas em "recebe devoluções" (`contasParaVarrer`).
- **D4:** vale o `eanLivre` de hoje (o primeiro SKU lido fica com o EAN; o seguinte entra sem EAN); a E22 não muda. O resumo ganha o contador `sem_ean_repetido` e mostra "{n} produtos sem EAN por código repetido" (extra), para o dono ver o tamanho do caso.
- **D5:** o anúncio ausente só tira o chip da empresa; sem aviso na ficha.

**EAN repetido: registro e regra em aberto (11/12).** A regra do `eanLivre` fica como está, **sem mudar a E22, a conferência nem a leitura por EAN**: o primeiro SKU lido fica com o EAN e o seguinte entra sem EAN. O que mudou é que o conflito deixou de ser silencioso. Cada SKU que ficou sem EAN porque o GTIN já era de outro vira uma linha em `ean_repetido_catalogo` (empresa, SKU sem EAN, SKU dono do EAN, EAN, título curto de cada um; única por empresa + SKU + SKU dono + EAN, então reimportar só renova `visto_em`). Escolhi uma **tabela** (migração 0032) e não uma coluna jsonb na importação porque a deduplicação entre importações e entre contas é natural na chave única, a gravação não precisa de teto e a tela lê com teto (50 linhas, "e mais N"). A página de importação (só Gestor) mostra "{n} produtos sem EAN por código repetido" em cada conta e a lista recolhível "Ver os códigos repetidos". Sem dado de cliente. **A regra de como tratar kit na conferência (kit com EAN do kit, da unidade ou nenhum) fica em aberto até o dono ver a lista da primeira importação real.**

**Implementação (etapa B, 11/12):** `src/modules/catalogo/anuncios-empresa.ts` (ligações, ausentes, EAN repetido, chips), `src/modules/mercado-livre/catalogo.ts` (pedir, importar, semanal), `catalogo-dominio.ts` (função pura e ritmo), `catalogo-texto.ts` (textos fixos), tela em `src/app/(app)/cadastros/produtos/catalogo-ml/`, filtro em `produtos/FiltroEmpresa.tsx`. O Bitbrain falso ganhou `EMPRESA_FALSA_SEM_CATALOGO` fora do `/empresas` (sem mexer em `EMPRESAS_FALSAS`); o catálogo falso tem anúncios nas duas lojas de sempre (`tests/fixtures/ml-falso/catalogo.json`).
