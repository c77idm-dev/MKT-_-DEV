# Catálogo do ML por empresa no cadastro de produtos (extra): plano de implementação

> **Revisão do ramo (11/12):** seis correções, uma por commit (spec §13, item 11): id omitido pelo lote conta como falha; `NA_FILA` só é parada depois de 6 h (`NA_FILA_PARADA_APOS_MS`) e `RODANDO` depois de 30 min; trava por EAN em `cadastrarProdutosDosAnuncios`; migração 0033 (índice `produtos_ean_sem_zeros_idx`); `sem_ean_repetido` por execução; `empresasComAnuncio` uma vez por visita.
>
> **Execução (11/12):** as 9 tarefas foram feitas no ramo `catalogo-ml-empresas`, uma por commit, com estes desvios: a migração 0032 também criou `ean_repetido_catalogo` (pedido do controlador, spec §13); o ritmo vai por `aoChamar` em `buscarAnunciosDaConta`; a `loja-falsa-2` ficou como estava e o 403 do adendo é da `EMPRESA_FALSA_SEM_CATALOGO`; a emenda de contrato (Tarefa 9) ficou para o fechamento pelo dono.

> **Para agentes:** SUB-SKILL OBRIGATÓRIA: use superpowers:executing-plans (ou subagent-driven-development, se houver subagentes) para executar este plano tarefa por tarefa. Os passos usam checkbox (`- [ ]`).
>
> **Revisado em 11/12/2026** (ramo `catalogo-ml-empresas`, a partir do `main` com 32 migrações). A versão de 19/11 tinha 7 tarefas; esta tem **9**: entram a ligação por empresa (Tarefas 4, 5 e 7) e a leitura pela fábrica do conector.

**Objetivo:** o Gestor toca em "Importar catálogo do ML" e o sistema cadastra os anúncios ativos e pausados das contas marcadas (título, EAN, foto), um produto por SKU, **liga cada anúncio à empresa da conta** e deixa o Fiscal e o Gestor filtrar Cadastros › Produtos por empresa. Nada que as pessoas preencheram é sobrescrito.

**Spec:** [../specs/2026-11-19-catalogo-ml-design.md](../specs/2026-11-19-catalogo-ml-design.md) (a seção 12 é a de 11/12 e vale mais que o resto). **Contrato da rota:** [../../integracao/bitbrain-rota-catalogo.md](../../integracao/bitbrain-rota-catalogo.md). A rota do Bitbrain **já aceita** os caminhos 13 e 14, `include_attributes=all` e caminho de 2.000 caracteres (conferido em 11/12): não se pede nada ao Bitbrain.

## Antes de começar (obrigatório)
1. `produtos-do-ml` já está no `main`. Nomes reais (conferidos em 11/12), que este plano usa:
   - gravação: `cadastrarProdutosDosAnuncios(tx, lista, agora, origem)` em `src/modules/mercado-livre/produtos-anuncio.ts` (devolve `{ criados: string[]; completados: string[] }`, listas de SKU);
   - extração: `produtoDoAnuncio(a, variacao)` e `gtinDoAnuncio(a, variacao)` em `src/conectores/marketplace/mercadolivre/mapeamento.ts` (hoje `variacaoDoAnuncio` não é exportada); tipo `ProdutoDoAnuncioML` em `tipos.ts`; esquema `esquemaAnuncio`/`AnuncioJson` em `esquemas.ts` (**ainda sem `status` nem `seller_custom_field`**);
   - empresa da conta: `empresaDaConta(tx, conta)` em `src/modules/empresas/contas.ts`; contas a ler: `contasParaVarrer(db)` em `contas-bitbrain.ts`;
   - conector: `criarConectorML(db, { conta })` em `fabrica-conector.ts` (a importação nunca monta o cliente do Bitbrain sozinha);
   - lista de produtos: `listarProdutos(db, { busca, pagina })` em `src/modules/catalogo/produtos.ts`; página em `src/app/(app)/cadastros/produtos/page.tsx`.
2. Leia o guia do Next em `node_modules/next/dist/docs/` antes de escrever página, ação ou componente (AGENTS.md).
3. Os falsos (ML e Bitbrain) cobrem tudo; nada depende de servidor real para construir.

