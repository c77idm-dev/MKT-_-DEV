# Investigação: puxar as Retiradas do Full do Mercado Livre (como as devoluções)

Data: 07/12/2026. Só investigação e pedido de rota: nenhum código mudou.

**Por que existe:** decisão do usuário de 07/12 (ver `docs/superpowers/andamento.md`): depois de publicar a E35, investigar se a Retirada do Full pode chegar sozinha do ML, como as devoluções, para que "a retirada nasça com os produtos esperados e o Operador só confirme". A spec da retirada já previa isso para depois: "Tentar reconhecer sozinho que a etiqueta é de retirada do Full e trazer os itens esperados para conferir contra o que chegou" (`docs/superpowers/specs/2026-11-16-retirada-full-design.md`, seção "Depois, com a conta do ML ligada"). Os detalhes de como fazer (tabelas, tarefas, telas) não estão em nenhuma spec, por isso vêm marcados como **(extra)**.

**Regra seguida:** só o que está na documentação oficial do ML. O que não está vem escrito como "não encontrado na documentação" e entra nas perguntas para testar com conta real (seção 7).

---

## 1. Resumo

- **Dá para fazer, em parte.** A API do ML mostra, por produto do Full (`inventory_id`), as **operações de estoque** de retirada: reserva, cancelamento, saída física, abandono e descarte, com data e quantidade. Com isso o sistema sabe **o que vai voltar**, de quais produtos e em que quantidade.
- **O que falta na API:** não há recurso documentado para o **pedido de retirada** em si (o "Retirar produtos" do painel do ML): nem lista, nem número do pedido, nem situação (pedida, pronta, despachada, entregue), nem endereço, nem rastreio. O ML diz que **criar** uma retirada só é possível pelo site ("Currently, no API endpoint exists for this operation").
- **Consequência:** a "retirada esperada" precisa ser **montada pelo sistema**, juntando as operações de reserva que aconteceram juntas. Juntar pelo número do pedido só será possível se o teste com conta real mostrar que as operações trazem esse número (`external_references`), o que a documentação não mostra.
- **Desenho mais provável (extra):** a cada 1 hora, por conta, ler as operações `WITHDRAWAL_*` dos produtos do Full dos últimos dias, agrupar as reservas em "previsões de retirada", e quando o pacote chegar o Operador escolhe a previsão (ou ela é achada pelo rastreio, se o teste confirmar que existe) e confere **esperado × chegou**.
- **Pelo Bitbrain:** pedir mais 5 caminhos na lista fechada da rota que já existe (seção 8). As respostas não têm dado de pessoa.

---

## 2. O que a API oferece (com fontes)

Fontes consultadas em 07/12/2026:

| # | Página | Atualizada em |
|---|---|---|
| F1 | [Envios Fulfillment (pt-BR)](https://developers.mercadolivre.com.br/pt_br/envios-fulfillment) | 05/10/2026 |
| F2 | [Envíos Fulfillment (es-AR)](https://developers.mercadolibre.com.ar/es_ar/envios-fulfillment) | 05/10/2026 |
| F3 | [Fulfillment (en)](https://developers.mercadolibre.com.ar/en_us/fulfillment) | (sem data visível) |
| F4 | [Fulfillment stock, Global Selling](https://global-selling.mercadolibre.com/devsite/fulfillment-stock-gs) (México e Chile, venda internacional; caminhos com prefixo `/marketplace`) | 05/10/2026 |
| F5 | [Notificações (pt-BR)](https://developers.mercadolivre.com.br/pt_br/produto-receba-notificacoes) | 03/11/2026 |
| F6 | [Busca de itens (pt-BR)](https://developers.mercadolivre.com.br/pt_br/itens-e-buscas) | 31/08/2026 |
| F7 | [Planejamento de reposição para Fulfillment (pt-BR)](https://developers.mercadolivre.com.br/pt_br/planejamento-de-reposicao-para-fulfilment) | 11/11/2026 |
| F8 | [Permissões funcionais (pt-BR)](https://developers.mercadolivre.com.br/pt_br/permissoes-funcionais) | 21/11/2025 |
| F9 | [Rate limit / Erro 429 (pt-BR)](https://developers.mercadolivre.com.br/pt_br/rate-limit-erro-429) | 05/05/2026 |
| F10 | [Clearance, Global Selling](https://global-selling.mercadolibre.com/devsite/clearance) | 06/04/2026 |
| F11 | [Ajuda do ML: Como retirar produtos do Full](https://www.mercadolivre.com.br/ajuda/15999) | (sem data visível) |

**Observação sobre F4:** é a documentação do Global Selling (vendedor internacional no México e no Chile), com caminhos `/marketplace/...`. Ela é mais detalhada que a do Brasil (diz o que é obrigatório), mas **não é a mesma API**. Aqui ela serve só como indício; o que vale para o Brasil é F1.

### 2.1 O `inventory_id` (o código do produto dentro do Full)
- "Para consultar o estoque e as operações do item no fulfillment, você deve primeiro obter o inventory_id [...] através do recurso /items." (F1)
- `GET /items/{item_id}` traz o campo `inventory_id` (ex.: `"inventory_id": "LCQI05831"`). (F1)
- "Quando o item possui variações, terá uma identificação de inventory_id por variação." (F1) O exemplo do F4 mostra `variations[].inventory_id`.
- Se o `/items/{id}` **sem** `include_attributes=all` traz o `inventory_id` de cada variação: **não encontrado na documentação** (o exemplo do F1 é de um anúncio sem variação).

### 2.2 Estoque atual de um produto no Full
`GET /inventories/{inventory_id}/stock/fulfillment` (F1)
- Campos: `inventory_id`, `total`, `available_quantity`, `not_available_quantity`, `not_available_detail[].{status, quantity}`, `external_references[].{type, id, variation_id}` (o `id` é o anúncio `MLB...`).
- Situações não disponíveis: `damaged`, `lost`, **`withdrawal`** ("total de itens reservados para retirada"), `internal_process`, `transfer`, `noFiscalCoverage` / `no_fiscal_coverage`, `not_supported`. (F1; o exemplo escreve `damage` e `noFiscalCoverage`, o texto escreve `damaged` e `no_fiscal_coverage`.)
- `?include_attributes=conditions` detalha `damaged` e `not_supported` (ex.: `arrived_damaged`, `damaged_in_full`). (F1)
- Um produto por chamada. Consulta de vários `inventory_id` de uma vez: **não encontrado na documentação**.
- Erros: 400, 401, 403 (`User ... cannot access to seller_product ...`), 404 (`seller_product_not_found`), 429, 500. (F1)

### 2.3 Operações de estoque (o que interessa para a retirada)
`GET /stock/fulfillment/operations/search` (F1, F2, F3)

**Parâmetros** (F1):

| Parâmetro | O que é | Obrigatório? |
|---|---|---|
| `seller_id` | o vendedor | **sim** (erro 400 "The field 'seller_id' is required") |
| `inventory_id` | "listagem de identificadores separados por vírgula" | F1 não diz. F4 (Global Selling) diz **sim**. Ver 2.5. |
| `date_from` | início, `AAAA-MM-DD` | F1 se contradiz: o texto diz "não é obrigatório, mas se não colocar retorna os últimos 15 dias", e a tabela de erros traz "The field date_from and date_to are required". F4 diz **sim**. **Mandar sempre.** |
| `date_to` | fim, `AAAA-MM-DD` | idem. F4: "a consulta devolve até o dia −1" (o próprio `date_to` não entra). |
| `type` | tipo da operação | não. Valor inválido dá 400 "The field 'type' has an invalid value". |
| `external_references.shipment_id` | o envio ao comprador | não |
| `limit` | registros por página | não; padrão e máximo 1000 |
| `scroll` | cursor da próxima página | não |
| `sort` | campo e ordem | não |

**Limites** (F1):
- Intervalo máximo de **60 dias** por consulta ("Date range can't be greater than '60' days").
- Só há informação dos **últimos 12 meses**.
- Paginação por `scroll`: vem na resposta, **expira em 5 minutos**, e `scroll = null` quer dizer que acabou. Sem `offset`.

**Resposta** (F1): `paging.{total, scroll}` e `results[]` com:
- `id`: o número da operação;
- `seller_id`, `inventory_id`;
- `date_created`: data e hora em UTC;
- `type`: o tipo (no exemplo, em maiúsculas: `ADJUSTMENT`, `SALE_CONFIRMATION`, `INBOUND_RECEPTION`);
- `detail`: a **variação** causada pela operação (`available_quantity`, `not_available_quantity`, `not_available_detail[].{status, quantity}`), por exemplo `available_quantity: -5` e `lost: 5`;
- `result`: como ficou o estoque depois (`total`, `available_quantity`, `not_available_quantity`, `not_available_detail`);
- `external_references[].{type, value}`: "referências às entidades que geram a operação". Tipos documentados: `shipment_id` (envio ao comprador, nas vendas) e `inbound_id` (no exemplo de `INBOUND_RECEPTION`). **Que referência vem numa operação de retirada: não encontrado na documentação.**

**Uma operação pelo número:** `GET /stock/fulfillment/operations/{operation_id}`, com os mesmos campos. (F1) O F4 pede também `seller_id` na query.

### 2.4 Os tipos de operação (lista completa do F1)
O F1 escreve os tipos em minúsculas; os exemplos de resposta e de filtro usam maiúsculas (`type=SALE_CONFIRMATION`).

| Grupo | Tipo | O que o ML diz (F1, pt-BR) |
|---|---|---|
| Inbound | `inbound_reception` | novo estoque disponível ao fim da entrada (pode ter unidades que chegaram danificadas ou sem cobertura fiscal) |
| | `fiscal_coverage_ajustment` | ajuste de cobertura tributária (só Brasil) |
| Outbound | `sale_confirmation` | confirma a reserva de unidades para venda |
| | `sale_cancelation` | cancela a reserva para venda |
| | `sale_delivery_cancelation` | venda não entregue, volta ao depósito |
| | `sale_return` | devolução de venda pelo comprador |
| **Withdrawal** ("Este é o pedido de retirada do vendedor") | **`withdrawal_reservation`** | "unidades de reserva para retirada de estoque" |
| | **`withdrawal_cancelation`** | "cancelamento total ou parcial da reserva de retirada" |
| | **`withdrawal_delivery`** | "o vendedor remove fisicamente as unidades reservadas" |
| | **`withdrawal_removal`** | "remoção do estoque por abandono de retirada" |
| | **`withdrawal_discarded`** | "retirada de estoque solicitada pelo vendedor" (no F2: "remoción de stock solicitado por el seller"; no F3: "stock removal requested by the seller"). Pelo F11, é o **descarte** pedido pelo vendedor: não volta para a empresa. O F4 não tem este tipo. |
| Transfer (interno do ML) | `transfer_reservation`, `transfer_ajustment`, `transfer_delivery` | transferência entre depósitos ("ou retirada multiwarehouse") |
| Quarantine (interno) | `quarantine_reservation`, `quarantine_restock`, `lost_refund`, `damaged_removal`, `disposed_tained`, `disposed_expired` | qualidade, perdidos, danificados, descartes do ML |
| Removal QA (interno) | `removal_reservation`, `removal_completion`, `stranded_disposal_removal` | saídas decididas pelo ML (qualidade ruim, falta de giro) |
| Ajustes | `ajustement`, `identification_problem_remove`, `identification_problem_add` | ajustes internos e reidentificação de SKU |

Não documentado:
- se o filtro `type` aceita **vários valores** de uma vez (ex.: `type=WITHDRAWAL_RESERVATION,WITHDRAWAL_DELIVERY`);
- se aceita minúsculas;
- o formato do `detail` numa operação de retirada (o esperado é `available_quantity` negativo e `withdrawal` positivo na reserva, mas não há exemplo).

### 2.5 `inventory_id` é obrigatório na busca de operações?
- **F1 (Brasil):** o texto fala sempre "para um determinado inventory_id", e a tabela de erros não tem um erro de "inventory_id obrigatório". Não diz se é obrigatório.
- **F4 (Global Selling):** a tabela diz `inventory_id`: **obrigatório**.
- **Conclusão:** buscar **só pelo `seller_id`**, sem `inventory_id`: **não encontrado na documentação**. O desenho abaixo supõe que é obrigatório (o pior caso) e manda a lista de `inventory_id` separada por vírgula. **Quantos `inventory_id` cabem numa chamada: não encontrado na documentação.**

### 2.6 Como listar os `inventory_id` de uma conta
Três caminhos documentados, nenhum direto:
1. **`GET /users/{seller_id}/items/search`** (F6) lista os anúncios da conta; `search_type=scan` com `scroll_id` (expira em 5 min) passa de 1000. O filtro `logistic_type` aparece em `available_filters` na resposta de exemplo, mas o exemplo só mostra o valor `not_specified`; que `logistic_type=fulfillment` filtre os anúncios do Full: **não encontrado na documentação** (é o que se espera; testar). Depois, `GET /items/{id}` de cada anúncio para ler o `inventory_id` (2.1).
2. **`GET /marketplace/fbm/sellers/{seller_id}/user-products/replenishment?country=BR&limit=20&offset=N`** (F7): "Retorna, de forma paginada, a recomendação e as informações dos produtos de um seller." Cada linha traz `identifiers.{user_product_id, inventory_id, seller_sku}` e `stock.total_stock`; o produto fora do Full vem com `inventory_id: null`. Até 20 por página; limite de **500 chamadas por 60 s por vendedor**. **Este é o mais útil:** já traz o `seller_sku`, que é o `sku` do nosso cadastro (`produtos.sku`). Se o Bitbrain já usa esse recurso: a ferramenta "full_pre_envio" do Bitbrain fala em "urgente, esta semana, próxima semana, em duas semanas", as mesmas faixas do `shipping_urgency` deste recurso; é um indício, não uma confirmação.
3. **O que o sistema já tem:** `produtos.ml_item_id` (E22) e a rota `/items/{id}` do Bitbrain (caminho 8 do contrato). Só cobre os produtos que já têm o anúncio ligado.

### 2.7 Avisos (notificações)
- **F5 (Brasil):** tópico **`fbm_stock_operations`**, "notificações relacionadas a operações de estoque do modelo FBM". Exemplo:
  ```json
  {"resource": "/stock/fulfillment/operations/9876", "user_id": 1234, "topic": "fbm_stock_operations",
   "application_id": 12341234, "attempts": 1, "sent": "2017-10-09T13:58:23.347Z", "received": "2017-10-09T13:58:23.329Z"}
  ```
  O aviso traz **só o caminho da operação**; o resto se lê com `GET /stock/fulfillment/operations/{id}`.
- **F4 (Global Selling):** o nome na configuração do app é `marketplace_fbm_stock`. **F3 (en):** "fbm stock operations option". O nome `marketplace_fbm_stock` (citado no `andamento.md`) é o do Global Selling; no Brasil o tópico documentado é `fbm_stock_operations`.
- Se o aviso vem para **toda** operação (inclusive cada venda) ou dá para filtrar só retirada: **não encontrado na documentação** (o F5 não lista subtópicos para ele).
- Os avisos vão para a URL configurada **no app**. O app é o do Bitbrain, então quem receberia é o Bitbrain (como já é com as devoluções, decisão B6 da integração).

### 2.8 Permissão do app (escopo)
- O F8 põe "Full (fulfillment)" e "**Estoque de Fulfillment**" dentro da permissão funcional **"Vendas e envios"** ("orders, shipments, claims e returns"). Para só ler, basta o escopo "Somente leitura" (GET).
- O F4 cita um 403 específico: "At least one policy returned UNAUTHORIZED" (`PA_UNAUTHORIZED_RESULT_FROM_POLICIES`) quando o token não tem a permissão.
- O app do Bitbrain já lê `/shipments` e as devoluções, então em princípio já tem "Vendas e envios". **Confirmar no teste** (um 403 nas rotas novas responde a pergunta).

### 2.9 Ritmo (rate limit)
- Busca de operações e estoque: o F1 só cita o 429 "O usuário excedeu o número de request permitidas por minuto". **O número: não encontrado na documentação.**
- Reposição (F7): 500 chamadas por 60 s por vendedor.
- F9: o limite é aplicado "por Client ID (aplicação) na maioria dos casos e por endpoint". O nosso tráfego sai pelo app do Bitbrain, então **soma com o do próprio Bitbrain**. O F9 também avisa que deixar `scroll` aberto ou repetir chamadas gera 429.

---

## 3. O que a API **não** oferece

1. **Lista de pedidos de retirada** ("Retirar produtos" do painel), com número, data, situação, itens e quantidades: **não encontrado na documentação** (procurado em F1 a F7 e na busca do portal).
2. **Situação do pedido** (pedida, em preparação, pronta, despachada, entregue, cancelada): **não encontrado na documentação.** Só há os eventos de estoque por produto (2.4), que dão a reserva, a saída física, o cancelamento, o abandono e o descarte.
3. **Endereço de entrega, data estimada e rastreio da retirada:** o F11 diz que no painel o vendedor escolhe o endereço, vê a "data estimada de envio" e acompanha "nos detalhes de retirada" depois do despacho. Na API: **não encontrado na documentação.** Se a retirada gera um envio consultável em `/shipments/{id}`: **não encontrado na documentação.**
4. **Criar ou cancelar retirada pela API:** não existe. F10: "The seller can request merchandise removal from the Mercado Libre frontend. **Currently, no API endpoint exists for this operation.**" (Não precisamos disso; fica registrado.)
5. **O "Ret. ID" da etiqueta** (o Operador vê "remetente MELI e 'Ret. ID' na etiqueta", contrato das fases, E29): a relação desse número com alguma coisa da API: **não encontrado na documentação.**
6. **Busca de operações só pelo vendedor** (sem `inventory_id`): ver 2.5.

---

## 4. É viável? Como

**Resposta: viável para "o que deve chegar, por produto e quantidade"; não viável (pela documentação) para "qual pacote é qual pedido de retirada".** O agrupamento em retiradas é uma estimativa do sistema, a confirmar com conta real.

### 4.1 Opções consideradas
| Opção | Como | Prós | Contras |
|---|---|---|---|
| **A. Ler as operações de retirada a cada hora (escolhida)** | por conta: lista de `inventory_id` do Full → `operations/search` com `type=WITHDRAWAL_*`, em lotes de `inventory_id` | dá data, quantidade, cancelamento, saída e descarte; histórico de 12 meses; não depende de aviso | sem número do pedido; depende da lista de `inventory_id`; volume de chamadas cresce com o catálogo |
| B. Olhar o estoque (`withdrawal` > 0) | `GET /inventories/{id}/stock/fulfillment` produto a produto | simples | só a foto do momento: não separa duas retiradas, não diz quando saiu; 1 chamada por produto |
| C. Avisos `fbm_stock_operations` | o Bitbrain recebe e repassa | quase em tempo real | o app é do Bitbrain (ele teria de guardar e repassar os avisos, trabalho novo lá); avisos se perdem; vem para toda venda (volume). Fica para depois, por cima da A. |

### 4.2 O desenho (opção A) (extra)
1. **Lista de produtos do Full por conta**, 1 vez por dia: pela reposição (2.6, item 2), guardando `inventory_id`, `seller_sku` e `user_product_id`. Se a rota da reposição não for liberada: `items/search?logistic_type=fulfillment` + `/items/{id}`.
2. **Varredura de retiradas**, a cada 1 hora, conta por conta (só as contas marcadas, como nas devoluções):
   - `GET /stock/fulfillment/operations/search?seller_id={seller}&inventory_id=<lote>&date_from=<hoje−7>&date_to=<amanhã>&type=<tipo>`;
   - um tipo por chamada (até o teste dizer que aceita vários), nos 5 tipos `WITHDRAWAL_*`;
   - lotes de `inventory_id` (começar com 20 e ajustar pelo teste); seguir o `scroll` até `null`, sem pausa longa entre páginas (expira em 5 min);
   - `date_to` = amanhã, porque o dia do `date_to` pode não entrar (F4);
   - guardar cada operação pelo `id` (idempotente: a mesma operação lida duas vezes não soma duas vezes).
   - Estimativa: 5 tipos × (produtos do Full ÷ 20) chamadas por conta por hora. Com 200 produtos no Full: 50 chamadas por conta por hora. Se o teste mostrar que `type` aceita vários valores, cai para 10.
3. **Agrupar em "previsões de retirada"** (extra):
   - se as operações trouxerem uma referência do pedido em `external_references` (pergunta P4), agrupar por ela;
   - senão, agrupar as `WITHDRAWAL_RESERVATION` da mesma conta criadas perto umas das outras (o pedido do painel reserva todos os produtos de uma vez; janela inicial de 10 minutos, ajustar pelo teste). Fallback: uma previsão por conta e por dia.
4. **Andamento de cada previsão**, pelos tipos:
   - `WITHDRAWAL_RESERVATION` → **Pedida** (quantidades esperadas sobem);
   - `WITHDRAWAL_CANCELATION` → as quantidades descem; tudo cancelado = **Cancelada**;
   - `WITHDRAWAL_DELIVERY` → **Saiu do Full** (a caminho);
   - `WITHDRAWAL_REMOVAL` → **Abandonada** (não vem);
   - `WITHDRAWAL_DISCARDED` → **Descarte** (não vem; não aparece para o Operador).
   - Como uma operação de cancelamento, entrega ou descarte se liga à reserva certa sem o número do pedido: pela ordem (a reserva mais antiga ainda aberta do mesmo `inventory_id`). É uma estimativa; ver risco R2.
5. **Mapear o produto:** `inventory_id` → `seller_sku` (reposição) → `produtos.sku`. Sem SKU no cadastro: o item entra "sem cadastro" com a descrição do anúncio (como o item sem cadastro de hoje).

---

## 5. Como encaixa em `retiradas_full` e `itens_retirada_full`

### 5.1 O que existe hoje (lido no código)
- `retiradas_full` nasce **na chegada**: `codigo_etiqueta` e `recebida_em` são obrigatórios (`src/db/schema/retiradas.ts`), quem cria é o Operador (`criarRetirada`, `src/modules/retiradas/retiradas.ts`), com a empresa (`empresa_id`) e o `fluxo_versao` (E35: 12 fotos por item, Gestor decide, "Guardei" com foto).
- `itens_retirada_full` é **o que chegou**: um produto (ou EAN sem cadastro) e a `quantidade` bipada, com destino Bom/Problema; sem UNIQUE por produto (o item dividido tem duas linhas).

### 5.2 Proposta (extra): previsão separada, ligada na chegada
Não mudar o nascimento da retirada (as travas, a máquina de estados e os CHECKs da E35 continuam iguais). Acrescentar:

- **`previsoes_retirada_full`** (tabela nova):
  - `id`, `empresa_id`, `conta` (a conta do Bitbrain), `chave_grupo` (referência do ML, ou conta + hora da 1ª reserva);
  - `situacao`: `PEDIDA`, `A_CAMINHO`, `CANCELADA`, `ABANDONADA`, `DESCARTE`, `RECEBIDA`;
  - `pedida_em`, `saiu_em`, `atualizada_em`;
  - `rastreio` e `envio_id_ml` (vazios até o teste mostrar de onde vêm);
  - `retirada_id` → `retiradas_full` (vazio até a chegada; único).
- **`itens_previsao_retirada_full`**: `previsao_id`, `inventory_id`, `seller_sku`, `produto_id` (nulo se não achou no cadastro), `descricao`, `quantidade_esperada`.
- **`operacoes_full_ml`**: cada operação lida (`id` do ML como chave, `conta`, `inventory_id`, `tipo`, `date_created`, `quantidade`, `previsao_id`). Serve de registro e de idempotência.
- Em `retiradas_full`, nada muda; a ligação fica em `previsoes_retirada_full.retirada_id`.

### 5.3 O que o Operador ainda faz
1. Bipa a etiqueta, como hoje ("Do armazém do ML (Full)").
2. **Novo (extra):** o sistema mostra as previsões **A caminho** (e Pedidas) da empresa, com data e lista de produtos, e o Operador toca na certa. Se o teste mostrar que o rastreio ou o "Ret. ID" estão na API, a escolha passa a ser automática pela etiqueta e o Operador só confirma. Sem previsão que sirva: "Não está na lista" e segue como hoje.
3. Bipa cada produto, tira as 12 fotos por item, manda para o Gestor, "Guardei" com foto: **tudo igual à E35.** A previsão não dispensa a conferência física: ela só diz o que deveria ter chegado.

### 5.4 Esperado × chegou (extra)
- Na tela da retirada ligada a uma previsão, cada produto mostra **"Esperado N · Chegou M"**, somando as linhas de `itens_retirada_full` do mesmo `produto_id` (a soma junta as linhas divididas).
- Três casos marcados para o Gestor na análise:
  - **Faltou:** chegou menos que o esperado (ou nada);
  - **Sobrou:** chegou mais que o esperado;
  - **Não esperado:** produto bipado que não está na previsão.
- O Operador **não é travado** pela diferença: ele registra o que chegou; quem decide é o Gestor (mesma regra da E35).
- Quando a retirada fica Conferida, a previsão vira `RECEBIDA`. Uma previsão `A_CAMINHO` sem chegada depois de X dias (a combinar) vira alerta no Painel.

---

## 6. Riscos

| # | Risco | O que fazer |
|---|---|---|
| R1 | **Sem número do pedido**, o agrupamento pode juntar dois pedidos feitos no mesmo dia, ou separar um pedido em dois. | Testar com conta real (P4, P5). A escolha manual da previsão pelo Operador absorve o erro. |
| R2 | Cancelamento parcial, saída e abandono não dizem de qual reserva são. | Ligar pela ordem (mais antiga primeiro) e mostrar sempre as quantidades vindas do ML, não só o resultado. |
| R3 | `inventory_id` obrigatório: produto que saiu do Full (estoque zerado) pode sumir da lista de produtos antes da retirada ser lida. | Guardar os `inventory_id` já vistos por 60 dias e continuar consultando. |
| R4 | Ritmo: o limite é por app, e o app é o do Bitbrain. | Varredura de hora em hora, lotes grandes, um tipo por vez, parar no 429 e respeitar o `Retry-After` (já é a regra da rota). |
| R5 | Documentação contraditória (datas obrigatórias, maiúsculas, `date_to` exclusivo, `damage`/`damaged`). | Mandar sempre as duas datas; aceitar os dois formatos na leitura; confirmar no teste. |
| R6 | `WITHDRAWAL_DELIVERY` pode ser "despachou" ou "entregou"; o texto diz "o vendedor remove fisicamente". | Tratar como "saiu do Full"; nunca como "chegou". A chegada continua sendo o Operador. |
| R7 | O descarte (`WITHDRAWAL_DISCARDED`) não volta; tratar como retirada criaria cobrança errada ao Operador. | Nunca mostrar descarte na Bancada. |
| R8 | O app do Bitbrain pode não ter a permissão "Estoque de Fulfillment". | O primeiro teste responde (403 `PA_UNAUTHORIZED_RESULT_FROM_POLICIES`). Se faltar, o Nathan liga a permissão no app do Bitbrain e as contas reautorizam (impacto no Bitbrain: decidir lá). |
| R9 | SKU do ML diferente do SKU do cadastro. | Item "sem cadastro" com a descrição do anúncio; o Gestor corrige (como hoje). |

---

## 7. Perguntas para testar com conta real (extra)

Rodar, de preferência numa conta com uma retirada feita nos últimos 60 dias (de preferência uma já recebida, cuja etiqueta tem foto no sistema: RF-000003 a RF-000006, Conferidas, são candidatas).

| # | Pergunta | Como testar |
|---|---|---|
| P1 | O app do Bitbrain tem permissão para o Full? | `GET /inventories/{id}/stock/fulfillment` de um produto do Full: 200 ou 403. |
| P2 | `inventory_id` é obrigatório na busca de operações? | `operations/search?seller_id=..&date_from=..&date_to=..&type=WITHDRAWAL_RESERVATION` sem `inventory_id`. |
| P3 | Quantos `inventory_id` cabem por chamada? `type` aceita vários e minúsculas? | Repetir com 10, 50, 100 ids; `type` com vírgula; `type` em minúsculas. |
| P4 | **Que `external_references` vem nas operações de retirada?** Há um número do pedido? É o "Ret. ID" da etiqueta? Há `shipment_id`? | Ler as operações de uma retirada conhecida e comparar com a etiqueta da foto (`FOTO_1_ETIQUETA`) da RF correspondente. |
| P5 | As reservas de um mesmo pedido têm a mesma hora? | Comparar `date_created` das reservas de um pedido com vários produtos. |
| P6 | Quando aparece `WITHDRAWAL_DELIVERY`: no despacho, ou na entrega? | Comparar com a data em que o pacote chegou (o `recebida_em` da RF). |
| P7 | Há envio da retirada em `/shipments/{id}`, com `tracking_number` igual ao da etiqueta? | Se P4 trouxer `shipment_id`, ler o envio. |
| P8 | O `detail` da reserva tem `available_quantity` negativo e `withdrawal` positivo? | Ler uma reserva. |
| P9 | `logistic_type=fulfillment` filtra o `items/search`? A reposição devolve todos os produtos do Full? | Comparar as duas listas da mesma conta. |
| P10 | O `/items/{id}` sem query traz `inventory_id` por variação? | Ler um anúncio com variações. |
| P11 | O `date_to` entra ou não? | Buscar com `date_to` = o dia de uma operação conhecida. |
| P12 | Os avisos `fbm_stock_operations` chegam ao Bitbrain hoje? (só informação; não é usado no primeiro passo) | Perguntar à sessão do Bitbrain. |

---

### 7.1 Resultados do teste com conta real (08/12/2026, pela rota do Bitbrain, adendo 2 no ar desde 13:12 UTC, commit a12f1fd do Bitbrain)
- **P1, permissão: sim.** `/marketplace/fbm/sellers/{seller}/user-products/replenishment` e `/users/{seller}/items/search?logistic_type=fulfillment` responderam 200 (megadino e biociclo).
- **P2, `inventory_id` obrigatório: sim.** Sem ele, a busca de operações dá 400 `missing_parameter` "The field inventory_id is required".
- **P9:** a reposição da megadino lista 2.693 `user_product_id`, mas **só 64 têm `inventory_id`** (os que estão no Full; bate com os 69 anúncios ativos do `items/search` com `logistic_type=fulfillment`). A reposição não filtra, então são 136 chamadas para achá-los (talvez seja melhor `items/search` + `/items/{id}`).
- **Cota (bloqueio):** a busca `/stock/fulfillment/operations/search` deu **429 `over_quota`** "Entity operation_kvs_ds_v2__fbm_seller_stock_operations is over quota" já na 1.ª chamada, na megadino (lote de 50, depois 1 só `inventory_id`, 6 min depois) e na biociclo (1.ª chamada dela, 14:22 UTC). **A cota não é por conta:** é do app do Bitbrain ou um limite interno do ML. Sem `Retry-After` nem `X-RateLimit` na resposta (a rota pode não repassá-los). P3 a P11 ficaram sem resposta.
- **Pendente:** a sessão do Bitbrain dizer se algo do Bitbrain chama essa busca e se repassa os cabeçalhos; repetir 1 chamada (biociclo, `QDWP13807`) de hora em hora para ver quando a cota volta.

## 8. Pedido ao Bitbrain (contrato, adendo 2) (extra)

Mesmo estilo do contrato das devoluções (`docs/integracao/bitbrain-rota-devolucoes.md`). **Não é rota nova:** é a mesma `GET /integracao/devolucoes/ml?empresa=<slug>&caminho=<caminho>`, com o mesmo token (`DEVOLUCOES_TOKEN`), a mesma autenticação, o mesmo repasse do código HTTP e do `Retry-After`, e o mesmo registro (empresa, caminho sem a query, código). Só a **lista fechada** ganha 5 caminhos.

### 8.1 Caminhos novos (só GET)
`{seller}` precisa ser **igual** ao `seller_id` da empresa. Qualquer parâmetro fora do listado dá 403 sem chamar o ML.

| # | Caminho (sem a query) | Query permitida |
|---|---|---|
| 13 | `/stock/fulfillment/operations/search` | `seller_id={seller}` (obrigatório); `inventory_id` (lista de 1 a 100 códigos, cada um só letras maiúsculas e números, até 20 caracteres, separados por vírgula); `date_from` e `date_to` (`AAAA-MM-DD`, obrigatórios, `date_from` < `date_to`, no máximo 60 dias); `type` (opcional; só `WITHDRAWAL_RESERVATION`, `WITHDRAWAL_CANCELATION`, `WITHDRAWAL_DELIVERY`, `WITHDRAWAL_REMOVAL` ou `WITHDRAWAL_DISCARDED`; aceitar também vários deles separados por vírgula, e minúsculas); `limit` (1 a 1000); `scroll` (texto opaco, até 1000 caracteres, só letras, números, `=`, `:`, `+`, `/`, `-` e `_`). |
| 14 | `/stock/fulfillment/operations/{id}` | só `seller_id={seller}` (opcional). `{id}` = números. |
| 15 | `/inventories/{inventory_id}/stock/fulfillment` | nenhuma, ou só `include_attributes=conditions`. `{inventory_id}` = letras maiúsculas e números, até 20. |
| 16 | `/marketplace/fbm/sellers/{seller}/user-products/replenishment` | `country=BR` (obrigatório); `limit` (1 a 20); `offset` (0 a 10000). |
| 17 | `/users/{seller}/items/search` | `logistic_type=fulfillment` (obrigatório); `status` (`active`, `paused` ou `closed`; restrição nossa); `limit` (1 a 100); `offset` (0 a 1000); ou `search_type=scan` com `scroll_id` (opaco, como o `scroll` do 13). |

### 8.2 Dados pessoais (LGPD)
Nenhum desses recursos tem dado de comprador nem endereço pela documentação. Mesmo assim, para não vazar se o ML acrescentar algo, devolver **só** estes campos:
- **13 e 14:** `paging.{total, scroll, limit}` e, em cada operação, `id`, `seller_id`, `inventory_id`, `date_created`, `type`, `detail`, `result` e `external_references[].{type, value}`. Se algum `external_references` trouxer um objeto em vez de texto em `value`, mandar só `type` e `id`/`value` em texto e avisar (não esperado).
- **15:** `inventory_id`, `total`, `available_quantity`, `not_available_quantity`, `not_available_detail` (com `conditions`) e `external_references[].{type, id, variation_id}`.
- **16:** `paging` e, em cada linha, `identifiers.{user_product_id, inventory_id, seller_sku}` e `stock`. Sem `sales`, `benefits` e o resto (não precisamos).
- **17:** pode ir como veio (só ids de anúncio, `paging`, `scroll_id`, filtros).
- **`/shipments/{id}`** (caminho 9, já existe): se o teste mostrar que a retirada tem envio, ele continua com o mesmo filtro de hoje (sem endereços, nomes e telefones).

### 8.3 Ritmo
O sistema de devoluções vai fazer, por conta marcada, cerca de **1 varredura por hora** (até ~50 chamadas, em sequência, nunca em paralelo) e **1 leitura da lista de produtos do Full por dia**. Num 429, o sistema espera o `Retry-After` e para a varredura daquela conta.

### 8.4 Testes que a rota precisa ter (no Bitbrain)
- 13 sem `seller_id`, ou com o `seller_id` de outra empresa: 403 sem chamar o ML.
- 13 com `type` fora da lista (ex.: `SALE_CONFIRMATION`): 403.
- 13 com intervalo de 61 dias, `date_from` ≥ `date_to`, data em outro formato, ou `inventory_id` com caractere estranho: 403.
- 13 com um parâmetro a mais (ex.: `external_references.shipment_id`): 403.
- 13 e 14: só os campos permitidos saem; um campo a mais vindo do ML (ex.: `address`) é tirado.
- 15 com query diferente de `include_attributes=conditions`: 403.
- 16 com `country` diferente de `BR`, ou `limit` 21: 403; `sales` não sai.
- 17 sem `logistic_type=fulfillment`: 403.
- O código do ML é repassado (403 do ML com `PA_UNAUTHORIZED_RESULT_FROM_POLICIES`, 404, 429 com `Retry-After`, 500).
- Os 12 caminhos antigos continuam iguais (os testes de hoje passam).

### 8.5 Depois de publicado: o teste com conta real
O Nathan (ou esta sessão, pela rota) roda as chamadas das perguntas P1 a P11 (seção 7) numa conta com retirada recente, e guarda as respostas **sem token** num arquivo para desenhar o agrupamento. Só depois disso se escreve a spec da etapa.

### 8.6 Texto para colar na sessão do Claude Code do Bitbrain

> Abra o Claude Code na pasta do Bitbrain e cole o texto abaixo.

```
Preciso de um adendo na rota /integracao/devolucoes/ml do bitbrain (a que o nosso sistema de gestão de devoluções usa).
Siga as regras do CLAUDE.md e do docs/estado-atual.md do bitbrain.

O contrato está no GitHub c77idm-dev/MKT-_-DEV, branch investigacao-retiradas-full, arquivo
docs/integracao/investigacao-retiradas-full.md, seção 8 (o contrato original da rota é
docs/integracao/bitbrain-rota-devolucoes.md, no main). Leia a seção 8 inteira antes de começar.

Resumo:
1. Não é rota nova: é a mesma GET /integracao/devolucoes/ml, mesmo DEVOLUCOES_TOKEN, mesmo repasse do código HTTP e do
   Retry-After, mesmo registro (empresa, caminho sem a query, código; nunca o corpo nem o token).
2. A lista fechada ganha 5 caminhos, SÓ GET, para ler as retiradas do Full (o estoque no armazém do ML):
   13. /stock/fulfillment/operations/search  (seller_id = o da empresa, inventory_id em lista, date_from e date_to
       AAAA-MM-DD com no máximo 60 dias, type só WITHDRAWAL_*, limit até 1000, scroll)
   14. /stock/fulfillment/operations/{id}
   15. /inventories/{inventory_id}/stock/fulfillment  (sem query, ou só include_attributes=conditions)
   16. /marketplace/fbm/sellers/{seller}/user-products/replenishment  (country=BR, limit 1 a 20, offset)
   17. /users/{seller}/items/search  (logistic_type=fulfillment obrigatório; limit/offset ou search_type=scan + scroll_id)
   Os valores e formatos exatos de cada parâmetro estão na tabela 8.1. Parâmetro fora da lista, ou seller de outra
   empresa: 403 sem chamar o ML.
3. Dados: devolva só os campos listados na seção 8.2 (operações: id, seller_id, inventory_id, date_created, type,
   detail, result, external_references; estoque: as quantidades e external_references; reposição: identifiers e stock,
   sem sales). Não há dado de comprador nesses recursos, mas o filtro por lista protege se o ML acrescentar algo.
4. Os testes da seção 8.4, e os testes de hoje dos 12 caminhos antigos continuam passando.

Não mexa em outras rotas nem no que já existe na aba Devoluções. Quando terminar, me diga:
- se o app do ML do bitbrain tem a permissão "Vendas e envios" (que inclui "Estoque de Fulfillment");
- se o bitbrain já chama /marketplace/fbm/sellers/{seller}/user-products/replenishment (a ferramenta de pré-envio do Full);
- se o app recebe hoje o aviso fbm_stock_operations (só para saber; não precisa repassar);
- os passos para o Nathan publicar.
```

---

## 9. O que fica fora deste passo
- Repassar os avisos `fbm_stock_operations` do Bitbrain para o sistema (opção C; só se a varredura de hora em hora ficar lenta).
- Criar ou cancelar retirada pelo sistema (o ML não tem API para isso, F10).
- Custos da retirada (o F11 diz que a retirada com envio tem custo por volume).
- Qualquer mudança de código: só depois do teste com conta real e de uma spec aprovada pelo usuário.