## Restrições globais
- **Textos fixos** (os e2e usam estes; com 1, o singular: "1 novo", "1 atualizado", "1 erro", "1 anúncio sem SKU", "de 1 anúncio", "para 1 conta"; "sem SKU" não muda):
  - o cartão-link e o título (`h1`): "Catálogo do Mercado Livre"; o botão: "Importar catálogo do ML";
  - as situações: "Ainda não importado", "Na fila", "Importando: buscando os anúncios" (sem `total`), "Importando: {lidos} de {total} anúncios", "Concluída em {dd/mm} às {hh:mm}", "Erro: {mensagem}";
  - o resultado: "{n} novos · {n} atualizados · {n} sem SKU · {n} erros", com " · {n} sumiram" no fim só quando `ausentes > 0`; e, abaixo, "{n} anúncios ligados à empresa";
  - ao pedir: "Importação pedida para {n} contas." / "Já tem importação em andamento." / "Nenhuma conta marcada. Marque em Configurações › Mercado Livre.";
  - o 403 da rota: "A rota do Bitbrain recusou a leitura do catálogo (adendo não publicado ou pedido fora do contrato).";
  - a busca sem fim: "A lista de anúncios do ML não terminou."; a importação parada: "A importação parou. Toque em Importar de novo.";
  - o filtro: rótulo "Empresa", chips "Todas" e o nome de cada empresa; no produto, o chip da empresa e " · pausado" quando o anúncio dela está pausado.
- **Constantes** em `src/modules/mercado-livre/catalogo-dominio.ts`: `INTERVALO_CHAMADAS_MS = 1000` (60 por minuto), `LOTE_ANUNCIOS = 20`, `POR_PAGINA_SCAN = 100` (1ª página), `POR_PAGINA_MIN_SCAN = 50` (a trava), `PARADA_APOS_MS = 30 * 60 * 1000`, `CONTA_MODO_API = 'api'`, `STATUS_CATALOGO = ['active', 'paused']`, `CAMPOS_LOTE` = os 8 `body.*` do contrato.
- **Nunca sobrescrever:** a gravação de produtos é a de produtos-do-ml (só completa vazios; `descricao`, fornecedor, NCM, custo e unidade ficam). Não crie outro `insert`/`update` em `produtos`. As ligações (`produto_anuncio`) têm o gravador próprio da Tarefa 5.
- **Escopo por empresa:** toda consulta nova que lista por empresa (a tela) parte de `empresasDoUsuario(db, usuario)`; `?empresa=` fora dessa lista é ignorado. `produto_anuncio` não entra no teste de arquitetura (que cobre devoluções e retiradas), mas a Tarefa 7 tem teste de que o Operador/empresa fora do acesso não vê.
- **Log:** nunca `scroll_id`, lista de ids nem token. O `ErroML` das leituras novas sai sem a query (Tarefa 1). Log de erro da conta: conta, caminho sem a query e código.
- **Migração:** só a **0032** (`npm run db:gerar -- --name catalogo_ml_empresas`); só acrescenta. Se aparecer outra migração no `main` antes, pegue o próximo número livre na hora de gerar.
- **Tarefa de fila:** `ml.catalogo` com `expiraEmSegundos: 7200` (a transcodificação, com 3.600, é a outra tarefa longa). Uma conta por vez: a fila da tarefa tem `localConcurrency: 1`, e a linha da conta impede pedir de novo enquanto ela está na fila ou rodando. Erro de uma conta não derruba as outras (cada conta é uma tarefa).
- **Componente `'use client'`** não importa valor de módulo com banco. Botões preenchidos: `BOTAO_PRIMARIO` de `src/components/estilos.ts`.
- **"(extra)"** nos comentários e títulos novos. **Celular:** 390×844, sem rolagem lateral, cartões, alvos de 44 px ou mais, `role="status"` nas mensagens, e2e nos projetos `computador` e `celular`.
- **Sem dependências novas.** Não commitar o `package-lock.json`. Os três specs soltos de captura em `tests/e2e` ficam fora dos commits.
- **Commits:** em português, terminando com `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`. Sem push, sem deploy.
- **Conferência:** a cada tarefa, o teste dela, `npm run typecheck` e `npm run lint`. Integração só dos arquivos tocados (não rodar `npm run test:int` inteiro). No fim: `npm test` (2 a 3 minutos), os e2e dos specs tocados e `npm run build:scripts` se o worker mudar. Um comando de teste por vez, em primeiro plano.

## Foco da revisão
1. **Nada sobrescrito:** produto com descrição, fornecedor, NCM, custo e unidade preenchidos sai igual; só o vazio é completado (Tarefas 2 e 6).
2. **SKU igual ao da devolução:** `SELLER_SKU`, depois `seller_custom_field`, e `normalizarSku` (Tarefa 2). Produto importado achado pelo SKU na conferência.
3. **Scroll:** o `scroll_id` vai codificado e chega igual; as páginas seguintes vão sem `limit`; o scroll é esgotado antes do 1º lote; termina por `results` vazio ou `scroll_id` nulo; a trava vira `ERRO`, nunca `CONCLUIDA` (Tarefas 1 e 6).
4. **Sem `scroll_id` nem ids em log ou mensagem de erro**, nos dois transportes (Tarefa 1).
5. **Mesmo SKU em duas empresas:** um produto e duas ligações; o título do primeiro fica (Tarefas 5 e 6).
6. **Sumiu:** só marca `ausente_desde` depois de leitura completa; erro ou lote falho não marca nada (Tarefas 5 e 6).
7. **Ritmo e uma por conta:** nunca 2 chamadas da mesma conta em menos de 1 s; pedir de novo com a conta na fila ou rodando não enfileira (Tarefa 6).
8. **Pedido antigo:** a tarefa que volta depois de um pedido novo não mexe na linha (Tarefa 6).
9. **Escopo:** o filtro e os chips só mostram empresas do usuário (Tarefa 7).

---

### Tarefa 1: Leituras novas no `ConectorMercadoLivre`

**Arquivos:**
- Modificar: `src/conectores/marketplace/mercadolivre/esquemas.ts`, `conector.ts`, `tipos.ts` (interface `ConectorMercadoLivre`)
- Criar: `tests/fixtures/ml/doc/busca-anuncios-scan.json` e `tests/fixtures/ml/doc/lote-anuncios.json` (exemplos da doc do ML)
- Testes: `src/conectores/marketplace/mercadolivre/conector.test.ts`

**Interfaces:**
- `esquemaBuscaAnuncios`: `{ results: string[]; paging: { total: number }; scroll_id: string | null }`; `esquemaLoteAnuncios`: array de `{ id?, status_code?, code?, body }`.
- `buscarAnunciosDaConta(status: 'active' | 'paused'): Promise<{ ids: string[]; total: number }>`: esgota o scroll só com buscas (spec §3); na trava lança `ErroBuscaSemFim`.
- `lerAnunciosEmLote(ids: string[]): Promise<{ anuncios: AnuncioJson[]; falhas: number }>`.
- **Erro sem query (extra, 11/12):** as duas leituras pegam o `ErroML`, tiram a query de `caminho` e da mensagem e relançam um `ErroML` igual (mesmo `status`, `empresa` e corpo não enumerável). O cliente do Bitbrain já corta a query (`semQuery`); o **direto** (`cliente.ts`) não corta, e o `logErroML` imprime o `caminho`.

- [ ] **Passo 1: Testes que falham** (com `ClienteML` de mentira que guarda os caminhos):
  - `'busca scan: 1ª página com search_type, limit=100 e status; as seguintes com search_type, status e o último scroll_id codificado, sem limit'`;
  - `'busca: total=300, 100 na 1ª página e 50 nas seguintes, traz os 300 ids'`;
  - `'busca termina no results vazio ou no scroll_id nulo, e não para quando a soma chega ao total'`;
  - `'busca sem fim para na trava de ceil(total/50)+2 páginas e lança ErroBuscaSemFim'`;
  - `'busca devolve os ids sem repetir'`;
  - `'lote: tira os ids repetidos antes de chamar; mais de 20 ids distintos lança'`;
  - `'lote: ids separados por vírgula, include_attributes=all e attributes com os 8 body.*'`;
  - `'lote: status_code diferente de 200 conta em falhas; aceita code (formato antigo)'`;
  - `'busca fora do formato lança ErroFormatoML'`;
  - `'erro do cliente direto (caminho com scroll_id ou ids): message, caminho e o JSON do log não têm a query'`, nas duas leituras.
- [ ] **Passo 2:** `npx vitest run src/conectores/marketplace/mercadolivre/conector.test.ts`. Tem de falhar.
- [ ] **Passo 3:** implementar com `this.cliente.get`. O transporte não muda.
- [ ] **Passo 4:** o teste passa; `npm run typecheck`.
- [ ] **Passo 5:** commit `feat(ml): busca scan dos anúncios e leitura em lote no ConectorML (extra)`.

### Tarefa 2: Do anúncio aos produtos (função pura) e a gravação com origem do catálogo

**Arquivos:**
- Modificar: `esquemas.ts` (`esquemaAnuncio` ganha `status` e `seller_custom_field` do anúncio e da variação, tolerantes), `mapeamento.ts` (exportar `variacaoDoAnuncio` e o que a função nova precisar), `src/modules/mercado-livre/produtos-anuncio.ts` e `produtos-anuncio.int.test.ts`
- Criar: `src/modules/mercado-livre/catalogo-dominio.ts` e `catalogo-dominio.test.ts`

**Interface:** `produtosDoAnuncio(a: AnuncioJson): { itens: { sku: string; variacaoId: string | null; statusMl: 'active' | 'paused'; produto: ProdutoDoAnuncioML }[]; semSku: number; invalidos: number; forasDeStatus: number }`.
- `statusMl` vem de `a.status`; anúncio que não é `active` nem `paused` conta em `forasDeStatus` (sem produto, sem ligação; não é erro).
- A gravação passa a aceitar `origem: { reclamacaoId: string } | { catalogo: string }` (a conta), grava a origem certa no evento, devolve `semTitulo: string[]` (SKU novo de anúncio sem título) e **`produtoPorSku: Map<string, string>`** (SKU normalizado → id do produto, de todo SKU tratado: criado, completado ou inalterado), para a Tarefa 5.

- [ ] **Passo 1: Testes que falham:**
  - unidade: `'sem variações: SELLER_SKU do anúncio, senão seller_custom_field'`; `'com variações: um item por variação (SELLER_SKU da variação, senão seller_custom_field dela); o SKU do anúncio é ignorado'`; `'variação sem SKU e anúncio sem SKU contam em semSku'`; `'SKU passa por normalizarSku; acima de 60 caracteres conta em invalidos'`; `'SKU repetido no mesmo anúncio vira um item só'`; `'status fora de active/paused não gera item'`;
  - integração (`produtos-anuncio.int.test.ts`): `'origem do catálogo vai para o evento; SKU novo de anúncio sem título vem em semTitulo'`; `'produtoPorSku traz também o produto que já existia sem mudança'`; os testes de hoje, com `{ reclamacaoId }`, continuam verdes.
- [ ] **Passo 2:** `npx vitest run src/modules/mercado-livre/catalogo-dominio.test.ts`. Tem de falhar.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** passam o teste de unidade, `npm run test:int -- src/modules/mercado-livre/produtos-anuncio.int.test.ts` e `npm run typecheck`. Rodar `npx vitest run src/conectores/marketplace/mercadolivre/mapeamento.test.ts` (o esquema mudou).
- [ ] **Passo 5:** commit `feat(catalogo): produtos de um anúncio do ML, SKU por variação (extra)`.

### Tarefa 3: Falsos (ML e Bitbrain) e o anúncio com `include_attributes=all`

**Arquivos:**
- Criar: `tests/fixtures/ml-falso/catalogo.json`. Duas contas: a da `loja-falsa-1` (vendedor `123456789`) com 5 anúncios `MLB8…` (um com SKU e GTIN; um com 2 variações, cada uma com SKU; um sem SKU; um pausado só com `seller_custom_field`; um que o lote devolve com 404), e a da `loja-falsa-2` (vendedor `223456789`) com 2 anúncios, **um deles com o mesmo SKU do primeiro anúncio da loja 1 e outro título** (o caso do SKU em duas empresas)
- Modificar: `src/conectores/marketplace/mercadolivre/falso.ts` (`GET /users/(\d+)/items/search` e `GET /items/bulk`, e `/items/{id}` aceitando `?include_attributes=all`) e `src/conectores/marketplace/bitbrain/falso.ts`: `caminhoPermitido` com o 13, o 14 e o `include_attributes=all` no 8; caminho de até 2.000 caracteres; `loja-falsa-2` passa a ter catálogo (a versão de 19/11 a usava para 403; aqui ela é a segunda empresa); uma terceira empresa falsa **`EMPRESA_FALSA_SEM_CATALOGO = 'loja-falsa-sem-catalogo'`**, que responde 403 no 13 e no 14 (a rota antes do adendo). Cuidado: mudar `EMPRESAS_FALSAS` mexe em testes e e2e que contam contas; contar o impacto antes e ajustar só o necessário
- Modificar: `conector.ts`: `obterReclamacao` lê o anúncio com `/items/{id}?include_attributes=all` e perde o comentário que explica a falta dele (hoje diz que a rota recusa). Fica nesta tarefa porque o Bitbrain falso só aceita depois dela
- Testes: `src/conectores/marketplace/mercadolivre/falso.test.ts`, `bitbrain/falso.test.ts`, `mercadolivre/conector.test.ts`

- [ ] **Passo 1: Testes que falham:**
  - ML falso: `'scan anda de 2 em 2 com scroll_id (com = e :) até results vazio'`, `'status=paused só traz o pausado'`, `'bulk devolve status_code 200 com body e 404 para o anúncio removido'`, `'/items/{id} aceita include_attributes=all'`;
  - Bitbrain falso: os casos de aceitar e recusar do contrato (seção "Testes"), `'loja-falsa-sem-catalogo dá 403 no 13 e no 14'`, `'caminho de 2.000 caracteres passa; 2.001 não'`;
  - conector: `'obterReclamacao lê o anúncio com include_attributes=all'`.
- [ ] **Passo 2:** `npx vitest run src/conectores/marketplace` deve falhar.
- [ ] **Passo 3:** implementar. O falso continua sem estado: a página vem do próprio `scroll_id`.
- [ ] **Passo 4:** passa; rodar `npm test` inteiro (os testes de hoje dos falsos continuam verdes) e os `int` que contam contas do Bitbrain falso, se algum quebrar.
- [ ] **Passo 5:** commit `test(ml): catálogo nos falsos do ML e do Bitbrain; anúncio com include_attributes=all (extra)`.

### Tarefa 4: Tabelas `produto_anuncio` e `importacoes_catalogo_ml` (migração 0032)

**Arquivos:**
- Modificar: `src/db/schema/catalogo.ts` (`produtoAnuncio`) e `src/db/schema/mercado-livre.ts` (enum `situacao_catalogo_ml`: `NA_FILA`, `RODANDO`, `CONCLUIDA`, `ERRO`, vindo de `catalogo-dominio.ts`; tabela `importacoesCatalogoMl`). Cuidado com o ciclo de imports: a FK para `empresas` usa referência preguiçosa, como `empresas.ts` faz com `contasBitbrain`
- Criar: `drizzle/0032_catalogo_ml_empresas.sql` (gerado)
- Testes: `src/modules/mercado-livre/tabelas.int.test.ts`

**`produto_anuncio`:** `id` (uuid, PK), `produto_id` (FK `produtos`, cascade), `empresa_id` (FK `empresas`, restrict), `ml_item_id` (texto), `variacao_id` (texto, padrão `''`), `status_ml` (`CHECK in ('active','paused')`), `lido_em`, `ausente_desde` (nulo), `criado_em`. Único `(empresa_id, ml_item_id, variacao_id)`; índice `(produto_id)`.

**`importacoes_catalogo_ml`:** `conta` (PK), `situacao`, `total` (nulo), `lidos`, `criados`, `completados`, `sem_sku`, `erros`, `vinculos`, `ausentes` (inteiros, padrão 0), `mensagem` (nulo), `pedida_em`, `pedida_por` (nulo, FK `usuarios`), `iniciada_em`, `terminada_em` (nulos), `atualizada_em`.

- [ ] **Passo 1: Teste que falha:** `'produto_anuncio: grava, recusa o mesmo (empresa, anúncio, variação) duas vezes, aceita o mesmo anúncio em outra empresa e recusa status fora do enum'`; `'apagar o produto apaga as ligações'`; `'importacoes_catalogo_ml: grava, lê e recusa situação fora do enum'`.
- [ ] **Passo 2:** `npm run db:gerar -- --name catalogo_ml_empresas`, depois `npm run db:migrar`. Conferir o SQL: só as duas tabelas, o enum, os índices e os checks; nada de `alter` em tabela existente.
- [ ] **Passo 3:** `npm run test:int -- src/modules/mercado-livre/tabelas.int.test.ts` passa.
- [ ] **Passo 4:** commit `feat(db): produto_anuncio e importacoes_catalogo_ml (migração 0032) (extra)`.

### Tarefa 5: Ligação produto × empresa (gravar e marcar ausentes)

**Arquivos:**
- Criar: `src/modules/catalogo/anuncios-empresa.ts` e `anuncios-empresa.int.test.ts`

**Interfaces:**
- `gravarLigacoes(tx, empresaId, itens: { produtoId: string; mlItemId: string; variacaoId: string | null; statusMl: 'active' | 'paused' }[], agora): Promise<number>`: `insert … on conflict (empresa_id, ml_item_id, variacao_id) do update set produto_id, status_ml, lido_em = agora, ausente_desde = null`. Devolve quantas linhas gravou. Idempotente.
- `marcarAusentes(db, empresaId, leituraIniciadaEm: Date, agora): Promise<number>`: as ligações da empresa com `lido_em < leituraIniciadaEm` e `ausente_desde is null` ganham `ausente_desde = agora`. Só quem chama decide se a leitura foi completa.
- `empresasDoProduto(db, usuario, produtoIds): Promise<Map<string, { empresaId: string; nome: string; pausado: boolean }[]>>`, só as empresas de `empresasDoUsuario`, só ligações sem `ausente_desde`, uma por empresa (se houver dois anúncios, "pausado" só quando **todos** da empresa estão pausados).

- [ ] **Passo 1: Testes que falham** (banco real):
  - `'mesmo SKU em duas empresas: um produto, duas ligações'`;
  - `'mesma empresa, dois anúncios do mesmo SKU: duas ligações, a tela mostra a empresa uma vez'`;
  - `'regravar: sem ligação nova, lido_em renovado'`;
  - `'o SKU do anúncio mudou: a ligação vai para o outro produto'`;
  - `'marcarAusentes: só as não vistas desta leitura; só da empresa pedida; as que reaparecem voltam a nulo'`;
  - `'empresasDoProduto: ignora ausentes, ignora empresa fora do acesso do usuário, pausado só quando todos pausados'`.
- [ ] **Passo 2:** `npm run test:int -- src/modules/catalogo/anuncios-empresa.int.test.ts` falha.
- [ ] **Passo 3:** implementar. Ordem fixa dos inserts (por `ml_item_id`, `variacao_id`) para duas importações ao mesmo tempo não travarem uma à outra.
- [ ] **Passo 4:** passa; `npm run typecheck` e `npm run lint`.
- [ ] **Passo 5:** commit `feat(catalogo): ligação do produto com a empresa por anúncio (extra)`.

### Tarefa 6: Tarefa `ml.catalogo` (pedir, importar, semanal)

**Arquivos:**
- Modificar: `src/modules/fila/tarefas.ts` (`'ml.catalogo': { conta?: string; pedidaEm?: string }` e `{ tentativas: 5, expiraEmSegundos: 7200, agenda: '0 4 * * 1' }`, comentário "emenda E36"; confira o próximo número de emenda livre em `docs/superpowers/plans/2026-11-12-contrato-fases-2-6.md` §10 antes de escrever), `tarefas.test.ts`, `src/worker/manipuladores/mercado-livre.ts`, `src/modules/historico/eventos.ts` (`catalogo_ml` em `EntidadeHistorico`) e `src/modules/historico/rotulos/mercado-livre.ts` (`ml_catalogo_pedido`: "Importação do catálogo do ML pedida"; rótulos dos eventos de produto do catálogo, se o texto de `ml_produto_criado` falar em devolução)
- Criar: `src/modules/mercado-livre/catalogo.ts` e `catalogo.int.test.ts`

**Interfaces:**
- `pedirImportacaoCatalogo(db, fila, usuario, agora): Promise<{ pedidas: number; emAndamento: number; semContas: boolean }>`: só Gestor (`administrar`); contas de `contasParaVarrer` (ou `CONTA_MODO_API` com a conta `ATIVA`); por conta, numa transação, a **trava** (função única, que a semanal também usa): `NA_FILA` com contadores zerados e `pedida_em = agora`, só se a conta não estiver `NA_FILA`/`RODANDO` (ou parada há `PARADA_APOS_MS`); `fila.enviar('ml.catalogo', { conta, pedidaEm }, { tx, chaveUnica: conta + ':' + pedidaEm })`; e o evento.
- `importarCatalogoDaConta(db, conta, o: { pedidaEm: string; agora: Date; ultimaTentativa: boolean; intervaloMs?: number; esperar?: (ms) => Promise<void>; conector?: ConectorMercadoLivre }): Promise<void>`:
  - o conector vem de `criarConectorML(db, { conta })` (a fábrica; o parâmetro `conector` é só para testes com cliente de mentira);
  - termina sem fazer nada se a linha for de outro pedido; marca `RODANDO` e regrava `iniciada_em`;
  - esgota `active` e depois `paused` antes do 1º lote; tira ids repetidos; menos ids que o `total` conta em `erros`;
  - para cada lote de 20: `produtosDoAnuncio` em cada anúncio; **numa transação**, `cadastrarProdutosDosAnuncios(tx, …, { catalogo: conta })` e `gravarLigacoes(tx, empresaId, …)` com o `produtoPorSku`; soma `criados`, `completados`, `sem_sku`, `erros` (`invalidos`, `semTitulo`, falhas do lote), `vinculos`, `lidos`; toda escrita na linha filtra por `pedida_em`;
  - `empresaId` = `empresaDaConta(db, conta === CONTA_MODO_API ? null : conta)`;
  - no fim: se a leitura foi **completa** (ids ≥ `total`, nenhuma falha de lote, nenhum erro de formato), `marcarAusentes` e grava `ausentes`; senão não marca nada e a mensagem diz "Leitura incompleta: nenhum anúncio foi marcado como sumido."; então `CONCLUIDA`;
  - erros pela spec §7 (grava `ERRO` sem lançar nos definitivos, 403 da rota e `ErroBuscaSemFim` entre eles; lança nos outros e, na última tentativa, grava `ERRO` antes de lançar); um evento de histórico só por pedido, nada por ligação.
- `reimportarCatalogos(db, fila, agora): Promise<number>` (semanal, só contas com linha e ainda marcadas, pela mesma trava, `pedida_por` nulo) e `listarImportacoesCatalogo(db, agora): Promise<LinhaCatalogo[]>` (nome da conta e "parada" calculada).

- [ ] **Passo 1: Testes que falham** (contra o Bitbrain falso, com `intervaloMs: 0`):
  - `'importa a Loja Falsa 1: cria os produtos com foto, EAN e anúncio; liga à empresa; conta sem SKU e erro; CONCLUIDA'`;
  - `'o mesmo SKU nas duas lojas: um produto, duas ligações, título da primeira importada'`;
  - `'produto já cadastrado: só completa foto, EAN e anúncio vazios; descrição, fornecedor, NCM, custo e unidade ficam iguais; a ligação nasce mesmo assim'`;
  - `'rodar de novo: 0 criados e 0 completados, ligações renovadas'`;
  - `'anúncio que sumiu: leitura completa marca ausente_desde; leitura incompleta (lote com 404 ou menos ids que o total) não marca'`;
  - `'anúncio sem SKU: não cria produto nem ligação e soma em sem_sku'`;
  - `'loja sem catalogo (403 da rota): ERRO com a mensagem da rota, sem lançar'`; `'empresa sem conta (404): ERRO e conta indisponível'`; `'5xx: lança; na última tentativa grava ERRO e lança'`;
  - com o `conector` de mentira: `'busca sem fim: ERRO, sem lançar e nunca CONCLUIDA'`, `'id repetido entre ativos e pausados é lido uma vez'`, `'a busca esgota o scroll antes do 1º /items/bulk'`, `'nenhum scroll_id nem id aparece em log'` (espiar `console.error`);
  - `'conta com conexão direta é lida pela fábrica (transporte do ML)'`, reusando o apoio de `contas-diretas.int.test.ts`;
  - `'nova tentativa: total, lidos, sem_sku e erros recomeçam; criados e completados continuam'`; `'pedir duas vezes: a segunda não enfileira; NA_FILA há 40 min ainda espera a vez; além do prazo da fila libera'`; `'RODANDO sem atualização há 30 min libera um novo pedido'`; `'tarefa antiga (pedidaEm de outro pedido) termina sem mexer na linha'`; `'só o Gestor pede'`; `'semanal: só contas já importadas e ainda marcadas; NA_FILA ou RODANDO não ganha outra tarefa'`; `'modo api: importa pela conta ATIVA e liga ao balde A classificar'`;
  - unidade: `'ritmo: duas chamadas nunca com menos de 1 s (esperar falso)'`; `'tarefas: ml.catalogo expira em 7200 s e tem agenda semanal'`.
- [ ] **Passo 2:** `npm run test:int -- src/modules/mercado-livre/catalogo.int.test.ts` deve falhar.
- [ ] **Passo 3:** implementar. O manipulador: com `conta`, chama `importarCatalogoDaConta(ctx.db, conta, { pedidaEm, agora: ctx.agora, ultimaTentativa: ehUltimaTentativa('ml.catalogo', ctx.tentativa) })`; sem `conta`, chama `reimportarCatalogos`. `npm run build:scripts` (o worker mudou).
- [ ] **Passo 4:** passa, junto com `npm run test:int -- src/modules/fila` (se houver teste da lista de tarefas) e `npm run typecheck`.
- [ ] **Passo 5:** commit `feat(catalogo): tarefa ml.catalogo por conta, com ligação à empresa (extra)`.

### Tarefa 7: Cadastros › Produtos com filtro e empresas por produto

**Arquivos:**
- Modificar: `src/modules/catalogo/produtos.ts` (`listarProdutos` ganha `empresaId?` e devolve, por linha, as empresas via `empresasDoProduto`; o filtro é um `exists` em `produto_anuncio` sem `ausente_desde`), `produtos.int.test.ts`, `src/app/(app)/cadastros/produtos/page.tsx`
- Criar: `src/app/(app)/cadastros/produtos/FiltroEmpresa.tsx` (servidor, links em chip)
- Testes e2e: `tests/e2e/produtos-por-empresa.spec.ts`

- [ ] **Passo 1: Testes que falham:**
  - integração: `'listarProdutos com empresaId: só os produtos ligados à empresa; total e página acompanham'`; `'empresa fora do acesso do usuário é ignorada (volta a Todas)'`; `'produto ausente na empresa não entra no filtro'`; `'a linha traz as empresas do produto'`;
  - e2e (computador e celular; banco semeado direto, como `produtos-ml.spec.ts`): `'Fiscal filtra por empresa e vê só os dela'`, `'cada produto mostra em quais empresas está anunciado, e "pausado"'`, `'o filtro mantém a busca; sem rolagem lateral e alvos de 44 px'`.
- [ ] **Passo 2:** `npm run test:int -- src/modules/catalogo/produtos.int.test.ts` e `npx playwright test tests/e2e/produtos-por-empresa.spec.ts` falham.
- [ ] **Passo 3:** implementar. A página lê `?empresa=` (`primeiroValor`), valida contra as empresas do usuário e monta o `hrefDaPagina` mantendo busca e empresa.
- [ ] **Passo 4:** passam, mais `tests/e2e/cadastros.spec.ts` e `tests/e2e/produtos-ml.spec.ts` (a lista mudou); `npm run lint` e `npm run typecheck`.
- [ ] **Passo 5:** commit `feat(catalogo): filtro por empresa e empresas de cada produto em Cadastros (extra)`.

### Tarefa 8: Tela "Catálogo do Mercado Livre" (botão e andamento)

**Arquivos:**
- Criar: `src/app/(app)/cadastros/produtos/catalogo-ml/page.tsx` (`exigirPermissao('administrar')`) e `acoes.ts` (server action que chama `pedirImportacaoCatalogo`)
- Modificar: `src/app/(app)/cadastros/produtos/page.tsx` (cartão-link só do Gestor e só com o ML ligado) e `src/components/fiscal/AtualizarEnquantoProcessa.tsx` (prop opcional `texto`, padrão o de hoje)
- Testes e2e: `tests/e2e/bitbrain-catalogo.spec.ts` (modo Bitbrain) e `tests/e2e/catalogo-ml.spec.ts` (modo `api`/falso)

- [ ] **Passo 1: e2e que falham:**
  - Bitbrain: `'gestor importa o catálogo: as duas lojas concluídas com o resultado; a loja sem catálogo com a mensagem da rota'` (marcar as contas antes; esperar "Concluída em"; abrir Produtos, ver o SKU novo com foto, o filtro por empresa e o SKU comum às duas lojas com as duas empresas; sem rolagem lateral e alvos de 44 px);
  - Bitbrain: `'fiscal não vê o cartão-link e não abre a página'`;
  - `api`/falso: `'gestor importa a conta do ML'`, cartão "Conta do Mercado Livre", concluída; o singular "Importação pedida para 1 conta." e "1 erro" (o anúncio 404).
- [ ] **Passo 2:** `npx playwright test tests/e2e/catalogo-ml.spec.ts` e `npm run test:e2e:bitbrain -- tests/e2e/bitbrain-catalogo.spec.ts` devem falhar.
- [ ] **Passo 3:** implementar com os textos fixos. A página se atualiza sozinha só enquanto houver conta `NA_FILA`/`RODANDO`. `BOTAO_PRIMARIO` no botão.
- [ ] **Passo 4:** os e2e passam nos dois projetos; `npm run lint` e `npm run typecheck`.
- [ ] **Passo 5:** commit `feat(catalogo): tela Catálogo do Mercado Livre e botão Importar catálogo do ML (extra)`.

### Tarefa 9: Documentação e fechamento

**Arquivos:** `docs/superpowers/plans/2026-11-12-contrato-fases-2-6.md` (§10), `docs/superpowers/andamento.md`, `README.md`

- [ ] **Passo 1:** acrescentar a **emenda** depois da última (próximo número livre), no formato da E21: tarefa `ml.catalogo` (dados, 5 tentativas, 7.200 s, agenda `0 4 * * 1`); banco (`produto_anuncio`, `importacoes_catalogo_ml`, enum, migração 0032); interface (`ConectorMercadoLivre` ganha `buscarAnunciosDaConta` e `lerAnunciosEmLote`; a gravação aceita `{ catalogo: conta }` e devolve `semTitulo` e `produtoPorSku`; `listarProdutos` ganha `empresaId`; `AtualizarEnquantoProcessa` ganha `texto`); histórico (entidade `catalogo_ml`, chave `ml_catalogo_pedido`).
- [ ] **Passo 2:** atualizar o andamento (o que foi feito, as respostas do dono às dúvidas da spec §13, e os passos de produção abaixo) e o README.
- [ ] **Passo 3:** bateria final: `npm run typecheck`, `npm run lint`, `npm test`, integração dos arquivos tocados, e2e dos specs tocados (inclusive os dois novos) e `npm run build:scripts`.
- [ ] **Passo 4:** commit `docs: catálogo do ML por empresa (andamento, emenda) (extra)`.
- [ ] **Passo 5 (fora do código, com o usuário, só quando ele mandar publicar):** dump do banco; publicar a imagem (migração 0032, 33 no total; sem variável nova); importar **uma conta pequena** primeiro (HOW, 21 anúncios) e conferir os contadores, as ligações e algumas fotos; depois uma grande (Biociclo), depois as outras. Conferir `select count(*) from produto_anuncio group by empresa_id` e o ritmo no log (sem `scroll_id`).
