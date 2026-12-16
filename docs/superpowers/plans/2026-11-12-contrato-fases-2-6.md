# Contrato entre as Fases 2 a 6: dependências, dono dos arquivos, modelo de dados e interfaces

- **Data:** 2026-11-12. **Base:** `main` em 4640ae2 (Fases 0 e 1 prontas).
- **Fontes:** spec [2026-11-11-gestao-devolucoes-design.md](../specs/2026-11-11-gestao-devolucoes-design.md) (§5 a §14), pesquisas [focus-nfe.md](../../pesquisas/focus-nfe.md) e [fase-2-midia.md](../../pesquisas/fase-2-midia.md).
- **Para quem:** quem escreve e quem executa os planos das Fases 2 a 6. Os planos das Fases 2, 3 e 4 são escritos em paralelo e **seguem este contrato ao pé da letra** (nomes de tabela, coluna, enum, função, tarefa e arquivo).
- **Nomes dos planos:** `2026-11-12-fase-2-conferencia.md`, `2026-11-12-fase-3-mercado-livre.md`, `2026-11-12-fase-4-fiscal.md` (as Fases 5 e 6 vêm depois).
- **Emenda:** se uma fase precisar mudar algo deste contrato ou de um arquivo "congelado" (§3), a mudança vira um commit pequeno no `main` (contrato + código compartilhado) e cada worktree faz `git merge main`. Nenhuma fase muda sozinha um arquivo compartilhado.
- O que vai além do PDF/spec está marcado **(extra)**. Onde a spec é omissa, a escolha é a mais simples e está em §8.

## 1. Mapa de dependências

```
                 Fase P (no main: P1 isolamento de testes + P2 fundação compartilhada)
                /                     |                         \
   Fase 2 (conferência)      Fase 3 (Mercado Livre)       Fase 4 (fiscal)      ← implementação em paralelo
                \                     |                         /
                  merge 2  ───►  merge 3  ───►  merge 4
                                                   |
                                         Fase 5 (remessas)                      ← depois da 4
                                                   |
                                         Fase 6 (acabamento)                    ← depois de todas
```

| Fase | Precisa de | Entrega para |
|---|---|---|
| 2 Conferência | P2: fila, armazenamento, colunas de conferência, `evidencias`, `configuracoes` | 3: tarefa `ml.enviar-resultado` e as fotos; 4: itens com `destino`; 5: `destino`, `produto_recebido_id`, evidências; 6: mídias para o prazo de guarda |
| 3 Mercado Livre | P2: fila, armazenamento, tipos do conector, `evidencias`. Da Fase 2 só os **dados** do contrato (simulados por fábrica) | núcleo: devoluções `origem = API`; 4: `obterXmlNotaVenda`; 6: `ultima_sincronizacao_em`, contestações |
| 4 Fiscal | P2: fila, armazenamento, `configuracoes`, colunas `destino`/`motivo`. Da Fase 3 só o registro de conectores (devolve `null` até a 3 entrar) | 5: `EmissorNFe`, `solicitarEmissao`, configuração e regras fiscais, porta de lotes; 6: NF rejeitada, ambiente |
| 5 Remessas | **Código** da 4 já no `main` (emissão, efeitos da NF, porta de lotes); 2 no `main` para o link das evidências | 6: `SEM_FORNECEDOR`, lotes FINALIZADO |
| 6 Acabamento | 2 a 5 no `main` (o painel e o prazo de guarda leem tudo) | produção |

**Veredito:**
- **Em paralelo: Fases 2, 3 e 4**, depois da Fase P. Cada uma depende das outras só por dados e assinaturas fixadas aqui; nos testes, o estado que outra fase produziria é criado por fábrica.
- **Não paralela: Fase 5.** A NF de remessa usa o emissor, a fila `nfe.*` e o ciclo de vida da Fase 4, e a alocação em lote acontece dentro da autorização da NF de devolução. Simular tudo isso por contrato custaria mais do que esperar.
- **Não paralela: Fase 6.** Painel, Falhas e prazo de guarda leem as tabelas de todas as fases.
- Opcional: as partes da 6 que não leem nada novo (backup, cabeçalhos de segurança, limite de login por IP, `/saude` com 503) podem rodar junto com a 5 numa quarta worktree.

## 2. Fase P (no `main`, antes de criar as worktrees)

### P1. Isolamento de testes (mínimo)
1. `tests/e2e/dados.ts`: carrega o `.env` no topo (`if (existsSync('.env')) process.loadEnvFile('.env')`) e usa `export const PORTA_E2E = Number(process.env.PORTA_E2E || 3100)`. O `.env` precisa ser lido ali porque o `playwright.config.ts` importa `dados.ts` **antes** da linha que carrega o `.env`.
2. `tests/helpers/db.ts`: `urlBancoTeste()` recusa uma URL cujo banco não seja `devolucoes_test` ou `devolucoes_test_f<N>` (o `limparTabelas` nunca apaga o banco de desenvolvimento). `tests/setup/int-global-setup.ts`, `tests/e2e/global-setup.ts` e `tests/e2e/apoio.ts` passam a usar `urlBancoTeste()`.
3. `.env.example`: `PORTA_E2E=3100`. README: uma seção curta "Worktrees das fases" com a tabela da §6.

### P2. Fundação compartilhada
Fica no plano da Fase 2 como **"Parte A (main)"**: é executada, revisada e mergeada no `main` antes de criar as worktrees. As Fases 3 e 4 partem desse `main`.
1. **Migração `0006_fundacao`** com o modelo da §4.1 (colunas novas em `devolucoes` e `itens_devolucao`, tabelas `evidencias` e `configuracoes`, enums novos).
2. **Arquivos de schema vazios** (`export {};`) para as fases seguintes: `src/db/schema/mercado-livre.ts`, `fiscal.ts`, `lotes.ts`, e as linhas `export * from` de todos eles (e de `evidencias.ts` e `configuracoes.ts`) no `src/db/schema/index.ts`.
3. **Vocabulário** (§4.5), `src/modules/devolucoes/transicoes-item.ts` (§4.6) e o histórico (§4.7: entidades novas e os arquivos de rótulos já preenchidos).
4. **Fila e worker** (§5.1): `pg-boss@12.38.0` (§10, E6), `src/modules/fila/`, `src/worker/`, `scripts/worker.ts`, script `npm run worker`, `build:scripts` gera também `dist/worker.mjs`; `/saude` também confere a fila.
5. **Armazenamento** (§5.2): interface, disco, memória e a rota `src/app/api/arquivos/route.ts` (links temporários do modo disco).
6. **Conectores** (§5.3): tipos de `MarketplaceConnector` e `registro.ts` que devolve `null`.
7. `src/modules/configuracoes/ler.ts`: `lerConfiguracao(db)` (§5.6).
8. **Variáveis de ambiente** (§3, linha `.env`): todas declaradas em `src/lib/env.ts`, `.env.example` e `.env.producao.example`. `.gitignore`: `/.dados/` e `/.dados-e2e/`.
9. **Esqueletos de tela** (cada um vira de uma fase só):
   - detalhe da devolução: `src/app/(app)/fluxo/devolucoes/[codigo]/secoes/{SecaoConferencia,SecaoMercadoLivre,SecaoFiscal,SecaoLote}.tsx`, componentes de servidor assíncronos com `props: { devolucaoId: string; codigo: string; status: StatusDevolucao; usuario: UsuarioSessao }`, que devolvem `null`. A página os chama nessa ordem, entre "Itens" e "Histórico". Cada seção busca os próprios dados.
   - Configurações: cartões para `/configuracoes/conferencia` ("Conferência e mídias"), `/configuracoes/mercado-livre`, `/configuracoes/fiscal` e `/configuracoes/falhas`, cada um com uma página `EmBreve`.
   - `src/components/EtapasCelular.tsx` ganha a prop opcional `conteudoEtapa?: Partial<Record<number, ReactNode>>`, mostrada no **topo** da etapa escolhida (logo abaixo do título, antes dos cartões). A Fase 4 a usa na etapa 4 (§10, E5).
10. **Testes:** `vitest.int.config.mts` ganha `setupFiles: ['tests/setup/int-setup.ts']`, que instala os falsos por padrão (fila em memória, armazenamento em memória, conectores `null`). O `tests/e2e/global-setup.ts` sobe o worker (`node --import tsx scripts/worker.ts`, com o banco de testes e os falsos) e devolve a função que o encerra.
11. **Docker:** serviço `worker` no `docker-compose.prod.yml` (mesma imagem, `command: ["node", "dist/worker.mjs"]`, sem migrar, `memory: 1g`). `package.json`: `"engines": { "node": ">=24" }`. `globals.css`: só **conferir** o `:focus-visible` (já existe desde a Fase 1; §10, E7).

## 3. Dono de cada arquivo compartilhado (uma regra por arquivo)

"Congelado" = só muda por emenda no `main`. "Dono na janela" = a única fase que edita o arquivo enquanto 2, 3 e 4 correm em paralelo.

| Arquivo | Regra |
|---|---|
| `src/db/schema/index.ts` | Congelado depois da P2: a P2 já exporta todos os arquivos de schema (os das fases seguintes nascem vazios). Cada fase escreve **só no próprio arquivo**: 2 → `evidencias.ts`, 3 → `mercado-livre.ts`, 4 → `fiscal.ts`, 5 → `lotes.ts`. |
| `src/db/schema/devolucoes.ts`, `catalogo.ts`, `auth.ts` | Congelados na janela (as colunas das Fases 2 a 4 entram na P2). A Fase 5 acrescenta `lote_id` e `resultado_fornecedor` (já fora da janela). `notificacoes.ts`: dono a Fase 3. |
| Numeração das migrações | A P2 cria a 0006. Na branch, cada fase gera migrações à vontade; **antes do merge** elas são descartadas e regeneradas numa só, na ordem fixa 2 → 3 → 4 (procedimento abaixo). Nenhuma fase acrescenta valor a um enum que já existe. |
| `ROTULO_ACAO` (`src/modules/historico/eventos.ts`) | Vira a junção de `src/modules/historico/rotulos/{base,conferencia,mercado-livre,fiscal,lotes,acabamento}.ts`. A P2 cria os arquivos já com as chaves reservadas da §4.7, que incluem todas as chaves usadas pelos planos das Fases 2, 3 e 4. Depois da P2 os seis arquivos ficam **congelados**: chave nova = emenda no `main`, com o prefixo da fase (§10, E3). |
| `STATUS_*` e `REGRAS_TRANSICAO` (`dominio.ts`, `transicoes.ts`) | Congelados: os status das devoluções e dos itens já estão completos, e a tabela da §5.2 da spec já está toda em `REGRAS_TRANSICAO`. As transições dos itens nascem completas na P2 (`transicoes-item.ts`). Cada fase só **usa** as linhas que são dela (§4.6). |
| `NavAbas.tsx`, `ABAS`/`MATRIZ` (`permissoes.ts`) | Congelados: as 5 abas e as 5 ações da spec §6.9 já existem. As fases trocam só a página atrás da aba: `/contestacoes/page.tsx` é da 3, `/lotes/page.tsx` da 5. |
| `tests/e2e/global-setup.ts`, `apoio.ts`, `dados.ts` | Congelados depois da P1/P2. Os dados de cada spec são criados no próprio spec, com `tests/helpers/fabricas-<area>.ts` e `tests/e2e/apoio-<area>.ts` da fase (`conferencia`, `ml`, `fiscal`, `lotes`). `tests/helpers/fabricas.ts` também fica congelado. |
| `.env.example`, `.env.producao.example`, `src/lib/env.ts` | Congelados: a P2 declara todas as variáveis (lista abaixo). Variável nova = emenda. |
| `package.json` e `package-lock.json` | `scripts` congelados depois da P2. Dependências: cada fase instala só as suas, com versão exata (`npm install x@versão --save-exact`). No merge, **nunca juntar o lockfile à mão**: pegar o `package.json` e o `package-lock.json` do `main` e rodar de novo o `npm install --save-exact` com a lista de dependências do plano da fase. |
| `Dockerfile`, `docker-compose.prod.yml`, `docker/nginx/devolucoes.conf`, `next.config.ts` | A P2 cria o serviço `worker`. Na janela, dono a **Fase 2** (ffmpeg, `fonts-dejavu-core`, cópia de `sharp`/`@img`, volume `/data`, `MALLOC_ARENA_MAX=2`, `location /api/midia/` no nginx). As Fases 3 e 4 não mexem (só JavaScript e `fetch`). A 6 acrescenta o backup. |
| Detalhe da devolução (`[codigo]/page.tsx`, `detalhe.ts`) | Congelados depois da P2. Cada fase preenche só a sua `secoes/Secao*.tsx`. |
| `fluxo/etapa/[numero]/page.tsx` | Dono na janela: Fase 2 (botões das etapas 2 e 3). A Fase 4 cria a rota estática `fluxo/etapa/4/page.tsx` e a 5 cria `fluxo/etapa/5/page.tsx`: a pasta estática tem prioridade sobre `[numero]`. |
| `busca.ts`, `filtros.ts`, `selos.ts`, `quadro.ts`, `CartaoDevolucao.tsx`, `QuadroFluxo.tsx`, `fluxo/page.tsx` | Dono na janela: **Fase 4** (opção `destino` na busca e a divisão Estoque Bom / Estoque Problema da coluna 4). A P2 acrescenta `ean_lido` ao filtro "Código de Barras / Serial Number". A 6 mexe depois (alertas no painel). |
| `criar.ts` | Dono na janela: Fase 3 (§5.5). `recebimento.ts` e `fluxo/recebimento/*`: Fase 2 (Fotos 1 e 2 do pacote não identificado). |
| `configuracoes/page.tsx` | Congelado depois da P2. Cada fase troca só a sua subpágina (`conferencia` 2, `mercado-livre` 3, `fiscal` 4, `falhas` 6). |
| `src/components/*` existentes, `globals.css`, `layout.tsx`, `manifest.ts` | Somente leitura na janela, exceto `manifest.ts` e o service worker, que são da Fase 2 (modo offline). Componentes novos vão em `src/components/<area>/`. |
| `README.md` | Só quem integra edita, depois de cada merge. |

**Variáveis de ambiente (todas na P2; com `NODE_ENV=production`, `falso` é recusado pelo `lerEnv`, a menos que `PERMITIR_FALSOS=1`; §10, E1):**
`PORTA_E2E` · `PERMITIR_FALSOS` (`1` libera os falsos num build de produção; só o `webServer.env` do `playwright.config.ts` e o worker do e2e definem; nunca no `.env` nem na VPS) · mídia (2): `ARMAZENAMENTO` (`disco` ou `s3`), `MIDIA_DIR` (padrão `.dados/midia`), `MIDIA_TMP_DIR` (padrão `.dados/tmp`), `SEGREDO_LINKS`, `S3_ENDPOINT`, `S3_REGIAO`, `S3_BUCKET`, `S3_CHAVE_ID`, `S3_CHAVE_SECRETA`, `FFMPEG_PATH`, `FFPROBE_PATH` · ML (3): `ML_CONECTOR` (`api` ou `falso`), `ML_CLIENT_ID`, `ML_CLIENT_SECRET`, `ML_REDIRECT_URI`, `ML_USAR_PKCE`, `CHAVE_CRIPTOGRAFIA` (32 bytes em base64, AES-256-GCM) · Focus (4): `EMISSOR_NFE` (`focus` ou `falso`), `FOCUS_TOKEN_HOMOLOGACAO`, `FOCUS_TOKEN_PRODUCAO`. Em desenvolvimento, `.env.example` traz `ML_CONECTOR=falso`, `EMISSOR_NFE=falso` e `ARMAZENAMENTO=disco`.

**Procedimento das migrações antes do merge** (na worktree da fase, Git Bash):
```bash
git merge main                                     # traz as fases já mergeadas
git rm -rq drizzle && git checkout main -- drizzle # descarta as migrações da branch e volta às do main
npm run db:gerar -- --name fase3_mercado_livre     # uma migração só, com o diff do schema da fase
# se houver SQL à mão: npx drizzle-kit generate --custom --name fase3_dados e colar o conteúdo de src/db/sql-manual/fase3.sql
# recriar o banco de testes da fase (§6) e rodar a suíte inteira; depois commitar drizzle/
```
SQL escrito à mão (raro: dados iniciais, trava especial) fica guardado em `src/db/sql-manual/fase<N>.sql`, porque a migração gerada é descartada a cada regeneração. Nomes: `fase2_conferencia`, `fase3_mercado_livre`, `fase4_fiscal`, `fase5_remessas`, `fase6_acabamento`.

## 4. Modelo de dados das Fases 2 a 5 (fixo)

Convenções da Fase 1: tabela e coluna em `snake_case`, propriedade TypeScript em `camelCase`, `uuid` com `defaultRandom()`, datas `timestamptz`. Enums nascem de listas `as const` nos arquivos de domínio, que o schema importa por **caminho relativo** (nunca `@/`).

### 4.1 Na P2 (migração 0006)
```
enum destino_item            BOM, PROBLEMA
enum motivo_item             AVARIADO, USADO, DIVERGENTE, INCOMPLETO, COM_DEFEITO, AUSENTE, OUTRO
enum tipo_evidencia          FOTO_1_ETIQUETA, FOTO_2_EMBALAGEM, FOTO_3_PRODUTO, FOTO_4_CODIGO_SERIAL, VIDEO_PROVA, EXTRA
enum situacao_processamento  RECEBIDA, PROCESSANDO, PRONTA, FALHOU, APAGADA
enum video_obrigatorio       SEMPRE, SO_PROBLEMA
enum regime_tributario       SIMPLES, PRESUMIDO, REAL
enum ambiente_nfe            HOMOLOGACAO, PRODUCAO

devolucoes (+)
  conferente_id            uuid → usuarios (set null)   trava da conferência (spec §5.1, §11); fica gravado depois de concluir
  conferencia_iniciada_em  timestamptz
  conferida_em             timestamptz                  EM_CONFERENCIA → AGUARDANDO_NF
  concluida_em             timestamptz                  → CONCLUIDA

itens_devolucao (+)
  produto_recebido_id uuid → produtos (set null); ean_lido text
  lote_fabricacao text     o "Lote" da Foto 4 (não confundir com o lote de remessa)
  validade text            como está impresso (ex.: 12/2027)
  destino destino_item     vazio até a decisão; vazio também quando AUSENTE
  motivo motivo_item; observacao text
  check itens_destino_motivo: (destino = BOM e motivo vazio) ou (destino = PROBLEMA e motivo preenchido e ≠ AUSENTE)
                              ou (destino vazio e (motivo vazio ou motivo = AUSENTE))

evidencias (nova; src/db/schema/evidencias.ts)
  id uuid pk; devolucao_id uuid not null → devolucoes (cascade)
  item_id uuid → itens_devolucao (cascade)        obrigatório só em FOTO_3 e FOTO_4 (check)
  tipo tipo_evidencia not null; tipo_conteudo text not null (image/jpeg, video/mp4, video/quicktime...)
  caminho text                 chave no armazenamento final (vazio até PRONTA)
  caminho_temporario text      arquivo do upload em MIDIA_TMP_DIR, até o processamento
  provedor text                'disco' ou 's3', onde está o `caminho`
  tamanho_original bigint not null; tamanho bigint (do arquivo final)
  sha256_original text not null (calculado ao terminar o upload, spec §9); sha256_final text
  situacao_processamento situacao_processamento not null default RECEBIDA; erro_processamento text
  id_cliente uuid not null unique              idempotência do envio pelo celular
  enviado_por uuid → usuarios (set null); enviado_em timestamptz not null default now(); processado_em timestamptz
  índices únicos: (devolucao_id, tipo) onde item_id vazio e tipo ≠ EXTRA; (item_id, tipo) onde item_id preenchido

configuracoes (nova, uma linha só; src/db/schema/configuracoes.ts)
  id smallint pk default 1, check id = 1
  razao_social, cnpj, ie, logradouro, numero, complemento, bairro, cidade, uf, cep   text
  regime_tributario regime_tributario (vazio até o Gestor escolher); serie_nfe text (ex.: '2')
  ambiente_nfe ambiente_nfe not null default HOMOLOGACAO
  video_obrigatorio video_obrigatorio not null default SEMPRE; meses_retencao_midia integer not null default 12
  atualizado_por uuid → usuarios (set null); atualizado_em timestamptz
```
O "provedor de armazenamento" da spec §5.1 não vira coluna: vem de `ARMAZENAMENTO` no `.env` (as credenciais ficam lá), e a tela só mostra o valor (§8, D2).

### 4.2 Fase 3 (`src/db/schema/mercado-livre.ts`)
```
enum situacao_conta      ATIVA, RECONECTAR
enum status_contestacao  AGUARDANDO_GESTOR, ENVIADA, FALHOU

contas_marketplace
  id uuid pk; canal canal not null; seller_id text not null
  access_token text not null; refresh_token text not null      cifrados com AES-256-GCM (CHAVE_CRIPTOGRAFIA)
  expira_em timestamptz not null; situacao situacao_conta not null default ATIVA; escopo text
  ultima_sincronizacao_em timestamptz        alerta "sincronização parada há mais de 1h" (spec §11)
  conectada_por uuid → usuarios; conectada_em, atualizada_em timestamptz
  único (canal, seller_id)

contestacoes_canal
  id uuid pk; devolucao_id uuid not null unique → devolucoes (cascade)
  motivo_canal text not null (SRF2 a SRF6); mensagem text not null
  evidencias uuid[] not null default '{}'    ids de `evidencias` (só fotos; o vídeo não vai ao ML)
  prazo timestamptz; status status_contestacao not null default AGUARDANDO_GESTOR
  revisado_por uuid → usuarios; erro text; criada_em, enviada_em, atualizada_em timestamptz

reclamacoes_ml                               estado da sincronização (o "mapeamento" da spec §14)
  claim_id text pk; return_id text; subtipo text; status_reclamacao text; status_devolucao text
  devolucao_id uuid → devolucoes (set null)  vazio para `low_cost` (só consulta, spec §7.3)
  atualizada_no_ml_em timestamptz; sincronizada_em timestamptz not null
```

### 4.3 Fase 4 (`src/db/schema/fiscal.ts`)
```
enum tipo_nota           DEVOLUCAO_VENDA, REMESSA_CONSERTO, REMESSA_TROCA_GARANTIA
enum situacao_nota       PROCESSANDO, AUTORIZADA, REJEITADA, CANCELADA
enum operacao_fiscal     DENTRO_ESTADO, FORA_ESTADO
enum origem_nota_venda   MERCADO_LIVRE, ANEXO

notas_fiscais
  id uuid pk; tipo tipo_nota not null
  devolucao_id uuid → devolucoes; lote_id uuid (a FK para `lotes` entra na Fase 5)
  check: exatamente um de devolucao_id e lote_id
  ambiente ambiente_nfe not null; serie text; numero text; chave text unique
  chaves_referenciadas text[] not null default '{}'
  situacao situacao_nota not null default PROCESSANDO; motivo_rejeicao text
  referencia_emissor text not null unique    o `ref` da Focus = id sem hífens (só letras e números)
  xml_caminho, danfe_caminho, xml_cancelamento_caminho text; justificativa_cancelamento text
  emitida_por uuid → usuarios; criada_em, autorizada_em, cancelada_em, atualizada_em timestamptz
  únicos parciais: (devolucao_id) e (lote_id) onde situacao ≠ CANCELADA   "uma NF por devolução" (spec §6.4)

notas_venda                                  XML da NF de venda (spec §7.5)
  id uuid pk; devolucao_id uuid not null → devolucoes (cascade); chave text not null
  origem origem_nota_venda not null; xml_caminho text not null
  destinatario jsonb not null    só o necessário à NF (nome, CPF/CNPJ, IE e indicador, endereço, UF) — LGPD
  itens jsonb not null           código, EAN, descrição, NCM, unidade, quantidade, valor unitário, tributos por unidade
  emitida_em timestamptz; anexada_por uuid → usuarios; criada_em timestamptz
  único (devolucao_id, chave)

regras_fiscais                               spec §5.1 RegraFiscal e §8.2
  id uuid pk; tipo_nota tipo_nota not null; operacao operacao_fiscal not null
  cfop text not null; icms_situacao_tributaria text not null (CSOSN no Simples, CST no Presumido e Real)
  pis_situacao_tributaria text not null; cofins_situacao_tributaria text not null
  natureza_operacao text not null; informacoes_complementares text
  atualizado_por uuid; atualizado_em timestamptz; único (tipo_nota, operacao)
```

### 4.4 Fase 5 (`src/db/schema/lotes.ts`, fixado agora para a Fase 4 não precisar adivinhar)
```
enum tipo_lote             CONSERTO, TROCA, GARANTIA
enum status_lote           ABERTO, FECHADO, NF_EMITIDA, ENVIADO, FINALIZADO
enum resultado_fornecedor  TROCADO, CONSERTADO, CREDITO, DESCARTADO, DEVOLVIDO_SEM_SOLUCAO

lotes
  id uuid pk; numero bigserial unique; codigo text gerado 'LOT-' + 6 dígitos (como o DEV)
  fornecedor_id uuid not null → fornecedores (restrict); tipo tipo_lote (definido ao fechar)
  status status_lote not null default ABERTO; rastreio_envio text; nota_fiscal_id uuid → notas_fiscais (set null)
  criado_em, fechado_em, enviado_em, finalizado_em, atualizado_em timestamptz; fechado_por uuid
  único parcial (fornecedor_id) onde status = ABERTO   "no máximo um lote ABERTO por fornecedor"
itens_devolucao (+)  lote_id uuid → lotes (set null) com índice; resultado_fornecedor resultado_fornecedor
notas_fiscais        lote_id ganha a FK → lotes
```
Tipo do lote → tipo da NF: CONSERTO → REMESSA_CONSERTO; TROCA e GARANTIA → REMESSA_TROCA_GARANTIA. A lista consolidada (PDF e Excel) é gerada na hora, sem tabela.

### 4.5 Vocabulário (arquivos de domínio e rótulos de tela)
- P2, `src/modules/devolucoes/dominio.ts`: `DESTINOS_ITEM`, `type DestinoItem`, `ROTULO_DESTINO` (**"Estoque Bom"**, **"Estoque Problema"**) e `MOTIVOS_ITEM`, `type MotivoItem`, `ROTULO_MOTIVO` (Avariado, Usado, Divergente, Incompleto, Com defeito, Ausente, Outro).
- P2, `src/modules/midia/dominio.ts`: `TIPOS_EVIDENCIA`, `type TipoEvidencia`, `ROTULO_EVIDENCIA` (**"Foto 1"**, **"Foto 2"**, **"Foto 3"**, **"Foto 4"**, **"Vídeo de Prova"**, "Extra": os nomes do PDF); `SITUACOES_PROCESSAMENTO`, `type SituacaoProcessamento`.
- P2, `src/modules/configuracoes/dominio.ts`: `VIDEO_OBRIGATORIO`, `REGIMES_TRIBUTARIOS` + `type RegimeTributario` + `ROTULO_REGIME`, `AMBIENTES_NFE` + `type AmbienteNfe` + `ROTULO_AMBIENTE` ("Homologação (sem valor fiscal)", "Produção"). Os enums do schema: `destinoItemEnum`, `motivoItemEnum`, `tipoEvidenciaEnum`, `situacaoProcessamentoEnum`, `videoObrigatorioEnum`, `regimeTributarioEnum`, `ambienteNfeEnum` (este em `src/db/schema/configuracoes.ts`; a Fase 4 importa dali para `notas_fiscais.ambiente`).
- P2, `src/modules/configuracoes/ler.ts`: `type Configuracao` = a linha de `configuracoes` em camelCase (`razaoSocial`, `cnpj`, `ie`, `logradouro`, `numero`, `complemento`, `bairro`, `cidade`, `uf`, `cep`, `regimeTributario`, `serieNfe`, `ambienteNfe`, `videoObrigatorio`, `mesesRetencaoMidia`, `atualizadoPor`, `atualizadoEm`), `CONFIGURACAO_PADRAO`, `lerConfiguracao(db)`.
- Nenhuma fase redefine estes nomes: reexporta ou importa (§10, E2).
- 3: `src/modules/mercado-livre/dominio.ts` · 4: `src/modules/fiscal/dominio.ts` · 5: `src/modules/lotes/dominio.ts`.

### 4.6 Status e transições
- **Devolução:** nada novo. Quem implementa cada linha já existente de `REGRAS_TRANSICAO`:
  - AGUARDANDO_CONFERENCIA → EM_CONFERENCIA, EM_CONFERENCIA → AGUARDANDO_CONFERENCIA (desistir, ou o Gestor libera a trava), EM_CONFERENCIA → AGUARDANDO_NF: **Fase 2**.
  - AGUARDANDO_NF → CONCLUIDA: **Fase 2** quando todos os itens são AUSENTE (na mesma transação da conclusão, em dois passos); **Fase 4** quando a NF é autorizada.
  - CONCLUIDA → AGUARDANDO_NF (NF cancelada): **Fase 4**.
  - (nova) → PENDENTE_CHEGADA pelo SISTEMA, PENDENTE_CHEGADA → CANCELADA, EXTRAVIADA ou NO_CD_MARKETPLACE pelo SISTEMA, e NO_CD_MARKETPLACE → PENDENTE_CHEGADA: **Fase 3**.
  - Status do ML que muda depois da chegada física não muda o status: só grava o evento `ml_status_apos_chegada` (o alerta é da Fase 6).
- **Item** (`REGRAS_TRANSICAO_ITEM` e `exigirTransicaoItem(p: { de: StatusItem; para: StatusItem; ator: Ator })` em `transicoes-item.ts`, criados completos na P2):

| De | Para | Gatilho | Atores | Fase |
|---|---|---|---|---|
| PENDENTE | AGUARDANDO_NF | conclusão da conferência, destino BOM ou PROBLEMA | Operador, Gestor | 2 |
| PENDENTE | AUSENTE | conclusão da conferência, motivo AUSENTE | Operador, Gestor | 2 |
| AGUARDANDO_NF | DISPONIVEL_VENDA | NF de devolução autorizada, destino BOM | sistema | 4 |
| DISPONIVEL_VENDA | AGUARDANDO_NF | NF de devolução cancelada | sistema | 4 |
| AGUARDANDO_NF | EM_LOTE ou SEM_FORNECEDOR | NF de devolução autorizada, destino PROBLEMA (pela porta de lotes) | sistema | 5 |
| SEM_FORNECEDOR | EM_LOTE | produto ou fornecedor associado | Fiscal, Gestor, sistema | 5 |
| EM_LOTE ou SEM_FORNECEDOR | AGUARDANDO_NF | NF de devolução cancelada (só com o lote ainda ABERTO) | sistema | 5 |
| EM_LOTE | ENVIADO | Registrar envio do lote | Fiscal, Gestor | 5 |
| ENVIADO | RESOLVIDO | Registrar resultado (`resultado_fornecedor`) | Fiscal, Gestor | 5 |

- Durante a conferência o item continua PENDENTE (destino, motivo e campos podem ser gravados e trocados); só a conclusão muda o status.
- **Nota fiscal** (Fase 4, spec §5.5): (nova) → PROCESSANDO → AUTORIZADA ou REJEITADA; REJEITADA → PROCESSANDO (corrigir e reenviar, mesmo `ref`); AUTORIZADA → CANCELADA.
- **Lote** (Fase 5, spec §5.4): (novo) → ABERTO (sistema); ABERTO ⇄ FECHADO (Fiscal; o tipo é escolhido ao fechar; reabrir só antes da NF); FECHADO → NF_EMITIDA (sistema, NF de remessa autorizada); NF_EMITIDA → FECHADO (sistema, NF de remessa cancelada); NF_EMITIDA → ENVIADO (Fiscal, "Registrar envio"); ENVIADO → FINALIZADO (sistema, todos os itens RESOLVIDO).
- **Contestação** (Fase 3): (nova) → AGUARDANDO_GESTOR (sistema, ao fim da conferência); AGUARDANDO_GESTOR → ENVIADA ou FALHOU (tarefa de envio); FALHOU → AGUARDANDO_GESTOR (o Gestor revisa e tenta de novo).
- **Conta do marketplace** (Fase 3): ATIVA ⇄ RECONECTAR (spec §7.1).

### 4.7 Histórico
- `EntidadeHistorico` (P2): `'devolucao' | 'item' | 'usuario' | 'configuracao' | 'conta_marketplace' | 'contestacao' | 'nota_fiscal' | 'lote'`. Evidência registra evento na **devolução**, com `dados: { evidenciaId, tipo, itemId, sha256_original/sha256_final }`.
- Chaves reservadas (a P2 cria todas com o rótulo; chave nova só com o prefixo da fase):
  - `base.ts`: as atuais, mais `item_status` ("Status do item alterado"), `concluida` ("Devolução concluída"), `configuracao_alterada` ("Configuração alterada").
  - `conferencia.ts` (2): `conferencia_iniciada`, `conferencia_interrompida`, `conferencia_trava_liberada`, `conferencia_concluida`, `item_conferido`, `evidencia_enviada`, `evidencia_processada`, `evidencia_refeita`, `evidencia_falhou`.
  - `mercado-livre.ts` (3): `ml_vinculada`, `ml_status_atualizado`, `ml_entregue`, `ml_no_cd`, `ml_reenviada_ao_vendedor`, `ml_status_apos_chegada`, `ml_resultado_ok_enviado`, `ml_resultado_ok_recusado`, `ml_resultado_sem_vinculo`, `ml_conta_conectada`, `ml_conta_reconectar`, `ml_conta_desconectada`, `contestacao_criada`, `contestacao_revisada`, `contestacao_enviada`, `contestacao_falhou`.
  - `fiscal.ts` (4): `nf_solicitada`, `nf_autorizada`, `nf_rejeitada`, `nf_reenviada`, `nf_cancelada`, `nf_item_escolhido`, `nota_venda_anexada`, `nota_venda_obtida_ml`, `nota_venda_removida`, `devolucao_reaberta`.
  - Nomes dos exports (um por arquivo, `Record<string, string>`): `ROTULOS_BASE`, `ROTULOS_CONFERENCIA`, `ROTULOS_MERCADO_LIVRE`, `ROTULOS_FISCAL`, `ROTULOS_LOTES`, `ROTULOS_ACABAMENTO`. `ROTULO_ACAO` (em `eventos.ts`) é a junção deles.
  - `lotes.ts` (5): `lote_criado`, `lote_item_incluido`, `lote_item_movido`, `lote_fechado`, `lote_reaberto`, `lote_enviado`, `lote_resultado_registrado`, `lote_finalizado`.
  - `acabamento.ts` (6): `midia_apagada_retencao`, `tarefa_reenviada`.

## 5. Interfaces entre as fases (assinaturas exatas)

Regra da spec §4.3: o núcleo nunca chama API externa direto. Os serviços externos (ML, Focus NFe, B2) ficam atrás de interfaces, e as implementações falsas ficam em `src/` (o e2e roda o servidor e o worker de verdade). O usuário liga as contas reais no fim.

### 5.1 Fila e worker (P2)
```ts
// src/modules/fila/tarefas.ts
export type DadosTarefa = {
  'midia.processar-foto': { evidenciaId: string };            // 2: hash, carimbo (extra), envio ao armazenamento final
  'midia.transcodificar': { evidenciaId: string };            // 2: ffmpeg H.264 720p (spec §9)
  'limpeza.temporarios': Record<string, never>;               // 2 (extra): uploads tus abandonados e importações não confirmadas
  'ml.sincronizar-reclamacao': { claimId: string };           // 3
  'ml.varredura': Record<string, never>;                      // 3
  'ml.renovar-token': Record<string, never>;                  // 3
  'ml.enviar-resultado': { devolucaoId: string };             // 3 (enviada pela 2 ao concluir)
  'ml.enviar-contestacao': { contestacaoId: string };         // 3
  'nfe.emitir': { notaFiscalId: string };                     // 4
  'nfe.consultar': { notaFiscalId: string; consulta: number };// 4 (reagenda a si mesma com espera crescente)
  'lotes.alocar-pendentes': Record<string, never>;            // 5 (uma vez, na subida do worker)
  'midia.retencao': Record<string, never>;                    // 6
};
export type NomeTarefa = keyof DadosTarefa;
export const CONFIG_TAREFAS: Record<NomeTarefa, { tentativas: number; expiraEmSegundos: number; agenda?: string }>;
// agendas (fuso America/Sao_Paulo): ml.varredura '*/15 * * * *'; ml.renovar-token '0 */5 * * *';
// limpeza.temporarios '30 3 * * *'; midia.retencao '0 3 * * *'. midia.transcodificar expira em 3600 s; o resto em 300 s.
// tentativas: 5 em todas (spec §11), o que no pg-boss é retryLimit = 4 (a P2 confirma a contagem num teste).

// src/modules/fila/fila.ts
export type OpcoesEnvio = { tx?: DbOuTx; chaveUnica?: string; iniciarEm?: Date };
export interface Fila {
  enviar<N extends NomeTarefa>(nome: N, dados: DadosTarefa[N], opcoes?: OpcoesEnvio): Promise<void>;
}
export function obterFila(): Fila;                       // pg-boss; cria as filas de CONFIG_TAREFAS (idempotente)
export function definirFilaParaTestes(f: Fila | null): void;
export class FilaMemoria implements Fila { readonly enviadas: { nome: NomeTarefa; dados: unknown; opcoes?: OpcoesEnvio }[] }
// FilaMemoria: um item por envio, na ordem; sem `opcoes`, o item não tem a chave `opcoes`. Não deduplica por chaveUnica.
// chaveUnica (E4): vira o id fixo do job no pg-boss (idDoJob(nome, chave)). Um 2º envio com a mesma (tarefa, chave) é
// ignorado ENQUANTO o job existir, inclusive depois de concluído (o pg-boss só apaga o job dias depois).
// Use-a só para "uma vez por evento"; um reenvio legítimo (outra rodada, outro pedido do usuário) usa uma chave nova.

// src/worker/tipos.ts
export type ContextoTarefa = { db: Db; fila: Fila; agora: Date; tentativa: number };   // tentativa começa em 1; a última é CONFIG_TAREFAS[nome].tentativas (5)
export type Manipulador<N extends NomeTarefa> = (dados: DadosTarefa[N], ctx: ContextoTarefa) => Promise<void>;
export type Manipuladores = { [N in NomeTarefa]?: Manipulador<N> };
// src/worker/manipuladores/{midia,mercado-livre,fiscal,lotes,acabamento}.ts: `export const manipuladores<Area>: Manipuladores = {}`
//   nomes exatos: manipuladoresMidia, manipuladoresMercadoLivre, manipuladoresFiscal, manipuladoresLotes, manipuladoresAcabamento
//   (o src/worker/index.ts da P2 já importa os cinco; a fase só troca o objeto do próprio arquivo)
```
- Cada fase só preenche o seu arquivo de manipuladores; o `src/worker/index.ts` (P2) junta todos, chama `work()` para quem tem manipulador e agenda as tarefas com `agenda`.
- **Manipulador idempotente:** pode rodar duas vezes; se a entidade não existe mais (ex.: banco de testes esvaziado), termina sem erro. Lançar exceção = nova tentativa. Erro definitivo de negócio (ex.: SEFAZ rejeitou) não lança: grava o resultado no domínio.
- `tx` em `enviar` põe o envio na mesma transação (adaptador `db` do pg-boss sobre o postgres.js). Se a P2 não conseguir, o envio vai logo depois do commit e o manipulador continua idempotente.

### 5.2 Armazenamento (P2, nome da spec §4.3: `ArmazenamentoArquivos`)
```ts
// src/modules/midia/armazenamento.ts
export interface ArmazenamentoArquivos {
  salvar(caminho: string, conteudo: Readable, opcoes?: { tipoConteudo?: string; tamanho?: number }): Promise<void>;
  ler(caminho: string): Promise<Readable>;
  urlTemporaria(caminho: string, segundos: number): Promise<string>;   // spec §9: 10 min; nunca público
  apagar(caminho: string): Promise<void>;
  existe(caminho: string): Promise<boolean>;
}
export function obterArmazenamento(): ArmazenamentoArquivos;            // conforme ARMAZENAMENTO (onde gravar arquivo novo)
export function armazenamentoDoProvedor(provedor: string): ArmazenamentoArquivos; // onde está um arquivo já gravado (coluna `provedor`)
export function provedorAtual(): ProvedorArmazenamento;                // 'disco' | 's3' | 'memoria' (este nos testes); grave-o em `provedor`
export function definirArmazenamentoParaTestes(a: ArmazenamentoArquivos | null): void;
// P2: ArmazenamentoDisco (MIDIA_DIR; link = /api/arquivos?c=&exp=&sig=, HMAC com SEGREDO_LINKS e sessão exigida)
//     e ArmazenamentoMemoria (testes). Fase 2: ArmazenamentoS3 (B2 ou R2, @aws-sdk/client-s3 3.1161.0; §10, E6).
// Ler uma evidência (ex.: as fotos da contestação, Fase 3): armazenamentoDoProvedor(e.provedor).ler(e.caminho), nunca
// obterArmazenamento(), para a troca disco → S3 não quebrar os arquivos antigos (D2).
```
Chaves: `evidencias/{devolucaoId}/{evidenciaId}.{jpg|mp4}` (2), `notas-venda/{devolucaoId}/{notaVendaId}.xml` (4), `nfe/{aaaa}/{mm}/{notaFiscalId}.xml`, `...-danfe.pdf`, `...-cancelamento.xml` (4 e 5). O upload em andamento (tus) fica fora da interface, em `MIDIA_TMP_DIR`.

### 5.3 Conectores externos (tipos na P2; implementação na fase dona)
```ts
// src/conectores/marketplace/tipos.ts (P2) — a interface da spec §4.3 mais o método da §7.5
export type DevolucaoExterna = {
  canal: Canal; devolucaoExternaId: string; reclamacaoId: string; tipo: TipoDevolucao;
  semEnvioFisico: boolean;                         // subtype low_cost
  pedidos: string[]; statusCanal: string;          // valor bruto (return.status e o envio)
  destinoEnvio: 'VENDEDOR' | 'CD_MARKETPLACE' | null; reenvioDaTriagem: boolean;
  rastreio: string | null; transportadora: string | null;
  entregueEm: Date | null; prazoConferencia: Date | null; atualizadaEm: Date;
  itens: { pedido: string; sku: string; ean: string | null; quantidade: number }[];
};
export type MotivoCanal = 'SRF2' | 'SRF3' | 'SRF4' | 'SRF5' | 'SRF6';
export type ResultadoConferencia =
  | { tipo: 'OK' }
  | { tipo: 'PROBLEMA'; reclamacaoId: string; motivo: MotivoCanal; mensagem: string; pedido?: string;
      anexos: { nome: string; conteudo: Buffer; tipoConteudo: 'image/jpeg' }[] };
export interface MarketplaceConnector {
  canal: Canal;
  listarAtualizadasDesde(desde: Date): AsyncIterable<DevolucaoExterna>;
  obter(idExterno: string): Promise<DevolucaoExterna>;          // ML: idExterno = claim_id (o aviso traz a reclamação)
  enviarResultadoConferencia(idExterno: string, r: ResultadoConferencia): Promise<void>; // ML: idExterno = return_id (= devolucaoExternaId)
  obterXmlNotaVenda(pedidoExterno: string): Promise<string | null>;   // null = o canal não tem a nota
}
// src/conectores/marketplace/registro.ts (P2 devolve null; a Fase 3 troca o corpo)
export function obterConector(db: DbOuTx, canal: Canal): Promise<MarketplaceConnector | null>; // null sem integração ou sem conta ATIVA
export function definirConectorParaTestes(canal: Canal, c: MarketplaceConnector | null): void;
// com um conector: ele substitui o real; com null: VOLTA AO PADRÃO (P2: null; depois da Fase 3: o real, null sem conta ATIVA).
// O tests/setup/int-setup.ts chama com null para todos os canais antes de cada teste (E8).
```
- **Extensão por canal (E9):** o que só o ML tem (status e subtipo da reclamação, varredura por `last_updated`, `sellerId`) fica numa interface da Fase 3 que **estende** a da P2, na pasta do canal: `interface ConectorMercadoLivre extends MarketplaceConnector` em `src/conectores/marketplace/mercadolivre/tipos.ts`, com o guarda `ehConectorML(c): c is ConectorMercadoLivre` e `obterConectorML(db)` (`src/modules/mercado-livre/conector.ts`). O registro continua devolvendo `MarketplaceConnector`; ninguém mexe em `tipos.ts` da P2.
- **Fixtures do ML (E12):** `tests/fixtures/ml/doc/` = respostas copiadas ou montadas a partir dos exemplos da documentação oficial (testes do mapeamento puro); `tests/fixtures/ml-falso/` = cenários do conector falso (dev, e2e), montados a partir delas.

| Serviço | Interface | Real (ligado no fim) | Falso (dev, testes, e2e) | Variável |
|---|---|---|---|---|
| Mercado Livre | `MarketplaceConnector` | `src/conectores/marketplace/mercadolivre/` | `.../mercadolivre/falso.ts`, com respostas em `tests/fixtures/ml-falso/` montadas a partir dos exemplos da documentação oficial | `ML_CONECTOR` |
| Focus NFe | `EmissorNFe` (§5.7) | `src/conectores/nfe/focus.ts` | `src/conectores/nfe/falso.ts`: autoriza na 2ª consulta; rejeita quando a natureza da operação contém "REJEITAR" | `EMISSOR_NFE` |
| Backblaze B2 | `ArmazenamentoArquivos` | `ArmazenamentoS3` | disco e memória | `ARMAZENAMENTO` |

### 5.4 Fase 2 → Fase 3: fim da conferência
```ts
// src/modules/conferencia/concluir.ts (Fase 2)
export async function concluirConferencia(db: Db, devolucaoId: string, usuario: UsuarioSessao, agora?: Date):
  Promise<{ status: 'AGUARDANDO_NF' | 'CONCLUIDA' }>;
```
- Recusa enquanto faltar evidência obrigatória ou arquivo (spec §6.3): Fotos 1 e 2 sempre; Fotos 3 e 4 de cada item que não é AUSENTE; Vídeo de Prova conforme `video_obrigatorio` (§8, D5). "Subiu" = existe linha em `evidencias` com situação diferente de FALHOU.
- Numa transação: itens PENDENTE → AGUARDANDO_NF (com destino) ou AUSENTE, devolução → AGUARDANDO_NF com `conferida_em`, e, se todos forem AUSENTE, → CONCLUIDA com `concluida_em`.
- Se `canal = MERCADO_LIVRE`: `fila.enviar('ml.enviar-resultado', { devolucaoId }, { tx, chaveUnica: devolucaoId })`. Até a Fase 3 entrar, a tarefa espera na fila sem manipulador.
- O manipulador da Fase 3 decide: sem `devolucao_externa_id` → só registra o evento; todos BOM → `enviarResultadoConferencia(..., { tipo: 'OK' })` e `ml_resultado_ok_enviado`; algum PROBLEMA ou AUSENTE → cria a `contestacoes_canal` AGUARDANDO_GESTOR com motivo, mensagem e ids das fotos já preenchidos. Os arquivos só são lidos no envio, e o envio espera as fotos estarem PRONTA.
- Tradução dos motivos (Fase 3, spec §7.4): `motivoCanalML(m: MotivoItem): MotivoCanal`: AVARIADO → SRF2, INCOMPLETO → SRF3, DIVERGENTE → SRF4, AUSENTE → SRF5, USADO, COM_DEFEITO e OUTRO → SRF6.

### 5.5 Fase 3 → núcleo: devolução do ML pelo `criarDevolucao`
A spec usa `origem = 'API'` e `canal = 'MERCADO_LIVRE'` (não existe origem "ML"). A Fase 3 generaliza o 3º parâmetro de `criarDevolucao` (e só ela mexe em `criar.ts` na janela):
```ts
export type DadosCanal = {
  devolucaoExternaId: string; tipo: TipoDevolucao; pedidos: string[]; statusCanal: string;
  entregueSegundoCanalEm: Date | null; prazoConferenciaCanal: Date | null;
};
export async function criarDevolucao(
  db: DbOuTx,
  dados: DadosNovaDevolucao,               // canal 'MERCADO_LIVRE', pedido = pedidos[0], itens pelo seller_sku
  opcoes:
    | { origem: 'MANUAL' | 'PLANILHA'; usuario: UsuarioSessao }
    | { origem: 'API'; usuario: null; canal: DadosCanal; agora?: Date },
): Promise<DevolucaoCriada>;
```
- Com `origem: 'API'`: ator SISTEMA, `criado_por` vazio, evento `criada` sem usuário. A chave é (`canal`, `devolucao_externa_id`) (índice já existe). Se já existir, lança `ErroDevolucaoDuplicada` (quem chama atualiza em vez de criar).
- Ordem na sincronização (`src/modules/mercado-livre/sincronizar.ts`): (1) achou por `devolucao_externa_id` → atualiza; (2) existe devolução manual ativa do mesmo pedido no ML sem `devolucao_externa_id` → **vincula** (evento `ml_vinculada`; §8, D9); (3) senão → `criarDevolucao`. Depois, se for o caso, a transição PENDENTE_CHEGADA → NO_CD_MARKETPLACE, CANCELADA ou EXTRAVIADA pela tabela da spec §7.3.

### 5.6 Fase 2 → Fases 4 e 5: o que é `destino`
- Depois da conferência, cada item fica em: **(a)** `status = AGUARDANDO_NF` com `destino = BOM` (vai para **Estoque Bom**); **(b)** `status = AGUARDANDO_NF` com `destino = PROBLEMA` e `motivo` preenchido (vai para **Estoque Problema**); ou **(c)** `status = AUSENTE` com `destino` vazio e `motivo = AUSENTE` (fora da NF e do lote).
- `produto_recebido_id`: o produto esperado quando o EAN confere (ou nenhum EAN foi lido e o operador confirmou); o produto achado pelo `ean_lido` quando diverge; vazio quando é desconhecido. O fornecedor do lote é o do `produto_recebido` (spec §5.3); vazio → SEM_FORNECEDOR.
- Abas da etapa 4 (Fase 4, spec §6.4): **Estoque Bom** = devoluções AGUARDANDO_NF com algum item no caso (a); **Estoque Problema** = com algum item no caso (b). A mesma devolução pode aparecer nas duas. A coluna 4 do quadro mostra as duas contagens; o total é de devoluções distintas.
- As Fases 3, 4 e 5 criam esse estado por fábrica (`fabricas-<area>.ts`), gravando direto as colunas da §4.1, sem chamar código da Fase 2.
- A configuração é lida por `lerConfiguracao(db): Promise<Configuracao>` (P2, `src/modules/configuracoes/ler.ts`), que devolve os padrões quando a linha ainda não existe. Cada fase grava só os seus campos: a 2 em `src/modules/midia/configuracao.ts`, a 4 em `src/modules/fiscal/configuracao.ts`, sempre com upsert na linha `id = 1`.

### 5.7 Fase 4 → Fase 5: emissor, configuração fiscal, emissão e porta de lotes
```ts
// src/conectores/nfe/tipos.ts — interface da spec §4.3 (nomes da spec: emitir, consultar, cancelar) mais baixar
export type SituacaoNota =
  | { situacao: 'PROCESSANDO' }
  | { situacao: 'AUTORIZADA'; chave: string; numero: string; serie: string; urlXml: string; urlDanfe: string }
  | { situacao: 'REJEITADA'; codigo: string | null; motivo: string }          // motivo da SEFAZ em português
  | { situacao: 'CANCELADA'; urlXmlCancelamento: string | null }
  | { situacao: 'CANCELAMENTO_RECUSADO'; motivo: string };                    // a nota continua AUTORIZADA
export interface EmissorNFe {
  emitir(nota: NotaParaEmissao): Promise<{ referencia: string }>;
  consultar(referencia: string): Promise<SituacaoNota>;
  cancelar(referencia: string, justificativa: string): Promise<SituacaoNota>;   // justificativa de 15 a 255 caracteres
  baixar(url: string): Promise<Buffer>;                                         // XML e DANFE
}
// as duas funções abaixo moram em src/conectores/nfe/registro.ts (como o registro dos marketplaces) e o tipos.ts as
// reexporta; importe de '@/conectores/nfe/registro' (E10)
export function obterEmissorNFe(ambiente: AmbienteNfe): EmissorNFe;           // token do ambiente; EMISSOR_NFE
export function definirEmissorParaTestes(e: EmissorNFe | null): void;         // null = volta ao padrão (EMISSOR_NFE)

export type NotaParaEmissao = {
  referencia: string; tipo: TipoNota; naturezaOperacao: string;
  entrada: boolean;                                   // devolução de venda: true (tipo_documento 0)
  finalidade: 'NORMAL' | 'DEVOLUCAO'; operacao: OperacaoFiscal; consumidorFinal: boolean;
  regime: RegimeTributario; emitente: DadosEmitente; destinatario: Destinatario;
  chavesReferenciadas: string[];                      // 44 dígitos, sem o prefixo "NFe"
  itens: ItemNota[]; informacoesComplementares: string | null;
};
export type DadosEmitente = { razaoSocial: string; cnpj: string; ie: string; logradouro: string; numero: string;
  complemento: string | null; bairro: string; cidade: string; uf: string; cep: string };
export type Destinatario = { nome: string; cpf: string | null; cnpj: string | null; ie: string | null;
  indicadorIe: 1 | 2 | 9; logradouro: string; numero: string; complemento: string | null; bairro: string;
  cidade: string; uf: string; cep: string };
export type ItemNota = { codigo: string; descricao: string; ncm: string; cfop: string; unidade: string;
  quantidade: number; valorUnitario: number; ean: string | null; icmsOrigem: number; icmsSituacao: string;
  pisSituacao: string; cofinsSituacao: string;
  tributos?: { icmsBase?: number; icmsAliquota?: number; icmsValor?: number; pisBase?: number; pisAliquota?: number;
    pisValor?: number; cofinsBase?: number; cofinsAliquota?: number; cofinsValor?: number } };

// src/modules/fiscal/configuracao.ts
export type ConfiguracaoFiscal = { emitente: DadosEmitente; regime: RegimeTributario; serie: string | null; ambiente: AmbienteNfe };
export async function lerConfiguracaoFiscal(db: DbOuTx): Promise<ConfiguracaoFiscal>;   // ErroFiscal se faltar dado da empresa ou regime
export async function regraFiscal(db: DbOuTx, tipo: TipoNota, operacao: OperacaoFiscal): Promise<RegraFiscal>;
//   ErroFiscal "Falta a regra fiscal: Remessa para conserto, fora do estado" (spec §8.2); confere CSOSN × CST pelo regime
export function operacaoPorUf(ufEmpresa: string, ufDestinatario: string): OperacaoFiscal;

// src/modules/fiscal/emissao.ts
export async function solicitarEmissao(db: Db,
  alvo: { tipo: 'DEVOLUCAO_VENDA'; devolucaoId: string } | { tipo: 'REMESSA_CONSERTO' | 'REMESSA_TROCA_GARANTIA'; loteId: string },
  usuario: UsuarioSessao): Promise<{ notaFiscalId: string }>;    // cria PROCESSANDO e envia 'nfe.emitir'
export async function reenviarNota(db: Db, notaFiscalId: string, usuario: UsuarioSessao): Promise<void>; // REJEITADA → PROCESSANDO
export async function cancelarNota(db: Db, notaFiscalId: string, justificativa: string, usuario: UsuarioSessao): Promise<void>;

// src/modules/lotes/porta.ts — criada pela Fase 4 com a implementação "sem lotes"; a Fase 5 troca o corpo
export interface PortaLotes {
  alocarItensProblema(tx: DbOuTx, devolucaoId: string, agora: Date): Promise<void>;   // na transação da autorização
  motivoParaNaoCancelarDevolucao(tx: DbOuTx, devolucaoId: string): Promise<string | null>; // null = pode cancelar
  desfazerAlocacao(tx: DbOuTx, devolucaoId: string, agora: Date): Promise<void>;     // na transação do cancelamento
  montarNotaRemessa(tx: DbOuTx, loteId: string, referencia: string): Promise<NotaParaEmissao>; // spec §8.5
  aoAutorizarRemessa(tx: DbOuTx, loteId: string, notaFiscalId: string, agora: Date): Promise<void>; // FECHADO → NF_EMITIDA
  aoCancelarRemessa(tx: DbOuTx, loteId: string, agora: Date): Promise<void>;                         // NF_EMITIDA → FECHADO
}
export const portaLotes: PortaLotes;
```
- A montagem é escolhida pelo tipo (também ao reenviar): DEVOLUCAO_VENDA → `montarNotaDevolucao` (Fase 4, spec §8.4); REMESSA_* → `portaLotes.montarNotaRemessa` (Fase 5).
- Efeitos da autorização (Fase 4, na transação do `nfe.consultar`): DEVOLUCAO_VENDA → itens BOM → DISPONIVEL_VENDA, `portaLotes.alocarItensProblema`, devolução → CONCLUIDA; REMESSA_* → `portaLotes.aoAutorizarRemessa`. No cancelamento, o caminho inverso, depois de `motivoParaNaoCancelarDevolucao`.
- Implementação "sem lotes" (até a Fase 5): `alocarItensProblema` e `desfazerAlocacao` não fazem nada (o item PROBLEMA fica AGUARDANDO_NF), `motivoParaNaoCancelarDevolucao` devolve `null`, e os três métodos de remessa lançam "As remessas chegam na Fase 5". A Fase 5 aloca o que ficou para trás com a tarefa `lotes.alocar-pendentes`.

### 5.8 Fase 4 → Fase 3: NF de venda do ML (spec §7.5)
A Fase 4 chama `(await obterConector(db, 'MERCADO_LIVRE'))?.obterXmlNotaVenda(pedido)` na devolução do ML ainda sem `notas_venda`. Até a Fase 3 entrar, o registro devolve `null` e só existe o caminho "o Fiscal anexa o XML da NF de venda". Os dois caminhos gravam pela mesma função da Fase 4: `registrarNotaVenda(db, devolucaoId, xml: string, origem: OrigemNotaVenda, usuario: UsuarioSessao | null)`.

## 6. Isolamento dos testes no trabalho em paralelo

| | `main` | Fase 2 | Fase 3 | Fase 4 |
|---|---|---|---|---|
| Worktree | a pasta do projeto | `C:/Users/idmpc/devolucoes-wt/fase-2` | `.../fase-3` | `.../fase-4` |
| Branch | `main` | `fase-2-conferencia` | `fase-3-mercado-livre` | `fase-4-fiscal` |
| `DATABASE_URL` (dev) | `devolucoes` | `devolucoes_f2` | `devolucoes_f3` | `devolucoes_f4` |
| `DATABASE_URL_TEST` | `devolucoes_test` | `devolucoes_test_f2` | `devolucoes_test_f3` | `devolucoes_test_f4` |
| `PORTA_E2E` | 3100 | 3102 | 3103 | 3104 |
| `next dev` | 3000 | `npm run dev -- --port 3002` | 3003 | 3004 |

- **Como cada configuração escolhe o banco:** pelo `.env` da própria worktree (o `.env` não vai para o git e cada worktree tem o seu). `vitest.int.config.mts` e `playwright.config.ts` leem o `.env` da pasta atual; `tests/setup/int-global-setup.ts`, `tests/helpers/db.ts`, `tests/e2e/global-setup.ts` e `apoio.ts` usam `DATABASE_URL_TEST` (com a trava da P1). O servidor do e2e recebe `DATABASE_URL = DATABASE_URL_TEST`, e o worker do e2e (P2) também.
- **Pasta do build do e2e:** continua `.next-e2e`, mas dentro de cada worktree, que é uma pasta separada. Um `.next-e2e-fN` não é necessário e obrigaria a mexer no `.gitignore` e no `tsconfig.json`. Mídias de teste: `MIDIA_DIR`/`MIDIA_TMP_DIR` são relativos à worktree. O pg-boss usa o schema `pgboss` do banco da própria fase.
- **Criar as worktrees e os bancos** (Git Bash, depois da Fase P no `main`):
```bash
cd "/c/Users/idmpc/Dvoluções Markt"
PG="/c/Program Files/PostgreSQL/17/bin"; export PGPASSWORD="$(cat /c/Users/idmpc/.postgres-superusuario.txt)"
for f in 2:conferencia 3:mercado-livre 4:fiscal; do n=${f%%:*}; nome=${f#*:}
  git worktree add -b "fase-$n-$nome" "/c/Users/idmpc/devolucoes-wt/fase-$n" main
  "$PG/createdb.exe" -U postgres -O devolucoes "devolucoes_f$n"
  "$PG/createdb.exe" -U postgres -O devolucoes "devolucoes_test_f$n"
  cp .env "/c/Users/idmpc/devolucoes-wt/fase-$n/.env"   # depois trocar as 3 linhas da tabela
done
# em cada worktree: npm ci && npm run db:migrar
```
- **Recriar o banco de testes** (depois de regenerar migrações, §3): `"$PG/dropdb.exe" -U postgres --if-exists devolucoes_test_f3 && "$PG/createdb.exe" -U postgres -O devolucoes devolucoes_test_f3`. Faça o mesmo com o banco de dev da fase, se ele tiver recebido migrações que foram descartadas.
- A Fase 2 precisa do ffmpeg no Windows (`winget install Gyan.FFmpeg`, spec §13). Os testes que chamam o ffmpeg são pulados se `ffmpeg -version` falhar.

## 7. Ordem de merge e integração

Ordem: **P → (2, 3, 4 em paralelo) → merge 2 → merge 3 → merge 4 → Fase 5 → Fase 6.** Push e deploy ficam com o usuário.

**Cada plano termina com uma tarefa "Integração"**, feita na worktree depois de `git merge main`:
1. Resolver conflitos pelas regras da §3 (lockfile refeito, migrações regeneradas, nada de arquivo congelado).
2. Recriar o banco de testes da fase e rodar tudo: `npm run typecheck && npm run lint && npm test && npm run test:int && npm run build:scripts && npm run test:e2e`.
3. Testes de integração entre as fases (ponta a ponta, com os falsos):
   - **Fase 3** (já com a 2 no `main`): conferência real de uma devolução que veio do ML falso → todos BOM → "OK" enviado; com PROBLEMA → contestação AGUARDANDO_GESTOR com as Fotos → "Enviar ao ML".
   - **Fase 4** (já com 2 e 3): recebimento → conferência → Estoque Bom e Estoque Problema → Emitir NF de devolução (emissor falso) → CONCLUIDA; NF de venda buscada no ML falso; rejeição → corrigir e reenviar; cancelamento.
   - **Fase 5**: a mesma jornada até o lote → fechar → NF de remessa → lista consolidada → envio → resultado → FINALIZADO (o e2e completo da spec §12).
   - **Conferência pela tela (E11):** a Fase 2 exporta `conferirDevolucao(page, codigo, unidades)` em `tests/e2e/apoio-conferencia.ts` (dona: Fase 2). Com a Fase 2 já no `main`, as tarefas "Integração" das Fases 3 e 4 podem usá-lo no e2e. O caminho por serviço (`iniciarConferencia` de `src/modules/conferencia/trava.ts` + `concluirConferencia`) continua valendo como alternativa.

**No `main`, depois de cada merge (`git merge --no-ff`):** recriar `devolucoes_test`, rodar a suíte inteira, `npm run db:migrar` no banco `devolucoes`, apagar a worktree (`git worktree remove`) e os bancos `_fN` da fase. As worktrees que ainda estão abertas fazem `git merge main` logo em seguida, para pegar conflitos cedo.

## 8. Decisões onde a spec é omissa (a mais simples; o usuário pode vetar)

- **D1.** Fase P no `main` antes de ramificar (§2). Sem ela, as Fases 3 e 4 não teriam fila, armazenamento nem as colunas da conferência.
- **D2.** Provedor de armazenamento: vem de `ARMAZENAMENTO` no `.env`, junto com as credenciais. A tela de Configurações só mostra o valor. Cada evidência guarda o `provedor` onde está, para a troca disco → S3 não quebrar os links antigos.
- **D3.** Só entra em conferência uma devolução identificada e com pelo menos 1 item.
- **D4.** Item AUSENTE: destino vazio, motivo AUSENTE, sem Fotos 3 e 4.
- **D5.** `video_obrigatorio = SO_PROBLEMA`: o vídeo é exigido se algum item for PROBLEMA ou AUSENTE.
- **D6.** Refazer uma evidência antes de concluir apaga a anterior (linha e arquivo) e grava os dois hashes no evento `evidencia_refeita`. A foto original é descartada depois do carimbo; fica o `sha256_original`.
- **D7.** Desistir da conferência (ou o Gestor liberar a trava) mantém o que já foi preenchido.
- **D8.** Uma `ContestacaoCanal` por devolução, com o motivo do primeiro item com problema. O Gestor pode trocar o motivo e a mensagem antes de enviar.
- **D9.** O ML **vincula** a devolução manual ativa do mesmo pedido (canal ML, sem `devolucao_externa_id`) em vez de criar outra. Isso cobre o uso da bancada com cadastro manual antes da Fase 3.
- **D10.** `low_cost` (sem envio físico) fica só em `reclamacoes_ml`, para consulta na tela do ML, sem devolução.
- **D11.** Até a Fase 5, item PROBLEMA continua AGUARDANDO_NF depois da NF autorizada (porta "sem lotes"); a 5 aloca os pendentes.
- **D12.** NF-e por consulta periódica (`nfe.consultar` com espera crescente: 10 s, 30 s, 1 min, 2 min, 5 min, depois a cada 10 min), sem webhook da Focus. `ref` = id da nota sem hífens. Série e numeração ficam no cadastro da empresa na Focus; o sistema confere a série que volta.
- **D13.** As regras fiscais não nascem gravadas: o formulário (Gestor, em Configurações) já vem com os CFOP sugeridos da §8.3, e a emissão é recusada até a regra ser salva (spec §8.2).
- **D14.** Item da devolução ↔ item da NF de venda: pelo código do produto (= SKU), depois pelo EAN; se nada casar, o Fiscal escolhe. A escolha fica no próprio `notas_venda.itens[]` (campo `itensDevolucaoIds` dentro do jsonb), sem coluna nova (§10, E13).
- **D15.** `validade` é texto livre, como está impresso.
- **D16.** A divisão Estoque Bom / Estoque Problema da coluna 4 é da Fase 4 (spec §6.4), e não da 2.
- **D17.** Os falsos (ML, Focus e armazenamento em memória) ficam em `src/`, e `lerEnv` recusa `falso` com `NODE_ENV=production`, a menos que `PERMITIR_FALSOS=1` (só o e2e define; §10, E1).

## 9. Perguntas que estavam em aberto (decididas)

O usuário já tinha decidido as duas: "constroi ele inteiro e deixa para conectarmos no final".

1. **Contas reais só no fim: SIM.** As Fases 3, 4 e 5 terminam com os falsos, montados a partir da documentação oficial. Uma etapa **"Ligação das contas reais"**, antes da Fase 6, cumpre os critérios de pronto da spec §14 que dependem de contas reais: devolução real do ML e NF autorizada em homologação. Essa etapa também ajusta o mapeamento do ML às respostas reais do teste §7.6. Os conectores devem isolar o mapeamento (funções puras sobre o JSON de entrada), para esse ajuste ficar barato.
2. **Mídia antes do B2: disco só para teste.** A Fase 2 vai para a VPS com `ARMAZENAMENTO=disco`, só para teste na bancada. O uso diário começa quando a conta B2 (ou R2) for ligada, na mesma etapa de ligação das contas. A tela de Configurações mostra um aviso quando o provedor é `disco` em produção.

## 10. Emendas (reconciliação de 2026-11-13)

Regra usada: a **Parte A do plano da Fase 2 manda** nos nomes compartilhados. O que as Fases 3 e 4 precisavam e faltava entrou na Parte A, porque os arquivos compartilhados congelam depois dela. Cada linha diz o que mudou e por quê.

- **E1. `PERMITIR_FALSOS=1`.** O `lerEnv` recusa `ML_CONECTOR=falso` e `EMISSOR_NFE=falso` quando `NODE_ENV=production` e `PERMITIR_FALSOS !== '1'`. Só o `AMBIENTE_E2E` (`tests/e2e/dados.ts`), usado no `webServer.env` do Playwright e no worker do e2e, define a variável. Motivo: o e2e roda `next build && next start` (`NODE_ENV=production`); a regra antiga, "produção sem `PORTA_E2E`", liberava os falsos em qualquer servidor que tivesse um `PORTA_E2E` esquecido. A exigência de `SEGREDO_LINKS` com 32 caracteres em produção continua valendo também no e2e.
- **E2. Um nome só para cada vocabulário da P2** (`ROTULO_DESTINO`, `ROTULO_MOTIVO`, `ROTULO_EVIDENCIA`, `ROTULO_REGIME`, `ROTULO_AMBIENTE`, `DestinoItem`, `MotivoItem`, `TipoEvidencia`, `Configuracao`, `ambienteNfeEnum`; lista na §4.5). A Fase 4 reexporta `ROTULO_REGIME`/`ROTULO_AMBIENTE` em vez de redefinir, `DestinoEstoque` vira apelido de `DestinoItem` e as abas usam `ROTULO_DESTINO`. A Fase 3 usa `ROTULO_EVIDENCIA` no lugar do seu próprio mapa de nomes das fotos. O rótulo da homologação passa a ser "Homologação (sem valor fiscal)" na P2, o texto que a tela da Fase 4 usa. Motivo: as Fases 3 e 4 redefiniam ou supunham esses nomes.
- **E3. Rótulos do histórico preenchidos e congelados na P2.** Entram as chaves que os planos usavam e a P2 não tinha: `ml_resultado_ok_recusado`, `ml_resultado_sem_vinculo` e `ml_conta_desconectada` (Fase 3), e `nf_item_escolhido` e `nota_venda_removida` (Fase 4). Os nomes dos exports são `ROTULOS_<AREA>`. As Fases 3 e 4 não editam mais `rotulos/*.ts`. Motivo: o arquivo congela depois da P2.
- **E4. `chaveUnica` = id fixo do job no pg-boss** (decisão 2 da Parte A). Um 2º envio com a mesma chave é ignorado enquanto o job existir, mesmo já concluído (§5.1). Motivo: as Fases 3 e 4 usavam a chave como "não empilhar enquanto está na fila" e perderiam reenvios legítimos. Chaves corrigidas:
  - `ml.sincronizar-reclamacao`: `ml-reclamacao-{id}-{minuto}`, ou seja, uma por reclamação por minuto;
  - `ml.enviar-resultado` depois do vínculo D9: `{devolucaoId}:vinculo`;
  - `ml.enviar-contestacao`: `ml-contestacao-{id}-{instante do pedido}`, porque o Gestor pode reenviar depois de FALHOU;
  - `nfe.consultar`: `{notaFiscalId}:{atualizadaEm em ms}:{n}`, uma série por rodada, porque o reenvio da NF rejeitada recomeça a contagem.
- **E5. Etapa 4 no celular.** A P2 acrescenta a `EtapasCelular` a prop opcional `conteudoEtapa?: Partial<Record<number, ReactNode>>`, mostrada no topo da etapa escolhida. A Fase 4 passa `{ 4: <DivisaoEstoque .../> }`, e o Estoque Bom e o Estoque Problema aparecem acima dos cartões. Motivo: mobile-first; antes a divisão ficava embaixo de todos os cartões, porque o componente é congelado.
- **E6. Versões publicadas há mais de 2 semanas**, com a data de corte de 30/10/2026:
  - `pg-boss@12.38.0` (13/10/2026) no lugar da 12.38.2. As APIs que os planos usam foram conferidas no pacote: `createQueue`, `updateQueue`, `getQueue`, `findJobs`, `deleteAllJobs`, `isInstalled`, `fromDrizzle`/`DrizzleTransactionLike`, `send` com `id` e `startAfter`, `retryCount`, `retryDelayMax`, `work` com `batchSize`/`localConcurrency`/`pollingIntervalSeconds` e `schedule` com `tz`. A diferença para a 12.38.2 é só compatibilidade com CockroachDB e o tipo de `fail()`.
  - `@aws-sdk/client-s3@3.1161.0` e `@aws-sdk/s3-request-presigner@3.1161.0` (30/10/2026) no lugar da 3.1167.0.
  - Já estavam dentro da regra e ficam: `@tus/server@2.4.6`, `@tus/file-store@2.1.1`, `tus-js-client@4.3.1`, `idb-keyval@6.3.0`, `sharp@0.35.5` (a mesma do Next) e `fast-xml-parser@5.11.2`.
  - Motivo: risco de cadeia de suprimentos.
- **E7. `focus-visible`:** o estilo já existe em `globals.css`, então a P2 só confere. Motivo: pendência já resolvida na Fase 1.
- **E8. `definirConectorParaTestes(canal, null)` = volta ao padrão** (P2: `null`; depois da Fase 3: o conector real da conta ATIVA). A P2 implementa assim (`Map.delete`), igual à Fase 3. Motivo: a P2 gravava `null` como "forçar nulo" e a Fase 3 como "voltar ao real".
- **E9. `obter(idExterno)` recebe o claim_id no ML; `enviarResultadoConferencia(idExterno)` recebe o return_id.** O que é só do ML vai numa interface que estende a da P2 (`ConectorMercadoLivre`, §5.3). Motivo: a interface genérica não tem lugar para o status e o subtipo da reclamação, e os tipos da P2 são congelados.
- **E10. `obterEmissorNFe` e `definirEmissorParaTestes`** moram em `src/conectores/nfe/registro.ts` (Fase 4), e `tipos.ts` os reexporta. Motivo: o contrato listava as duas funções dentro do bloco de tipos.
- **E11. `conferirDevolucao(page, codigo, unidades)`** em `tests/e2e/apoio-conferencia.ts` (Fase 2, Tarefa 18) faz a conferência inteira pela tela, com um e2e próprio. As integrações das Fases 3 e 4 podem usá-lo depois do merge da 2, mantendo o caminho por serviço como alternativa. Motivo: §7.3 sem um apoio de e2e fixo.
- **E12. Fixtures do ML:** `tests/fixtures/ml/doc/` guarda os exemplos da documentação e `tests/fixtures/ml-falso/` os cenários do falso (§5.3). Motivo: o plano da Fase 3 usa as duas pastas.
- **E13. D14 aceito como está:** a escolha do Fiscal fica em `notas_venda.itens[].itensDevolucaoIds` (jsonb). Motivo: evita coluna ou tabela nova.
- **E14. `ContextoTarefa.tentativa` começa em 1;** a última é `CONFIG_TAREFAS[nome].tentativas` (5). Motivo: a Fase 3 deixava isso "a confirmar".
- **E15. Ler uma evidência já gravada** usa `armazenamentoDoProvedor(evidencia.provedor)`, e não `obterArmazenamento()`. A Fase 3 faz assim ao subir as fotos da contestação. Motivo: depois da troca disco → S3, as fotos antigas continuam no disco (D2).
- **E16. CHECK `itens_destino_motivo`** começa cada uma das duas primeiras cláusulas com `"destino" is not null and ...`. Motivo: na forma original da §4.1, `destino` nulo com motivo AVARIADO dava NULL, e o CHECK aceita NULL (bug achado na Parte A, lote 1). A regra pretendida é a mesma. Não gere de novo a forma antiga.
- **E17. Antes de publicar a Parte A na VPS,** acrescente `SEGREDO_LINKS` (32 caracteres hexadecimais ou mais: `openssl rand -hex 32`) ao `.env.producao`. Motivo: com `NODE_ENV=production`, o `lerEnv()` recusa a ausência dele, e o sistema passaria a dar erro 500. Isso também vale para qualquer variável obrigatória nova.
- **E18. Fase 5 (14/11):** (a) chaves `lote_item_removido` ("Unidade retirada do lote", NF de devolução cancelada) e `lote_alerta_nf_cancelada` (NF cancelada quando o lote já tinha andado; ver o plano da Fase 5, decisão 13) em `rotulos/lotes.ts`; (b) o enum `resultado_fornecedor` é declarado em `src/db/schema/devolucoes.ts` (e não em `lotes.ts`), porque `devolucoes.ts`, `lotes.ts` e `fiscal.ts` se importam em ciclo e só as referências preguiçosas podem cruzar o ciclo; (c) transição nova do lote "(novo) → FECHADO" (Fiscal e Gestor; extra), para separar unidades num lote novo sem violar "um lote ABERTO por fornecedor" (§4.6). Motivo: a Fase 5 precisava dos três e os arquivos são congelados.
- **E19. Fase 6 (14/11):** (a) `src/db/schema/acabamento.ts` (tabelas `falhas_tarefas` e `execucoes_backup`) exportado no `index.ts`; (b) chave `tarefa_dispensada` ("Falha dispensada") em `rotulos/acabamento.ts`; (c) toda fila do pg-boss ganha `deadLetter: 'falhas'`, uma fila do pg-boss consumida só pelo worker, que **não** é uma `NomeTarefa` (ninguém a envia; `tarefas.ts` não muda); (d) variáveis `BACKUP_S3_*` e `BACKUP_SENHA` no `.env.producao.example`, lidas só pelo serviço `backup` do compose (o `lerEnv` não muda); (e) índice `(acao, em)` em `eventos_historico`. Motivo: a tela Falhas e o backup da Fase 6 precisavam dos cinco, e os arquivos são congelados. Aplicada no `main` durante a Fase 5 (o time da Fase 6 começou em paralelo, a partir da branch da Fase 5).
- **E20. Fase 6, integração (15/11):** muda o item (d) da E19. As variáveis `BACKUP_S3_*` e `BACKUP_SENHA` saem do `.env.producao.example` e vão para um arquivo só delas, o `.env.backup.example` (na VPS, `.env.backup`, fora do git como o `.env.producao`). O serviço `backup` do `docker-compose.prod.yml` lê esse arquivo por `env_file` (com `required: false`, para a falta dele não derrubar o sistema) e continua recebendo `PG*`, `ARMAZENAMENTO`, `MIDIA_DIR` e `S3_BUCKET` um a um, por `environment:`. Motivo: o `web` e o `worker` leem o `.env.producao` inteiro por `env_file`, e com as `BACKUP_*` lá dentro os dois enxergavam a chave do bucket de backup e a senha da cifra sem precisar delas. O `scripts/infra.test.ts` garante as duas pontas: o `web` e o `worker` nunca recebem `BACKUP_*`, e o `backup` nunca recebe os segredos do sistema (`ML_*`, `CHAVE_CRIPTOGRAFIA`, `FOCUS_*`, `SEGREDO_LINKS`, `S3_CHAVE_*`). O `lerEnv` continua sem mudar.
- **E21. Integração pelo Bitbrain (18/11):** spec `specs/2026-11-18-integracao-bitbrain-design.md`, plano `plans/2026-11-18-integracao-bitbrain.md`.
  - **Variáveis novas:** `ML_CONECTOR` aceita `bitbrain`; `BITBRAIN_URL` (https em produção) e `BITBRAIN_TOKEN` (segredo; o serviço `backup` não recebe). A URL do Bitbrain falso só vale com `PERMITIR_FALSOS=1`.
  - **Tarefa:** `ml.sincronizar-reclamacao` ganha `conta?: string`.
  - **Banco:** tabela `contas_bitbrain`; em `reclamacoes_ml`, as colunas `conta`, `acao_pendente`, `urgente`, `afeta_reputacao`, `eh_full`, `triagem_condicao`, `triagem_etapa`, `dinheiro` e `resposta_pendente`. Migração `0014`.
  - **Interface:** `obterConector(db, canal, contexto?)` ganha o 3º argumento opcional `{ conta?, devolucaoId? }`; `tipos.ts` não muda.
  - **Histórico:**
    - entidade `conta_bitbrain`;
    - chaves `ml_conta_bitbrain_marcada`, `ml_conta_bitbrain_desmarcada`, `ml_resposta_manual_pendente`, `ml_ok_respondido_a_mao` e `ml_contestacao_respondida_a_mao`.
  - **Alertas:** `respostas_ml` e `conta_bitbrain_indisponivel`.
  - **e2e (D4):** script `test:e2e:bitbrain` no `package.json`; `playwright.config.ts` exporta `configE2E(modo)` e ganha `playwright.bitbrain.config.ts`; `tests/e2e/global-setup.ts` lê `metadata.modoML`; `tests/e2e/dados.ts` ganha `ambienteE2E(modo)`.
  - **Motivo:** as devoluções do ML passam a vir pelo Bitbrain (decisão do usuário de 16/11), e os arquivos são congelados.
- **E22. Produtos do ML (19/11, extra; "Pode fazer assim"):** branch `produtos-do-ml`.
  - **O quê:** a sincronização do ML (modos `api` e `bitbrain`) cadastra pelo anúncio (`/items/{id}`, que o `ConectorML` já lia) o SKU que não está em `produtos`: descrição = título (com variação, "<título> — <valores>" das `attribute_combinations`, decisão do usuário de 19/11), EAN = GTIN válido (da variação, senão do anúncio; só se nenhum OUTRO produto tiver o mesmo), foto = a da variação, senão a 1ª do anúncio, senão a miniatura (só `https://`), e o id do anúncio. Sem fornecedor (o alerta "Sem fornecedor" já cobre).
  - **Nunca sobrescreve:** no produto que já existe, só preenche `foto_url`, `ean` e `ml_item_id` vazios. Descrição, fornecedor, NCM, custo e unidade não mudam.
  - **Onde:** na transação da sincronização, num savepoint, antes de criar os itens (`produto_esperado_id` já ligado). Na nova sincronização de uma devolução existente (ou vinculada, D9), os itens dela ainda sem produto são ligados pelo SKU.
  - **Banco:** `produtos.foto_url` e `produtos.ml_item_id` (texto, anuláveis). Migração `0015_produtos_do_ml`.
  - **Arquivos congelados que mudaram:** `src/db/schema/catalogo.ts` (as 2 colunas); `EntidadeHistorico` ganha `produto`; `rotulos/mercado-livre.ts` ganha `ml_produto_criado` e `ml_produto_completado`; `busca.ts` (`fotoProduto` no resumo), `detalhe.ts` (`fotoUrl` nos itens) e `CartaoDevolucao.tsx` (a foto ao lado do produto); `[codigo]/page.tsx` (a foto nos itens, coluna única no celular); componente novo `src/components/FotoProduto.tsx`.
  - **Telas:** a foto aparece no cartão, na unidade da conferência, nos itens do detalhe e em Cadastros › Produtos ("Foto do anúncio do ML (extra)" no produto).
  - **Falsos:** `tests/fixtures/ml-falso/cenarios.json` ganha `anuncios` (título, GTIN e foto por SKU); a foto é de um domínio reservado (`.example`) e o e2e responde a imagem com `page.route`.
  - **Pendente:** `?include_attributes=all` no `/items` (o GTIN da variação), quando a rota do Bitbrain aceitar a query (adendo na branch `catalogo-ml`). Sem ele, vale o GTIN do anúncio.
  - **Motivo:** o catálogo da produção foi apagado; sem produto, a bancada não tem foto para reconhecer o item nem EAN esperado para conferir.
- **E23. Dossiê de provas (PDF) (extra, aprovado em 19/11):**
  - **Histórico:** arquivo novo `src/modules/historico/rotulos/dossie.ts` (`ROTULOS_DOSSIE`, prefixo `dossie_`), ligado ao `ROTULO_ACAO`, com a chave `dossie_gerado` ("Dossiê de provas (PDF) gerado"). O evento vai na entidade `devolucao` e guarda só números (páginas, tamanho, imagens).
  - **Rota:** `GET /api/devolucoes/[codigo]/dossie`, com `ver_listas` antes de qualquer leitura (sem sessão vai ao login; sem permissão ou código desconhecido, 404; antes do fim da conferência, 409). Módulo `src/modules/dossie/`.
    - Revisão de 23/11: pedido de outro site (`Sec-Fetch-Site: cross-site`), 403; fila cheia (um dossiê rodando e outro esperando) ou prazo de 100 s estourado, 503 com `Retry-After: 30`; `HEAD`, 405. O 409 e o 503 voltam como uma página curta em pt-BR com o link de volta à devolução. O `nginx` ganha a `location` da rota com `proxy_read_timeout 120s`.
  - **Telas:** o botão do detalhe entra na `SecaoConferencia` (o `[codigo]/page.tsx` continua congelado) e no bloco "Responda no ML".
  - **Foto do anúncio no ML (extra, aprovada em 23/11):** nas devoluções do ML, cada unidade mostra, logo abaixo do produto esperado, a foto do anúncio (`produtos.foto_url` do produto esperado, E22) com a legenda "Foto do anúncio no ML (o que foi vendido)" e a nota de que é referência do anúncio, não da conferência. Na integridade aparece como "referência do anúncio, não guardada no sistema", sem SHA-256. O servidor baixa a imagem (`src/modules/dossie/anuncio.ts`, o único pedido para fora do dossiê): só `https://http2.mlstatic.com` (lista fechada; host novo, por emenda), conferido antes de qualquer rede, sem usuário, senha nem porta; sem seguir redirecionamento; sem cookie nem autenticação; 5 s por foto, junto com o cancelamento do dossiê, e 20 s no total; corpo até 3 MB; `content-type` `image/*` (sem SVG) e assinatura JPEG, PNG, GIF ou WebP antes do sharp; reduzida a 400 px. Cada URL é baixada uma vez por dossiê, uma por vez, e conta no teto de fotos com as vagas que sobram das provas. Qualquer falha vira "Foto do anúncio indisponível" e o PDF segue; o log leva só o host e o motivo. Nos testes o `fetch` é injetado; no e2e a foto do ML falso (`.example`) fica fora da lista e sai "indisponível".
  - **Motivo:** os arquivos de rótulos são congelados.
- **E24. Cancelamento explícito (extra, opção "b" aprovada pelo usuário em 23/11):** branch `cancelar-explicito`.
  - **O que houve:** em 23/11 um Gestor cancelou a DEV-000437 sem querer, procurando no detalhe onde registrar a chegada. O quadro "Encerrar sem chegada" vinha com "Cancelada" marcada e um botão verde "Registrar".
  - **A regra da spec §5.2 não muda:** só o Gestor, só a partir de Pendente de chegada, com motivo obrigatório; o servidor (`encerrarAcao`, `encerrarPendente`) é o mesmo.
  - **Tela (`[codigo]/AcoesGestor.tsx`, `FormularioEncerrar`):**
    - o bloco fica dentro de um `<details>` fechado, "Mais ações do Gestor" (resumo de 44 px, com seta);
    - título "Cancelar ou marcar como extraviada" e o aviso "Isto não registra a chegada. Para registrar a chegada do pacote, use Receber pacote no Fluxo. (extra)", com o link "Ir para Receber pacote" (`/fluxo/recebimento`);
    - nenhuma opção vem marcada; sem escolha, o botão diz "Escolha uma opção" e, se tocado, aparece "Escolha se a devolução foi cancelada ou extraviada." e o foco vai à 1ª opção;
    - o botão é vermelho (`BOTAO_PERIGO`, que já existia; `estilos.ts` não muda) e diz o que faz: "Cancelar devolução" ou "Marcar como extraviada";
    - o 1º toque abre, na própria tela, "Tem certeza? A DEV-xxxxxx sai da espera de chegada e isso não se desfaz pela tela.", com "Sim, cancelar devolução" ou "Sim, marcar como extraviada" (vermelho) e "Voltar". O foco vai à pergunta; "Voltar" devolve o foco ao botão; trocar a escolha volta ao 1º passo. Só o "Sim" envia, e só depois de a pergunta ficar 0,7 s na tela (`TRAVA_CONFIRMACAO_MS`).
    - **Toque duplo (revisão de 23/11):** no celular, com a página rolada até o fim, o rodapé preso cresce para cima e o "Sim" aparece sobre o alto do botão do 1º passo; no computador, sobre a parte de baixo. Um toque ou clique duplo cairia no "Sim". O "Sim" tocado antes dos 0,7 s não vale: a pergunta continua na tela e nada é enviado.
    - **Enter numa opção não envia:** o navegador faria o envio implícito acionando o botão padrão, que na confirmação é o "Sim". O Enter nas opções é barrado; o motivo continua aceitando quebra de linha.
    - Durante o envio, as opções e o motivo ficam travados.
    - O código da devolução vem da rota (`useParams`), e por isso o `[codigo]/page.tsx` continua congelado e não mudou. A pergunta normaliza o código como o detalhe (`trim` e maiúsculas): `/fluxo/devolucoes/dev-000437` pergunta pela DEV-000437.
  - **Histórico (`rotulos/base.ts`, congelado):** chave `cancelamento_desfeito` ("Cancelamento desfeito (correção)"). Nenhum código do sistema grava esse evento; ele vem da correção feita à mão no banco da VPS em 23/11 (a DEV-000437 voltou a Pendente de chegada), e antes aparecia no histórico como a chave crua.
  - **Fora, por decisão do usuário:** botão "Registrar chegada" no detalhe e "Procurar pelo produto" no Recebimento.
  - **Motivo:** `rotulos/base.ts` é congelado, e a ação manual da spec §5.2 ganhou proteções que a spec não pedia.
- **E25. Recebimento do pacote que volta do armazém do ML e pelos outros números da etiqueta (extra; o usuário aprovou em 23/11 com "blz"):** branch `recebimento-ml`. A E24 é da branch `cancelar-explicito`.
  - **Caso real (VPS, 23/11):** 345 das 454 devoluções estavam "No CD do marketplace", e o ML começou a mandar esses pacotes de volta à loja. No "Receber pacote" eles falhavam duas vezes:
    - o leitor pegava outro código da etiqueta do ML. Num pacote foi o número do pedido: `000018992531744`, que é o pedido `2000018992531744` da DEV-000071 sem o 2 do começo. Noutro foi o número do envio, `48515208229`, com 11 dígitos; nos rastreios do Mercado Envios ele aparece entre letras (`MM48503476449BRSP02`, `MEL48249814112FMDOR01`);
    - mesmo achada, a No CD caía em "Fale com o Gestor", e só a sincronização do ML mexia nesse status.
  - **Transição nova** em `transicoes.ts` (congelado): `NO_CD_MARKETPLACE → AGUARDANDO_CONFERENCIA`, para Operador e Gestor, que operam o Recebimento (decisão do usuário). É uma linha extra, fora da tabela da spec §5.2. Cancelada e Extraviada continuam bloqueadas, com "Fale com o Gestor".
  - **Busca no Recebimento** (`recebimento.ts` e o arquivo novo `etiqueta-ml.ts`). A primeira regra que acha alguma devolução, em qualquer status, decide:
    1. o rastreio exato, sem mudança, em qualquer canal;
    2. só se nenhuma devolução tem esse rastreio e o código é feito só de dígitos: o pedido do ML, **só nas devoluções do canal `MERCADO_LIVRE`** (o pedido só é único por canal e pedido). Vale o elemento de `pedidos_externos` igual ao código ou, quando o código tem 15 dígitos, igual a "2" + código. Usa `&&` com o índice GIN, junto com o filtro do canal, e compara sempre o número inteiro, sem pedaços. Com o filtro do canal, o tamanho do número não é limitado;
    3. nas mesmas condições: o número do envio do ML, **também só nas devoluções do canal `MERCADO_LIVRE`**. Com 10 a 12 dígitos (hoje são 11; a folga é por segurança), vale o rastreio que casa com `^[A-Z]{2,4}<código>[A-Z]`. A expressão vai como parâmetro. Não há índice, mas a regra só roda quando o rastreio e o pedido não acharam nada.
       - A regra 3 cobre a etiqueta **do mesmo envio** do rastreio guardado. O pacote que o ML manda de volta do armazém num envio novo não é achado por ela: depende da sincronização gravar o rastreio novo (a sincronização de 120 dias, fora desta emenda) ou do fluxo de não identificada. Caso real: o envio `48515208229` não está em nenhum rastreio (consulta do usuário de 23/11). O mais parecido, `MM48506668229BRSP02` (DEV-000228), é outro número, e a regra corretamente não o acha. **Não afrouxar a expressão** (por exemplo, casar pelo final "8229"): isso criaria falso positivo.
    - Todas as achadas em Pendente de chegada ou No CD chegam juntas, como no rastreio repetido. Dentro da transação, o status de cada uma é relido com trava (`SELECT … FOR UPDATE`) e vale o status de agora. Assim, se a sincronização do ML trocou Pendente e No CD entre a busca e o registro (reenvio da triagem), a chegada é registrada assim mesmo, com o `de` certo. Duas leituras ao mesmo tempo continuam: só uma registra. Por defesa, se nada foi registrado e a devolução ainda espera o pacote, a tela mostra "A situação desta devolução mudou agora. Leia o pacote de novo." em vez de "Este pacote já chegou".
    - **Risco aceito, pendente de decisão do usuário:** pelo pedido, "chegam juntas" não é igual ao rastreio repetido. Um rastreio repetido é o mesmo pacote; o mesmo pedido pode ter devoluções de pacotes diferentes, porque a criação pela API é por `devolucao_externa_id`. Exemplo: o pedido tem uma devolução já recebida e outra ainda No CD. Ler de novo a etiqueta do primeiro pacote pelo número do pedido registra a chegada da segunda, que ainda não veio. Mitigação proposta, não feita: quando a busca é pelo pedido e há mais de uma devolução a receber, com rastreios diferentes, não receber nenhuma e pedir para ler o rastreio.
  - **Histórico:** a ação continua `recebida`; nenhuma chave nova. O `de` passa a ser o status de antes (`NO_CD_MARKETPLACE` ou `PENDENTE_CHEGADA`). Em `dados`:
    - `voltouDoArmazemML: true` quando a devolução estava na No CD;
    - quando não foi pelo rastreio, `codigoLido` e `achadaPor` (`PEDIDO_ML` ou `ENVIO_ML`) no lugar de `rastreio`.
    - Arquivo novo `src/modules/historico/complementos.ts` (`complementoDoEvento`). O detalhe (`[codigo]/page.tsx`, congelado) e o histórico do dossiê (`dossie/pdf.ts`) mostram "Chegada registrada (voltou do armazém do ML)".
  - **Tela do Recebimento:** "Chegada registrada · DEV-xxxxxx · voltou do armazém do ML (extra) · data". Quando não foi pelo rastreio, entra a nota "Achada pelo número do pedido do ML (extra)." ou "Achada pelo número do envio do ML (extra).", que também aparece nos avisos "Este pacote já chegou" e "Fale com o Gestor". No anúncio do leitor de tela, um ponto separa a data e a nota.
    - **Câmera (extra):** a etiqueta do ML tem vários códigos, e a câmera continua lendo depois do cartão verde. A câmera manda o formulário por um botão escondido com `origem=camera`. Um "Este pacote já chegou" vindo da câmera, de uma devolução que já está no cartão verde, é a mesma leitura: o cartão verde fica (`mesmaLeituraDaCamera` em `guarda.ts`). Pelo campo (digitação ou leitor USB) nada muda. O e2e `recebimento-camera.spec.ts` usa a câmera falsa do Chromium e um BarcodeDetector falso.
  - **"Conferir pacote" (extra):** continua achando só pelo código DEV ou pelo rastreio exato. Quando não acha, a mensagem diz "Use o código DEV ou abra a devolução pela lista da etapa 2.". Procurar ali também pelo número do pedido e do envio do ML fica como proposta ao usuário.
  - **Sincronização do ML:** não muda. Depois da chegada física, o `proximoStatusML` não move mais a devolução e o rastreio lido fica (spec §7.3). Testes garantem que reaplicar a reclamação com destino armazém, ou o reenvio da triagem, mantém "Aguardando conferência". O filtro e o número "Afetam a reputação" continuam contando a devolução, agora na etapa 2.
  - **Antes do deploy (só leitura na VPS):** `select codigo, rastreio, status from devolucoes where nao_identificada and rastreio ~ '^[0-9]+$';`. Antes desta emenda, ler o número do pedido ou do envio dava "não encontrada", e o operador pode ter criado uma não identificada com esse número como rastreio (ex.: `000018992531744` ou `48515208229`). A regra 1 vem primeiro: a nova leitura acharia a não identificada e diria "Este pacote já chegou", e a devolução No CD verdadeira continuaria parada. Se a consulta trouxer alguma, o Gestor liga ou junta cada uma à devolução do ML pelo fluxo que já existe.
  - **Fora desta emenda:** a nova sincronização de 120 dias; o botão "Registrar chegada" no detalhe e o "Procurar pelo produto" no Recebimento, que o usuário recusou.
  - **Motivo:** `transicoes.ts` e o detalhe da devolução são congelados.
- **E26. A reclamação não se desliga da devolução (23/11, correção aprovada pelo usuário):** branch `religar-reclamacoes`.
  - **Defeito:** quando o ML respondia a reclamação sem a parte da devolução (sem `return` em `related_entities`, ou com a lista de devoluções vazia), `gravarReclamacao` gravava `devolucao_id`, `return_id`, `subtipo` e `status_devolucao` nulos por cima do que já havia.
    - Na produção, 87 de 460 linhas ficaram desligadas.
    - Desligada, a devolução saía do filtro "Afetam a reputação", das "Respostas para dar no ML" e da busca por conta.
    - Também perdia a conta do Bitbrain (`contaDaDevolucao`).
  - **Correção:** no conflito do upsert, essas 4 colunas seguem a regra da D8 (`coalesce` com o valor anterior). O status da reclamação, o motivo, o urgente e a ação continuam acompanhando o ML.
  - **Banco:** migração `0016_religar_reclamacoes`, só de dados, idempotente.
    - Religa pela `devolucoes.reclamacao_id`, só quando exatamente uma devolução do ML tem aquela reclamação.
    - Completa o `return_id` vazio com o `devolucao_externa_id`.
  - **Motivo:** o upsert de `reclamacoes_ml` faz parte do §5.5.
- **E27. Ficha da venda (24/11, extra; o usuário aprovou o desenho com "sim"):** branch `ficha-venda`.
  - **Pedido do admin:** ao digitar ou ler o número do pedido do ML, ver os detalhes **básicos** da venda, ligados à reclamação. Só pedidos que já estão no sistema (opção 2 do usuário). Nada muito específico.
  - **O que a ficha mostra.** É um cartão pequeno, mobile-first, num componente novo:
    - número do pedido, data da venda e conta (empresa do Bitbrain);
    - situação do pedido e da entrega em pt-BR (ex.: "Paga · Entregue"); um código que o sistema não conhece aparece como veio;
    - cada item com foto, nome, SKU, quantidade e valor unitário:
      - a foto vem do cadastro de produtos pelo SKU (E22); sem foto, a ficha fica sem imagem;
      - o nome é o título do anúncio;
    - o total, que é a soma de quantidade × valor. A rota do Bitbrain não manda `total_amount`;
    - o motivo e a situação da reclamação, que já estão gravados;
    - o link "Abrir a venda no ML", o mesmo do "Responda no ML" se já existir.
    - **O valor aparece para todos que veem a devolução** (decisão do usuário).
    - Sem os dados da venda ainda, a ficha diz "Os dados da venda ainda não chegaram do ML." e mostra o resto.
      - **(24/11, aprovado pelo usuário)** A devolução do ML sem reclamação no sistema (criada à mão, sem linha em `reclamacoes_ml` ligada a ela; o número digitado à mão não conta) nunca recebe a venda, que só é lida pela reclamação. Só nesse caso a ficha diz "Sem os dados da venda do ML (devolução sem reclamação no sistema).". A consulta da ficha devolve `temReclamacao`. Com a venda do pedido já lida por outra devolução do pedido, a ficha mostra a venda, como antes.
  - **Banco:** migração `0017` com a tabela `vendas_ml`, em `src/db/schema/mercado-livre.ts`.
    - Colunas:
      - `pedido_id text` (chave primária);
      - `conta text`;
      - `vendida_em timestamptz`;
      - `situacao text`;
      - `situacao_envio text`;
      - `itens jsonb not null default '[]'`;
      - `atualizada_em timestamptz not null`.
    - Uma linha por pedido, porque o mesmo pedido pode estar em mais de uma devolução.
    - Sem dados pessoais: no modo Bitbrain a rota já os tira, e no modo api só estes campos são gravados.
  - **Sincronização:** nenhuma chamada nova ao ML.
    - `obterReclamacao` já lê o `/orders/{id}` e o envio da venda. `mapearReclamacao` passa a devolver `vendas` em `DadosDevolucaoML`.
    - `gravarReclamacao` grava em `vendas_ml` na mesma transação.
    - O esquema do pedido ganha os campos novos de forma tolerante (`.catch(null)`). Um campo fora do formato vira vazio: nunca derruba a sincronização nem o SKU, que já funciona.
    - No conflito vale a regra da D8: o que veio vazio não apaga o que já havia.
  - **As devoluções que já existem:** um passo em segundo plano pede de novo, aos poucos, a leitura das reclamações ligadas a devoluções cujo pedido ainda não tem linha em `vendas_ml`.
    - Usa a mesma fila da sincronização, poucas reclamações por vez, respeitando o limite (`DEVOLUCOES_RPM`, 120/min por empresa).
    - Para sozinho quando não sobra nenhuma.
    - **Como ficou (24/11):** `pedirVendasQueFaltam` (`src/modules/mercado-livre/vendas-pendentes.ts`) roda no fim de cada `ml.varredura` (15 min) e enfileira `ml.sincronizar-reclamacao`.
      - Lotes de até 20 reclamações por conta (empresa do Bitbrain; no modo api, todas juntas), uma a cada 30 s (`iniciarEm`). Uma leitura faz de 6 a 9 chamadas ao ML: ~18 por minuto por conta, cerca de 15% do `DEVOLUCOES_RPM`. As que esperam o pacote (Pendente de chegada e No CD) vêm primeiro.
      - O ritmo é da conta, não da rodada (correção da revisão de 24/11). A linha vazia guarda o horário marcado da leitura. A conta só ganha lote novo quando nenhuma linha vazia dela foi marcada nos últimos 10 min ou para o futuro: o "Sincronizar agora" (D12) no meio de um lote não pede outro, e uma fila atrasada até 10 min também não. O lote novo começa 30 s depois da última leitura marcada ou feita da conta. O limite continua aproximado: o `iniciarEm` é só o horário mais cedo, e com a fila atrasada mais que isso as leituras vencidas rodam uma atrás da outra.
      - Só as contas que a varredura lê (marcadas e disponíveis); no modo api, só com a conta do ML ativa. Só pedidos feitos só de dígitos.
      - Ao pedir, grava para cada pedido da devolução uma linha vazia em `vendas_ml`, que a leitura preenche pela regra da D8. Assim o passo não pede o mesmo pedido no lote seguinte. A ficha mostra essa linha vazia como "Os dados da venda ainda não chegaram do ML.".
      - A linha que continua vazia (o ML recusou o pedido ou a reclamação, ou a conta ficou indisponível ou pediu nova conexão no meio do lote) é pedida de novo depois de 1 dia, uma vez por dia, enquanto a devolução está no Recebimento ou na conferência (Pendente de chegada, No CD, Aguardando conferência ou Em conferência), onde a ficha é usada. Fechada a devolução, a ficha fica com o aviso. Um limite de tentativas pediria uma coluna nova em `vendas_ml`; a regra do status faz esse papel.
  - **Onde a ficha aparece:**
    1. **Detalhe da devolução** (`[codigo]/page.tsx`, congelado): seção "Venda (extra)" nas devoluções do ML.
    2. **Receber pacote:** quando a regra 2 da E25 acha a devolução pelo número do pedido, a chegada **deixa de ser registrada sozinha**.
       - Com uma devolução do pedido esperando o pacote (Pendente de chegada ou No CD), a tela mostra a ficha com o botão "Dar chegada".
       - Com mais de uma, a tela lista as devoluções (código DEV, foto e produto), cada uma com "Dar chegada", e a pessoa toca na que chegou. Isso resolve o "risco aceito" da E25.
       - Pelo rastreio e pelo número do envio, nada muda.
       - "Este pacote já chegou" e "Fale com o Gestor" continuam como na E25.
       - A chegada mantém as garantias da E25: ela relê o status com trava, e de dois toques só um registra.
       - Na câmera, ler de novo o mesmo pedido com a ficha aberta não a fecha.
    3. **Conferir pacote:** aceita também o número do pedido, pela mesma regra da E25 (só no canal ML, o número inteiro, e com 15 dígitos vale "2" + código).
       - Mostra a ficha com "Iniciar conferência". Com mais de uma devolução aberta, lista as devoluções.
       - A mensagem de "não encontrada" passa a citar o pedido.
    4. **Retirada do Full:** o botão "Etiqueta amarela (devolução do ML)" abre o campo "Número do pedido (impresso na etiqueta)".
       - Se achar, mostra a ficha com "Dar chegada nesta devolução". O botão registra a chegada como no Receber pacote, pela transição da E25 (No CD ou Pendente → Aguardando conferência).
       - O produto não entra na contagem do estoque da retirada.
       - Produto sem etiqueta amarela continua pelo EAN, como estoque.
    - **Como ficou (24/11, telas):**
      - A busca pelo pedido é uma só, a da E25: `devolucoesDoPedidoML` (`recebimento.ts`), usada pelo Receber pacote, pelo Conferir pacote (`localizar.ts`) e pela Retirada do Full (`procurarPeloPedidoML`).
      - Pelo pedido, `receberPorRastreio` devolve `escolher`, com as devoluções que esperam o pacote. A chegada é registrada por `darChegadaPeloPedido`, numa devolução só. O servidor confere de novo que ela é do ML e tem o pedido lido, e um id de outra devolução nunca registra. A Retirada usa `darChegadaPelaEtiquetaAmarela`, com a retirada Aberta e travada.
      - Os botões da ficha ("Dar chegada", "Iniciar conferência", "Dar chegada nesta devolução") só valem 0,7 s depois de a ficha aparecer. É o mesmo tempo da E24, porque a ficha empurra o botão de antes para baixo e o 2º toque de um toque duplo cairia nela. Durante o envio, os botões ficam travados.
      - Câmera do Receber pacote (correção da revisão de 24/11):
        - Com a ficha (ou a lista) na tela, a câmera não manda leitura nenhuma: nem o mesmo pedido, nem outro código da etiqueta (o número do envio novo do armazém, o rastreio novo ou o QR). A pessoa toca em "Dar chegada" ou digita outro código no campo, como no "Rastreio não encontrado" (`podeAceitarLeitura` em `guarda.ts`). Sem isso, um código que o sistema não conhece trocaria a ficha por "Rastreio não encontrado", e o caminho oferecido criaria uma não identificada a mais.
        - O cartão verde de **qualquer** chegada (pelo rastreio, pelo número do envio ou por "Dar chegada") fica diante de outro código do mesmo pedido. `receberPorRastreio` manda, junto da escolha, os códigos de todas as devoluções do pedido, em qualquer status (`codigosDoPedido`), e `mesmoPedidoDaCamera` os compara com os códigos DEV do cartão, como a `mesmaLeituraDaCamera` da E25. Assim a outra devolução do pedido não toma o lugar do cartão, e um toque não registra a chegada de um pacote que não veio.
        - Pelo pedido, o "Este pacote já chegou" e o "Fale com o Gestor" falam da devolução mais recente do pedido, que pode ser outra. Pela câmera, se o cartão verde é de uma devolução desse pedido, ele fica.
        - **(extra; confirmado pelo usuário em 24/11):** quando outra devolução do pedido ainda espera o pacote, o cartão verde que ficou ganha, em destaque e no anúncio do leitor de tela, o aviso "Do mesmo pedido, a DEV-… ainda espera o pacote. Se ele está com você, digite o número do pedido no campo abaixo (extra)." Sem o aviso, quem recebe pela câmera os dois pacotes do mesmo pedido veria só "Chegada registrada" e seguiria, com o 2º ainda esperando.
        - **O amarelo "Este pacote já chegou" (24/11, aprovado pelo usuário)** tem a mesma proteção. Antes, com o amarelo de A (lida pelo rastreio ou pelo número do envio), a câmera lendo o número do pedido na mesma etiqueta trocava o cartão pela ficha de B, do mesmo pedido, com "Dar chegada". Agora, se o pedido tem a devolução do amarelo, o amarelo fica e ganha o mesmo aviso das que ainda esperam (em destaque e no anúncio). Como no verde (regra da E25), o "já chegou" da mesma devolução lido de novo pela câmera (o rastreio ou o número do envio) também não troca o amarelo: sem isso, a câmera que alterna entre o rastreio e o pedido da etiqueta tiraria e poria o aviso a cada leitura. O estado do aviso marca `jaChegou`, e `mesmaLeituraDaCamera` (`guarda.ts`) vale para os dois cartões. O "Fale com o Gestor" continua como antes.
        - Pelo campo (digitação ou leitor USB), a resposta nova aparece.
      - "Concluir retirada" (decisão do usuário de 24/11: "sim, pode concluir só com etiqueta amarela"): exige a foto da etiqueta e pelo menos 1 item bipado **ou** pelo menos 1 chegada dada pela etiqueta amarela nesta retirada. A spec da retirada do Full (`2026-11-16-retirada-full-design.md`) pedia o item bipado; esta é a exceção. As chegadas são contadas pelo evento `recebida` da devolução com `dados.retiradaFull` igual ao código da retirada (`contarChegadasEtiquetaAmarela`, em `retiradas/consultas.ts`), dentro da trava da retirada. Sem item e sem chegada, continua "Bipe pelo menos 1 produto.". A entrada de estoque (Volta ao armazém) continua só com os itens bipados. O rodapé da tela mostra "N itens · N devolução(ões) pela etiqueta amarela (extra) · RF-…".
  - **Histórico:** a ação continua `recebida`. Em `dados`:
    - `achadaPor: 'PEDIDO_ML'` e `codigoLido`;
    - `voltouDoArmazemML` quando a devolução estava No CD;
    - `retiradaFull: 'RF-…'` quando a chegada veio da Retirada do Full. O complemento mostra "(pela Retirada do Full RF-…)".
  - **Fora desta emenda:**
    - as mensagens com o comprador (o Bitbrain não libera);
    - os pedidos que não estão no sistema;
    - o QR da etiqueta amarela (traz um ID que o ML não informa);
    - a linha do tempo dos envios, o dinheiro, os detalhes da triagem e o botão "Atualizar do ML".
  - **Motivo:** o detalhe da devolução e o upsert do ML (§5.5) são congelados. Além disso, a E25 registrava sozinha a chegada achada pelo pedido.
- **E28. Dossiê mais enxuto e fotos e vídeo que abrem pelo PDF (24/11, pedido do administrador; o usuário aprovou):** branch `dossie-enxuto`. A E27 está na branch `ficha-venda`.
  - **Vale só para o PDF do dossiê de provas (E23).** A tela do sistema continua com o histórico e os nomes. Nada muda no que é gravado no banco.
  - **Sai do PDF:**
    - a seção "Histórico" e a linha dela no índice;
    - a seção "Integridade dos arquivos (SHA-256)", com os textos que falam de integridade ou SHA-256 (abertura, assunto e metadados do PDF);
    - a foto do anúncio do ML em cada unidade, com os avisos "Referência do anúncio (não é prova)". O usuário entendeu "tirar a referência" assim e não vetou;
    - o nome das pessoas: "Recebida por", "Conferente", "Enviado por", "Gerado … por" e o autor nos metadados.
  - **Carimbo das fotos** (muda a decisão 6 da spec, a pedido do administrador): as fotos enviadas daqui em diante ganham o carimbo só com a data e a hora e o código DEV ("12/11/2026 14:03 · DEV-000123"), sem o nome. As fotos antigas já têm o nome gravado no arquivo e ficam como estão. O histórico da tela continua dizendo quem enviou.
  - **Abrir pelo PDF:**
    - cada foto da conferência e o quadro do vídeo viram link para o arquivo guardado;
    - a seção do vídeo ganha também o link visível "Assistir ao vídeo";
    - a foto abre em tamanho original. O vídeo toca no navegador, no celular e no computador, com controles e sem baixar; vale Range (206) e `playsinline`;
    - **sem login** (decisão do usuário: quem tiver o PDF, por exemplo o analista do ML, consegue abrir).
  - **Segurança dos links públicos:**
    - assinatura HMAC com `SEGREDO_LINKS`, com um prefixo próprio, separado dos links de sessão do `/api/arquivos`: um link de sessão não abre a rota pública, e um link público não abre a de sessão;
    - **prazo de 90 dias**. Depois disso o link diz que expirou e pede para gerar o PDF de novo, o que cria links novos;
    - só abre arquivo de evidência; caminho fora da pasta das mídias é recusado;
    - mantém os mesmos cabeçalhos de segurança do `/api/arquivos` (`nosniff`, CSP `sandbox`), exceto o que o player do vídeo precisar;
    - os links usam o endereço público do sistema (https, atrás do nginx), tirado do pedido que gera o PDF.
  - **Motivo:** o conteúdo do dossiê e o carimbo (spec §9, decisão 6) foram fixados antes. A rota pública de arquivos é nova.
- **E29. Bancada do Operador, Corrigir (Gestor) e Apagadas (27/11, extra; o usuário aprovou as três partes com "isso", "isso" e "top"):** desenho na branch `bancada-gestor`. A frente A fica na branch `bancada-operador` e a frente B na `corrigir-gestor`.
  - **Por quê:** um funcionário só vai receber e conferir o dia todo, e os gestores vão acompanhar. Hoje a tela dele mostra o quadro inteiro, a devolução e a volta do Full se misturam no Receber pacote, e nada feito por engano pode ser apagado ou corrigido, nem pelo Gestor.
  - **Parte 1: Bancada do Operador (frente A).**
    - **Rota `/bancada`.** É a tela inicial do OPERADOR, depois do login e ao abrir `/fluxo`. A barra de baixo dele tem só a aba "Bancada".
    - **O Operador não tem** o quadro, a busca, as etapas, o "Afetam a reputação", o menu "O que você quer fazer?", a Nova devolução, a importação de devoluções nem a planilha Volta ao armazém. Esses endereços levam à Bancada.
    - **Muda a spec §6.9:** o Operador só recebe e confere. Criar e importar devolução passa a ser só do Gestor. Sugestão de nomes para a matriz: `cadastrar_devolucoes` (Gestor) e `acompanhar` (Fiscal e Gestor: quadro, busca, etapas e planilha). O Fiscal não muda.
    - **No topo:** o botão grande **"Chegou um pacote"**, com câmera, leitor USB ou digitação. Reaproveita o Receber pacote de hoje, com as proteções da câmera da E27.
    - **Embaixo:**
      - **"Esperando conferência (N)":** as devoluções AGUARDANDO_CONFERENCIA, na ordem da etapa 2 (urgentes do ML primeiro), com "Conferir". As EM_CONFERENCIA travadas com o próprio usuário aparecem com "Continuar";
      - **"Retirada do Full aberta":** as retiradas ABERTA, com "Continuar".
    - **Depois da leitura:**
      - **pelo rastreio:** a chegada é registrada na hora (cartão verde de hoje). Aparecem **"Conferir agora"**, que abre a conferência dessa devolução travada com quem tocou, e **"Próximo pacote"**, que limpa e volta ao campo. Se a chegada registrou mais de uma devolução, cada código tem o seu "Conferir";
      - **pelo número do pedido:** a ficha da venda com "Dar chegada" (E27). Depois do toque, os mesmos dois botões;
      - **código desconhecido:** a pergunta **"De onde veio este pacote?"**, com dois botões do mesmo tamanho:
        - **"Do armazém do ML (Full)"**, com a dica "remetente MELI e 'Ret. ID' na etiqueta". Abre a Retirada do Full com esse código (`criarRetirada`);
        - **"De cliente, sem cadastro"**, com a dica "vira não identificada e o Gestor liga depois". Registra a não identificada, como hoje;
      - **pacote que já chegou:** o aviso amarelo de hoje.
    - **Por que perguntar e não descobrir sozinho:** o teste de 27/11 na VPS (`/shipments/{id}` pela rota do Bitbrain, nas 5 contas) deu 404 do próprio ML para os envios das retiradas `48609944489` e `48515208229`. O envio da retirada não é das contas do vendedor, e o código de barras tem o mesmo formato de um envio de devolução. Toda devolução do ML está no sistema e é achada, então código desconhecido quase sempre é Full.
    - **Gestor:** continua com o quadro e o menu. No menu dele, "Receber pacote" abre a Bancada.
  - **Parte 2: Corrigir (Gestor) (frente B).** No detalhe da devolução e da retirada aparece a seção **"Corrigir (Gestor)"**, só para o Gestor.
    - **Regras de todas as correções:**
      - cada correção grava um evento no histórico com quem, quando e o valor antes e depois;
      - apagar e desfazer pedem um passo de confirmação, com botão vermelho e a trava do toque duplo, como na E24;
      - o servidor recusa o que a regra não deixa, com a mensagem do motivo;
      - o que já saiu do sistema não volta: NF autorizada, lote enviado ao fornecedor e o que já foi mandado ao ML.
    - **Na devolução:**
      1. **Trocar o estoque do item (Bom ↔ Problema).** Ir para Problema pede o motivo, como na conferência (CHECK `itens_destino_motivo`).
         - Antes da NF, só troca.
         - Depois da NF, BOM (DISPONIVEL_VENDA) → PROBLEMA entra no lote ABERTO do fornecedor do `produto_recebido`, pela mesma regra da autorização da NF (§5.3 da spec). PROBLEMA (EM_LOTE em lote ABERTO) → BOM sai do lote e vai para DISPONIVEL_VENDA. É recusado o item já ENVIADO ou RESOLVIDO, ou num lote que não está mais ABERTO.
         - Ao ir para Problema, abre a contestação AGUARDANDO_GESTOR, como o fim da conferência faria. Ao voltar para Bom, a contestação ainda AGUARDANDO_GESTOR é descartada; a já enviada fica, e a tela avisa.
         - A planilha Volta ao armazém acompanha, porque é calculada.
      2. **Reabrir a conferência** (AGUARDANDO_NF → AGUARDANDO_CONFERENCIA, Gestor). Tudo o que foi preenchido fica, e quem abrir a conferência (Operador ou Gestor) continua de onde estava. A contestação ainda AGUARDANDO_GESTOR é descartada e volta a ser criada no fim da nova conferência.
      3. **Desfazer a chegada** (AGUARDANDO_CONFERENCIA, EM_CONFERENCIA ou AGUARDANDO_NF → PENDENTE_CHEGADA, ou NO_CD_MARKETPLACE se a chegada veio de lá pela E25; Gestor).
         - Some a chegada (quem e quando), e são descartadas as fotos do pacote, a conferência feita e a contestação ainda AGUARDANDO_GESTOR. A confirmação diz isso.
         - A trava da conferência é solta.
         - Não vale para a não identificada, que não tem para onde voltar: nela o caminho é apagar.
      4. **Editar os dados preenchidos no sistema:** produto recebido, observações e o rastreio das que não vieram do ML. O motivo do item muda pela troca de estoque (item 1). A quantidade se corrige reabrindo a conferência (item 2) e marcando a unidade como ausente, porque cada item é uma unidade. O que vem do ML não é editável, porque a sincronização sobrescreveria.
      5. **Cancelar ou marcar como extraviada com a conferência por terminar** (AGUARDANDO_CONFERENCIA e EM_CONFERENCIA → CANCELADA ou EXTRAVIADA; Gestor). Estende a E24, que só valia em PENDENTE_CHEGADA. **Decisão do usuário de 30/11:** a devolução já conferida (AGUARDANDO_NF, com unidades no Estoque Bom e no Problema) não se cancela direto: o Gestor reabre a conferência (item 2) e então cancela. Onde o botão some, a tela diz "Para cancelar uma devolução já conferida, reabra a conferência primeiro."
      6. **Apagar**, em qualquer status, desde que não haja NF de devolução autorizada (se houver, o Fiscal cancela a NF primeiro). A trava da conferência é solta. A contestação dela sai da lista junto; a que já foi enviada ao ML continua lá. Vale também para a do ML: a linha continua no banco, escondida, e a sincronização não cria outra.
    - **Na Retirada do Full:**
      7. **Reabrir uma retirada concluída** (CONFERIDA → ABERTA), para corrigir itens e quantidades.
      8. **Apagar.** As devoluções que tiveram chegada pela etiqueta amarela dentro dela não mudam; se precisar, use o "Desfazer a chegada" nelas.
    - Já existiam e continuam: "Liberar trava" e ligar a não identificada (`identificarDevolucao`).
  - **Apagadas (frente B).**
    - **Apagar esconde, não exclui:** migração `0018` com `apagada_em` e `apagada_por` em `devolucoes` e em `retiradas_full`.
    - **Tudo ignora o que está apagado:** quadro, etapas, listas, busca, contagens, alertas, painel, Bancada, recebimento (a leitura não acha a apagada), planilha Volta ao armazém, contestações, lotes, dossiê e a sincronização do ML, que continua achando a linha e não a recria.
    - **Lista "Apagadas"**, só do Gestor, pelo menu "O que você quer fazer?" ("Apagou algo por engano"): o que foi apagado, por quem e quando, com **"Restaurar"**, que limpa a marca e devolve exatamente para onde estava.
    - **90 dias:** uma tarefa diária apaga de vez o que está há mais de 90 dias na lista, com as fotos e os vídeos. Na devolução do ML fica só a linha mínima com o vínculo da reclamação, escondida, para a sincronização não criar de novo.
    - **Muda a spec:** §5.2 ganha as transições do Gestor dos itens 2, 3 e 5; o prazo de guarda (§9) ganha os 90 dias das apagadas.
  - **Dono dos arquivos:** a frente A mexe na Bancada, no Receber pacote, na matriz de permissões, nas abas e no menu do Fluxo. A frente B mexe na migração `0018`, no detalhe da devolução e da retirada, nos serviços de correção, nas consultas (filtro das apagadas), na tarefa dos 90 dias e na lista Apagadas. Onde as duas tocam o mesmo arquivo (o menu do Fluxo para o link "Apagadas" e a consulta da Bancada, que precisa ignorar as apagadas), a integração junta.
  - **Testes:** TDD. Unidade e integração em cada correção e nas regras de recusa. E2e no celular e no computador: o Operador recebe uma devolução pelo rastreio e confere com "Conferir agora", recebe um código desconhecido e abre a retirada pelo "Do armazém do ML (Full)"; o Gestor troca Bom → Problema depois da NF (o item entra no lote), desfaz uma chegada, apaga e restaura uma devolução e uma retirada.
  - **Como ficou (27/11, integração `integracao-27-11` e revisão):**
    - **Bancada:** `/bancada` com a matriz `acompanhar` (Fiscal e Gestor) e `cadastrar_devolucoes` (Gestor). A fila ignora o que está apagado e mostra só os selos "Urgente" e "Não identificada" (decisão de 27/11: o prazo do ML, o Full e a reputação ficam no painel do Gestor). O aviso "DEV-… conferida." sai do `?conferida=` depois de mostrado. Quem não acompanha (o Operador) vê "← Bancada" no detalhe e no Conferir pacote, e "Desistir" da conferência o leva à Bancada.
    - **Receber pacote (proteções novas, extra):**
      - pela câmera, com o cartão verde (ou o amarelo "já chegou") na tela, o código desconhecido (ou longo demais) é a mesma etiqueta: o cartão fica. Depois do "Próximo pacote" a leitura vai com `proximo=1` e o desconhecido pergunta; os códigos lidos com o cartão na tela são ignorados. Com o cartão na tela, um código desconhecido só pergunta depois do "Próximo pacote" ou digitado no campo;
      - "De onde veio este pacote?": enquanto uma das duas respostas é enviada, nada mais vale; "Ler outro código (extra)" tira a pergunta e volta a ler (o código descartado que a câmera continua vendo é ignorado);
      - a não identificada com a câmera aberta: a câmera fecha e as Fotos 1 e 2 aparecem;
      - DEV-… e RF-… digitados dizem onde a devolução (ou a retirada) está, com "Conferir agora" ou "Continuar", sem a pergunta; o servidor recusa criar Retirada do Full ou não identificada com esses códigos. A chegada continua só pelo rastreio ou pelo pedido (§6.2).
    - **Corrigir (Gestor):**
      - a nova conclusão depois de reabrir ou desfazer manda o resultado ao ML com a chave `${id}:N` (N = rodadas de correção); Problema → Bom que descarta a contestação manda de novo com `${id}:troca:N`. A API do ML nunca é chamada dentro da transação do Gestor;
      - a tarefa `ml.enviar-resultado` não faz nada fora da conferência terminada (reaberta, chegada desfeita ou cancelada depois de enfileirada);
      - o "OK" só pendente (modo bitbrain) sai de "Respostas para dar no ML" ao reabrir, ao desfazer e quando a conferência passa a ter problema (`ml_ok_pendente_descartado`); a nova conclusão sem problema o põe de volta. O "OK" respondido à mão ou enviado não volta;
      - com a contestação enviada, pedida ou que falhou, o "OK" não vai nem fica pendente (`ml_resultado_divergente`);
      - depois do "OK" já dado, a contestação continua sendo aberta (item 1), com a divergência no histórico e o aviso na tela. **A confirmar com o usuário** (ver o andamento);
      - desfazer a chegada é recusado com a contestação enviada, que falhou ou com o envio pedido (as fotos e o vídeo são a prova dela); reabrir é recusado enquanto o envio foi pedido;
      - a unidade num lote (NF cancelada com o lote adiante, decisão 13) trava apagar, reabrir, desfazer e, em Aguardando NF, trocar o estoque. Não há ação para tirar a unidade do lote;
      - trocar o estoque decide pelo status da devolução e recusa a unidade de outra devolução (o id da página vai por bind). A unidade ausente diz o caminho pelo estado; na concluída sem NF (todas ausentes) não há correção além de apagar;
      - corrigir o produto de uma unidade Sem fornecedor para um produto com fornecedor a põe no lote Aberto dele (§5.3);
      - cancelar ou extraviar leva as pendências do ML junto: a contestação que falhou no envio e a de envio já pedido são descartadas na hora, dentro da transação, com `contestacaoDescartadaFalhou` ou `contestacaoDescartadaEnvioPedido` no evento, e a tela diz que o envio pedido não vai. Só a contestação ENVIADA (já está no ML) fica, com o aviso próprio. A tarefa `ml.enviar-contestacao` continua recusando a devolução cancelada ou extraviada, sem chamar o ML, como rede de segurança (descarta a contestação com o motivo no histórico);
      - as correções do Gestor esperam no máximo 5 s pela linha da devolução (`lock_timeout`, só nessa leitura): se a tarefa do resultado a segura enquanto fala com o ML, a tela diz "Esta devolução está enviando o resultado ao ML. Tente de novo em instantes.";
      - **Planilha Volta ao armazém (decisão do usuário de 30/11, migração `0019`):** reabrir a conferência (ou a retirada) e concluir de novo MANTÉM a data da primeira conclusão, para o estoque não ser lançado duas vezes. A coluna `entrou_na_planilha_em` (em `itens_devolucao` e `itens_retirada_full`) guarda a data em que a unidade (ou o item) entrou; a planilha usa `coalesce(entrou_na_planilha_em, conferida_em ou concluida_em)`. A unidade ou o item novo (inclusive o que só virou Bom depois) entra com a data da nova conclusão; a migração preenche o que já estava na planilha com a data de hoje. A troca de estoque para Bom depois da conclusão grava a data da conclusão da devolução na coluna (para uma nova conclusão não a mudar de dia); a conclusão deixa a coluna vazia na unidade que não é do Estoque Bom (se ela voltar a Bom depois, entra na data daquele momento). Desfazer a chegada recomeça (a coluna volta a vazio) e continua avisando "lance só a diferença". Mudar a quantidade de um item de retirada já lançado também pede lançar só a diferença;
      - "Corrigir e reenviar" (Fiscal) trava a devolução e recusa a apagada e a que saiu de Aguardando NF; a NF de venda e a escolha do item ignoram a apagada, e a montagem recusa a apagada (no worker, a NF vira rejeitada antes da SEFAZ).
    - **Apagadas:** a lista traz as 300 mais recentes de cada tipo e diz quantas há acima disso. O expurgo deixa a linha mínima também na devolução com NF (o registro fiscal fica). Com o prazo de 90 dias vencido, "Restaurar" some e o servidor recusa (a tarefa diária está apagando os arquivos). A leitura do rastreio de uma devolução apagada dá "De onde veio este pacote?".
    - **Spec:** §5.2 com as transições do Gestor, §6.9 com a matriz nova e §9 com os 90 dias das apagadas.

- **E30. Destino de cada item da Retirada do Full: Estoque Bom ou Estoque Problema (30/11/2026, extra; pedido do dono do produto).** O Operador (um funcionário, em outro estado, o dia todo) recebe a mercadoria, analisa e decide para onde ela vai. Nas devoluções isso já existia (passo "Destino de cada unidade" da conferência, §6.3). Na Retirada do Full o item só tinha quantidade e entrava direto na planilha "Volta ao armazém", e os gestores, que acompanham de longe, não viam o que o Operador decidiu. **Decisão do usuário sobre o item ruim:** "só registrar e mostrar ao Gestor". O Estoque Problema numa retirada NÃO entra em lote de fornecedor nem em NF: fica marcado, com motivo e observação, numa lista para os gestores decidirem depois. A Retirada do Full continua sem NF e sem lote; a etiqueta amarela (E27) e o "De onde veio" (E29) não mudam.
  - **O que muda:**
    1. **Dados (migração `0020_destino_retirada`).** `itens_retirada_full` ganha `destino` (`destino_item`: BOM ou PROBLEMA), `motivo` (`motivo_item`, o mesmo conjunto da devolução) e `observacao` (até 500). CHECK `itens_retirada_full_destino_motivo`: sem destino, sem motivo; BOM, sem motivo; PROBLEMA, com motivo diferente de AUSENTE. **Decisão de desenho ("não decidido"):** `destino` é **nulo** até a decisão, em vez de NOT NULL com default BOM. Assim "não decidido" se vê na tela e no banco, e o item novo nunca vira Bom por esquecimento (o que lançaria estoque sem ninguém olhar). O backfill da migração marca BOM só os itens das retiradas já CONFERIDA, que continuam lançadas como Bom e na planilha; os itens de retirada ainda ABERTA ficam sem destino, e o Operador decide antes de concluir.
    2. **Operador (`operar_devolucoes`, que o Gestor também tem).** Na tela da retirada aberta, cada item ganha a pergunta "Para onde vai este item?" com "Estoque Bom" e "Estoque Problema" (o mesmo padrão visual e de acessibilidade do `PassoDestino`), o motivo (select) e a observação, salvando ao escolher (o Problema só salva com o motivo). "Concluir retirada" avisa "Escolha o destino do item que falta..." e "Escolha o motivo do Estoque Problema." O servidor (`concluirRetirada`) recusa a conclusão com item sem destino. Foto do defeito: o fluxo da retirada já tem a "Foto do item", opcional; ela continua opcional (não se pede foto nova). O salvar do destino não desabilita o botão Concluir: o toque nele tira o foco da observação (que salva) e não pode se perder.
    3. **Planilha "Volta ao armazém".** Só os itens da retirada com destino BOM entram (a lista, o resumo e o `.xlsx`). A regra da E29 fica: a data é `entrou_na_planilha_em`; reabrir e concluir de novo mantém a data da primeira conclusão. A conclusão grava a coluna só nos itens Bom; no Problema ela fica nula (como na devolução). Se o Gestor trocar Problema → Bom depois da conclusão, a coluna recebe a data da conclusão da retirada (como `trocarDestinoItem` da devolução); Bom → Problema zera a coluna e o item sai da planilha.
    4. **Gestor acompanha.** No detalhe da retirada, cada item mostra o selo do destino (Estoque Bom ou Estoque Problema, com as cores da conferência), o motivo e a observação; o item sem decisão mostra "Destino não decidido". O histórico ganha `retirada_full_destino_decidido` ("Destino do item decidido", quem e quando; só o destino e o motivo geram evento, a observação sozinha não) e a linha de detalhe "Item: Estoque Problema (Avariado)". Nova página `/fluxo/retiradas-full/problema` ("Estoque Problema das retiradas", `acompanhar`: Fiscal e Gestor; o Operador vai para a Bancada), com o link na lista das Retiradas do Full e filtro por motivo e por código da retirada; cada cartão mostra o código (link para a retirada), o produto, a quantidade, o motivo, a observação e a situação da retirada. A apagada não aparece.
    5. **Corrigir (Gestor), `trocarDestinoItemRetirada`.** Na retirada CONFERIDA, o Gestor troca o destino de um item (Bom ↔ Problema, com motivo e observação), com passo de confirmação e o aviso da planilha. Grava o evento `retirada_destino_trocado` ("Destino do item da retirada trocado (Gestor)") com `{ antes, depois }`. Respeita a apagada (a retirada não é achada), recusa a retirada Aberta (lá o Operador decide), "Nada mudou", item de outra retirada e Problema sem motivo, com a retirada travada `FOR UPDATE` na transação. O `lock_timeout` curto de `espera-da-linha.ts` **não** se aplica: ele existe porque o job `ml.enviar-resultado` segura a linha da devolução enquanto fala com o ML, e a retirada não tem esse job. Reabrir a retirada continua como estava.
    6. **Dividir o item (extra, decisão do usuário de 30/11, depois da revisão; migração `0021_dividir_item`).** O item com quantidade 2 ou mais pode ser dividido em duas linhas, cada uma com o seu destino (ex.: 5 → 4 no Estoque Bom e 1 no Estoque Problema). Na retirada ABERTA, o Operador toca em "Dividir este item", diz quantas unidades vão para o Estoque Problema (de 1 até quantidade − 1) e escolhe o motivo (e a observação). `dividirItem` cria a 2ª linha do mesmo produto, EAN e descrição, com a quantidade pedida e destino PROBLEMA, e reduz a original, que fica com o destino que tinha (ou sem destino). "Juntar de volta" (`juntarItem`) soma a linha na outra do mesmo produto (a mais antiga) e apaga a linha que sai; se os destinos eram diferentes, a linha que fica volta a "não decidido". As duas operações rodam numa transação com a retirada travada `FOR UPDATE` (por isso concorrem com `concluirRetirada` sem furo), recusam retirada não aberta, apagada, item de outra retirada, quantidade inválida e perfil sem `operar_devolucoes`, e gravam `retirada_full_item_dividido` e `retirada_full_itens_juntados` com antes e depois. A soma das quantidades nunca muda. **Migração `0021`:** remove os UNIQUE por produto e por EAN de `itens_retirada_full` (impediam duas linhas do mesmo produto na retirada); a inclusão por EAN soma na linha existente sob a trava da retirada, e com o item dividido soma na primeira linha que não é Problema (só se todas forem Problema, na primeira), sem criar uma 3ª linha. A foto do item fica na linha original; a nova linha tem a dela, opcional. O Gestor vê as duas linhas, troca o destino por linha, e a planilha soma só as linhas Bom.
    7. **Revisão: data da planilha do item que deixou de ser Bom.** `concluirRetirada` deixa `entrou_na_planilha_em` nulo nos itens com destino diferente de BOM (como na devolução). Antes, o item Bom reaberto, mudado para Problema e concluído mantinha a data antiga, e uma troca posterior do Gestor para Bom o devolvia à planilha na data da primeira conclusão; agora entra na data da conclusão atual. O formulário "Trocar destino" do Corrigir é refeito (chave por destino, motivo e observação) quando a troca volta à mesma URL.
  - **Testes:** unidade (`validarDecisaoItem`, `pendenciasParaConcluir`, o detalhe do histórico, `EscolhaDestino` na `TelaRetirada`, o formulário do Corrigir e as ações); integração (`retiradas/destino.int.test.ts`: decidir, concluir exige todos decididos, planilha só Bom e a data, reabrir e concluir mantém a data, trocar do Gestor nos dois sentidos, apagada e Aberta recusadas, a lista do Problema com filtros, retiradas antigas intactas, o backfill e os CHECK da migração); e2e no computador e no celular (`retirada-full.spec.ts`: o Operador decide Bom e Problema num item e conclui; `retirada-destino.spec.ts`: o Gestor vê a decisão e troca, o Fiscal vê a lista com filtro, o Operador vai para a Bancada; `estoque-bom.spec.ts`: a planilha só traz o Bom). Divisão: `validarDivisao`, a preferência do EAN bipado, o formulário Dividir e o Juntar de volta na tela, as ações; integração (`destino.int.test.ts`: 5 → 4+1 com evento, a planilha soma 4, recusas, juntar com destinos iguais e diferentes, EAN soma na linha Bom, dividir e concluir ao mesmo tempo, troca do Gestor por linha, o cenário reabrir → Problema → concluir → Gestor volta para Bom, a 0021); e2e no computador e no celular (o Operador divide 5 em 4+1, marca 4 Bom, 1 Problema com motivo e conclui; o Gestor vê as duas linhas; a planilha traz 4).
  - **Como ficou (30/11, branch `e30-destino-retirada`, a partir do `main` `6750877`):**
    - O item da retirada sem destino é "não decidido" (nulo). Os existentes: BOM nas retiradas conferidas, nulo nas abertas.
    - Achado do e2e: o botão Concluir não pode ficar desabilitado durante o salvar do destino (o toque que tira o foco da observação salvava e perdia o clique). O destino salva numa transição própria.
    - Achado do e2e: a lista do Problema refaz os campos do filtro quando o filtro muda (o "Limpar" é navegação do cliente).
    - **Fica de fora:** foto copiada para a linha dividida (a nova linha tem a sua, opcional); foto do defeito obrigatória no Problema da retirada (a foto do item continua opcional); lote ou NF para o Problema da retirada (decisão do usuário: só registrar e mostrar); aviso ao Gestor quando surge um item novo no Problema (a lista só se consulta); o Operador não vê a lista do Problema (só o detalhe da retirada).

### Emenda E31 (extra): pacote de outro marketplace no Recebimento (01/12/2026)

- **Pedido do usuário (dono do produto):** pacotes de Shopee, Magalu, TikTok Shop, Amazon e Shein são recebidos pelo Operador como os do Mercado Livre, com os mesmos passos; a diferença é que só o ML tem conexão automática.
- **Como ficou (01/12, branch `e31-outros-marketplaces`, a partir do `main` `c5160f3`; sem migração):**
  - **A escolha (extra):** na pergunta "De onde veio este pacote?" da Bancada/Receber, o botão "Devolução de cliente" (antes "De cliente, sem cadastro") não registra mais nada: abre "De qual marketplace?" com Mercado Livre, Amazon, Shopee, Magalu, TikTok Shop, Shein e "Não sei", mais o "Voltar". Cada botão tem alvo de toque de 64 px no mínimo e a própria trava do toque duplo de 0,7 s (a escolha aparece no lugar dos dois botões de origem). "Não sei" é a não identificada sem canal, exatamente como era. O texto da tela avisa que só o ML tem conexão automática e que, para um código que o sistema não conhece, nenhum marketplace é consultado, nem o ML.
  - **A devolução criada:** `criarNaoIdentificada(db, rastreio, usuario, agora, canal)` grava o `canal` escolhido (o evento `criada_nao_identificada` leva `canal` nos dados quando há). **Decisão de desenho:** com ou sem canal o pacote continua não identificado (`nao_identificada = true`). Motivo: o código é desconhecido, então não há pedido nem unidades, e a conferência é por unidade (`iniciarConferencia` recusa devolução sem unidades). O Gestor liga o pedido e as unidades em "Identificar devolução", que agora já traz o marketplace escolhido marcado (`SelectCanal.inicial`); dali em diante os passos são os de qualquer devolução (conferir, vídeo, Bom/Problema, NF, remessa). O servidor recusa `canal` fora de `CANAIS`.
  - **Migração: não.** A regra `devolucoes_canal_obrigatorio` (`canal is not null or nao_identificada`) já deixa a não identificada ter canal; nada a mudar (o `0022` fica livre para a próxima emenda).
  - **O ML não roda fora do ML (conferido por grep):** o envio do resultado (`concluirConferencia` só enfileira `ml.enviar-resultado` com `canal = MERCADO_LIVRE`; `processarResultadoConferencia` devolve `outro_canal` e, para o ML sem `devolucao_externa_id`, `sem_vinculo`, antes de qualquer conector), a contestação e o "OK" (`correcoes.ts` só age com canal ML), a ficha da venda (`ficha-venda.ts`, `consultas.ts` e `nota-venda.ts` filtram `canal = MERCADO_LIVRE`), as regras 2 e 3 de achar pela etiqueta do ML (`doML`) e a sincronização (`canal = MERCADO_LIVRE`). Os alertas "Entregue sem leitura" e "Prazo do ML" e os selos de prazo dependem de `entregue_segundo_canal_em`, `prazo_conferencia_canal` e `status_canal`, que só a sincronização grava: ficam nulos em qualquer devolução do Operador, de qualquer canal ou sem canal. Nenhum código novo foi preciso; os testes passaram a travar isso.
  - **Escolher "Mercado Livre" num código desconhecido:** devolução com canal ML sem ficha (sem `devolucao_externa_id`, sem prazo, sem status do canal): o resultado cai em `sem_vinculo` (um evento no histórico, sem chamar o ML), como já era para a devolução do ML cadastrada à mão.
  - **Marketplace na tela:** o cartão (`CartaoDevolucao`) e o detalhe já mostravam `ROTULO_CANAL` ("Canal a identificar" / "A identificar" sem canal); a mensagem do cartão verde da chegada ganha "(marketplace: Shopee)".
  - **Corrigir (Gestor) (extra):** não havia correção de canal. `corrigirDados` ganha `canal`: lista com os seis marketplaces no formulário "Corrigir dados" ("A identificar" enquanto vazio). Regras, na ordem das travas (a devolução `FOR UPDATE` antes de qualquer outra leitura): só o Gestor; valor de `CANAIS` (vazio ou inventado é recusado, o canal não se limpa); não vale para o que veio do ML (origem API ou `devolucao_externa_id`, a mesma regra do rastreio; `editarCanal` em `correcoesPermitidas`); sair de MERCADO_LIVRE só sem contestação do ML; o pedido não pode repetir (canal novo, pedido) numa devolução em andamento (a mensagem traz o código da outra). O histórico é `dados_corrigidos` com `antes` e `depois` do canal.
  - **Devolução já cadastrada pelo Gestor (manual ou planilha):** continua achada pelo rastreio antes da pergunta e traz o canal dela (a pergunta só aparece para código desconhecido); testes travam isso para Shopee, Amazon e ML.
- **Testes:** unidade (a escolha na `FormularioRecebimento`: sete botões, trava, Voltar, o formulário enviado por canal, "Não sei" sem `canal`, o inverso travado; a ação com canal válido e inválido; `editarCanal`; o campo Marketplace no Corrigir; `FormularioIdentificar` com canal); integração (`marketplace-desconhecido.int.test.ts`: os seis canais e "Não sei", o fluxo Shopee identificar, conferir e concluir sem fila do ML, ML sem ficha, devolução cadastrada; `correcoes.int.test.ts`: o canal do Gestor e as recusas; `acoes.int.test.ts`: o canal da ação); e2e no computador e no celular (`marketplace-desconhecido.spec.ts`: a escolha, cada marketplace, "Não sei", o fluxo Shopee pela tela de conferência, a correção do Gestor; os e2e antigos passam por "Devolução de cliente" e "Não sei").
- **Fica de fora:** o Operador informar pedido e unidades no próprio Recebimento (o Gestor liga, como já era para a não identificada); conexão automática com outros marketplaces; alerta ao Gestor quando chega pacote com canal escolhido (aparece na fila como não identificada); trocar o canal de uma devolução do ML com contestação.

### Emenda E32 (extra): o Operador informa os produtos do pacote desconhecido e confere sozinho (01/12/2026)

- **Pedido do usuário (dono do produto):** o Operador fica em outro estado, longe dos gestores, e recebe sozinho pacotes de outros e-commerces que ninguém cadastrou; os passos devem ser os do ML. Na E31 o pacote desconhecido virava "não identificada" sem unidades e esperava o Gestor ligar pedido e unidades. **Decisão aprovada (opção 1):** o Operador informa os produtos ao receber, no próprio Recebimento da Bancada (EAN e quantidade), o sistema cria as unidades e ele segue direto para conferir.
- **Como ficou (01/12, branch `e32-operador-informa-produtos`, a partir de `e31-outros-marketplaces`; sem migração):**
  - **A tela (extra):** depois do marketplace (qualquer um, inclusive "Não sei"), abre "Quais produtos vieram?": leitor de câmera (o mesmo `LeitorCodigo` da Retirada do Full) e campo de EAN com "Adicionar" (Enter também soma); cada produto mostra a descrição do cadastro (busca por EAN sem zeros à esquerda, a mesma da conferência) ou "Sem cadastro" (entra mesmo assim); quantidade de 1 a 99 com − e + de 48 px e campo; o mesmo EAN soma; "Remover"; total de unidades; quantidade inválida trava o registro com aviso. Botão principal "Registrar chegada e conferir" (só vale com pelo menos um produto); "Registrar sem informar produtos (o Gestor liga depois)" mantém o caminho da E31; "Voltar" volta à escolha do marketplace. A trava do toque duplo (0,7 s) e o botão desabilitado durante o envio valem para os três. A câmera principal fecha enquanto a lista está aberta (uma câmera por vez).
  - **O que se cria:** `criarNaoIdentificada(db, rastreio, usuario, agora, canal, produtos?)` cria a devolução em Aguardando conferência, `nao_identificada = true`, com o canal, e uma unidade por peça (`itens_devolucao`: produto do cadastro leva `sku` e `produto_esperado_id`; EAN sem cadastro leva `sku = "EAN <código>"` e nenhum produto esperado). Evento `recebimento_sem_cadastro_produtos_informados` (quem, quando, canal, unidades, produtos com EAN, quantidade, SKU e "sem cadastro", e o pedido informado). Sem produtos, o evento e o comportamento são os da E31. O limite do total continua 200 unidades.
  - **Idempotência e concorrência:** a trava consultiva por rastreio (espaço 1) da E31 serializa; o segundo envio do mesmo rastreio (toque duplo, dois aparelhos) é recusado com "Já existe a devolução DEV-… com este rastreio" e sobra uma devolução (teste de corrida com `Promise.allSettled`). Como a devolução ainda não existe, não há ordem de travas da E29 a respeitar na criação; as ações do Gestor depois seguem a ordem devolução `FOR UPDATE`, trava consultiva, contestação.
  - **Conferir (extra):** `iniciarConferencia` recusa a não identificada só enquanto ela não tem unidades; com as unidades do Operador a conferência começa sem o Gestor (a marca "Não identificada" continua até o Gestor ligar o pedido, ele não precisa). A Bancada mostra "Conferir" e o título do produto (a de sem unidades continua "Pacote não identificado" e "O Gestor liga ao pedido antes"), o cartão verde tem "Conferir agora" e as Fotos 1 e 2, e o código DEV digitado no campo oferece "Conferir agora". Conferência, conclusão, Bom/Problema, NF e remessa são os de qualquer devolução; o ML não é chamado (canal diferente de ML, ou ML sem ficha: `sem_vinculo`), os testes da E31 continuam.
  - **Pedido, decisão de desenho:** campo opcional "Número do pedido (opcional, extra)", texto livre de até 60 caracteres, e **só referência**: vai para `pedidos_externos` quando há canal e ele não é o ML (para o ML o campo não aparece, a sincronização liga sozinha; com "Não sei" o pedido fica só no evento). Nunca liga a outra devolução nem a venda. Se o pedido já tem devolução em andamento no mesmo canal, o cartão avisa o código dela e o Gestor decide.
  - **Identificar devolução (Gestor), decisão de desenho:** continua funcionando. Com unidades já criadas pelo Operador **liga canal e pedido sem recriar nada**: o formulário mostra "O Operador já informou N unidades…", traz o pedido anotado como ponto de partida e esconde os itens; o servidor recusa itens novos (somariam às que existem) e desfaz tudo. O pedido do próprio pacote não conta como "outra devolução". Mudar as unidades é por Corrigir (Gestor), como sempre. Identificar com a conferência em andamento não mexe na trava nem nas unidades.
  - **Gestor acompanha:** busca e cartões mostram a devolução com a marca "Não identificada" e o número de unidades; a página mostra "Pedido não ligado: <Operador> informou N unidades ao receber o pacote (marketplace: …) (extra)" e o histórico traz o evento com quem e quando. A correção do canal em Corrigir (Gestor) continua; **pedido do coordenador (revisão da E31):** o canal só se corrige antes da conclusão (Pendente, Aguardando conferência ou Em conferência); de Aguardando NF em diante o campo some e a ação recusa com "Reabra a conferência para mudar o marketplace" (sair ou entrar no ML depois da conclusão deixaria o resultado ou a contestação inconsistentes).
  - **Regras da E29 mantidas:** cancelar ou extraviar (Gestor, só até Em conferência), apagar e restaurar, a data da planilha "Volta ao armazém" (a da primeira conclusão em que a unidade foi Bom) e o estoque: as unidades Bom entram normalmente.
  - **Migração: não** (a `0022` segue livre).
- **Testes:** unidade (`produtos-informados.test.ts`: validação; a lista de produtos pela `FormularioRecebimento`: a descrição, o sem cadastro, a quantidade, o envio, o pedido, "Não sei", o toque duplo, o cartão com "Conferir agora"; a ação com produtos; `FormularioIdentificar` com unidades; `editarCanal` por status); integração (`produtos-informados.int.test.ts`: as unidades e o evento, sem cadastro, "Não sei", pedido só referência e aviso, Fiscal recusado, rastreio repetido e corrida, o fluxo Shopee do Operador sozinho com Bom e Problema e a planilha, a fila da Bancada, Identificar depois nos quatro casos, cancelar; `correcoes.int.test.ts`: o canal só antes da conclusão); e2e no computador e no celular (`operador-informa-produtos.spec.ts`: a tela, o fluxo Shopee completo com o Gestor acompanhando e identificando, produto sem cadastro com "Não sei", duplo envio, Fiscal; os e2e da E31 passam pelo "Registrar sem informar produtos").
- **Fica de fora:** ler o EAN de cada peça na própria lista (é um EAN por produto, com quantidade); trocar as unidades criadas pelo Operador antes da conferência (só o Gestor, por Corrigir); ligar o pedido automaticamente à venda ou a outra devolução; alerta ao Gestor quando chega pacote com produtos informados (aparece na fila como não identificada); conexão automática com outros marketplaces; cadastrar o produto sem cadastro no catálogo a partir daqui.

### Emenda E33 (extra): Planilha do Gestor em /fluxo, no computador (02/12/2026)

- **Pedido do usuário (dono do produto, decisão aprovada):** a tela do Gestor no computador vira uma "planilha" densa com filtros, a página inicial `/fluxo`. O quadro por etapas continua, como aba. No celular nada muda.
- **Como ficou (branch `e33-planilha-gestor`, a partir do `main` `6ad1262`; sem migração, a `0022` segue livre; sem índice novo, o volume da lista não pede):**
  - **Abas (extra):** "Quadro | Planilha" só a partir de `md`. A Planilha é a padrão no computador; o Quadro é `?visao=quadro`. No celular a página é a mesma de antes (`EtapasCelular`, Busca Avançada, alertas, menu "O que você quer fazer?"); a planilha existe no HTML mas fica escondida (`hidden md:block`). O Operador continua indo à Bancada (`exigirOuBancada('acompanhar')`, nada mudou). Quem vê a página é quem tem `acompanhar` (Fiscal e Gestor), como antes.
  - **Cartões (extra):** Total, Pendentes, Em andamento e Concluídas; cada um é um link que liga `?grupo=`; o ativo fica com realce e `aria-current`; o segundo toque limpa. Os números respeitam busca, período e filtros, menos o do próprio cartão (por isso somam o Total).
  - **Os 3 grupos (todo status cai em exatamente um):**
    - Pendentes: `PENDENTE_CHEGADA`, `AGUARDANDO_CONFERENCIA`, `NO_CD_MARKETPLACE`;
    - Em andamento: `EM_CONFERENCIA`, `AGUARDANDO_NF` e a retirada Aberta (`RF_ABERTA`);
    - Concluídas: `CONCLUIDA`, `CANCELADA`, `EXTRAVIADA` e a retirada Conferida (`RF_CONFERIDA`). Cancelada e Extraviada estão aqui por serem encerradas; o selo vermelho da linha as diferencia. A tabela do mapeamento é `GRUPO_DA_SITUACAO` em `src/modules/planilha/dominio.ts`, travada por teste.
  - **Barra de ferramentas (extra):** busca (GET, funciona sem JavaScript); botão "Período" com calendário (mês navegável, dias da semana, atalhos 7, 30 e 90 dias e "Este mês", intervalo início-fim, setas do teclado entre os dias, Esc fecha); botão "Filtros (N)" (Tipo, Canal, Etapa, Status e "Afetam a reputação"; o N conta esses cinco); o atalho "Afetam a reputação · N" que já existia (`AtalhoReputacao`, sem mudança, continua abrindo `/fluxo/busca?reputacao=1`). A Busca Avançada e `/fluxo/busca` não mudaram.
  - **Planilha (extra):** colunas Ref, Data, Tipo, Canal, Nota Fiscal, SKU (primeiro e "+N"), Qtd, Etapa e Status (selo colorido); **sem coluna de valor** (o banco não guarda valor). Só a Data ordena (alterna; `aria-sort`). `th scope`, foco visível, clique na linha abre o detalhe (o link da Ref serve ao teclado). Rodapé "1-15 de N registros", itens por página 15, 30 ou 50, páginas por link.
  - **Menu ⋮ por linha (extra):** Abrir para todos; Corrigir e Apagar só para quem tem `administrar` (o Gestor). **Não se refez nada:** os dois levam ao bloco "Corrigir (Gestor)" do detalhe (`...#corrigir`, E29), que confirma e registra no histórico; um componente novo (`AbrirPorAncora`) abre o bloco recolhido quando a âncora chega.
  - **Consulta única (`src/modules/planilha/consulta.ts`):** devoluções e Retiradas do Full num `UNION ALL`, com busca, período, filtros, ordenação e paginação no servidor; todo valor da URL entra como parâmetro `$n` (nada interpolado; `%` e `_` da busca são escapados); as apagadas (E29) ficam de fora (`devolucaoVisivel` e `retiradaVisivel`). Duas consultas por página: a contagem dos cartões (que dá o total) e a página.
    - Data = quando entrou no sistema (`criada_em` da devolução, `recebida_em` da retirada); fuso de São Paulo no período;
    - Canal da retirada = Mercado Livre (o Full é o armazém do ML);
    - Etapa (1 a 5) = a do status da devolução; a 5 é a Concluída com unidade em lote de remessa; **a retirada não tem etapa** ("—") e some quando o filtro de etapa está ligado;
    - A busca olha ref, NF, SKU, EAN, descrição, pedido, rastreio e reclamação. **Não há busca por cliente: o banco não guarda o nome do cliente** (o pedido falava em "cliente").
  - **Estado na URL e validação (`src/modules/planilha/parametros.ts`):** `grupo`, `q` (corta em 100), `tipo`, `canal` (os 6), `etapa` (1 a 5), `status` (os 8 da devolução e `RF_ABERTA`, `RF_CONFERIDA`), `reputacao=1`, `de` e `ate` (datas reais; invertidas são trocadas), `ordem` (`data_asc`), `pagina` (1 a 10000; a que passa do fim vira a última) e `por_pagina` (15, 30 ou 50). O que não é válido é descartado, nunca dá erro. O parâmetro `etapa` da planilha é o mesmo nome que o celular usa para escolher a etapa; cada visão só lê o que é dela.
- **Testes:** unidade (grupos, parâmetros, calendário, paginação e os componentes: cartões, tabela, menu, rodapé, filtros, período com teclado); integração (`consulta.int.test.ts`: a união, a busca por ref, NF, SKU, pedido e rastreio, o texto literal, o período e a borda do fuso, tipo, canal, etapa, status, os cartões, a etapa 5, a paginação, as apagadas fora, o banco vazio); e2e `planilha.spec.ts` (computador: planilha, cartões, paginação, busca, período por atalho e por calendário, filtros, ordenação, clique na linha, menu do Gestor e do Fiscal, apagadas, parâmetros inválidos e XSS, aba Quadro; celular: continua com as etapas; Operador na Bancada). Os e2e que olhavam o quadro no computador (`fluxo`, `fiscal-etapa4`, `lotes-quadro`) passam a abrir `?visao=quadro` / a aba Quadro.
- **Fica de fora:** busca por cliente (sem dado); coluna Valor (sem dado); exportar a planilha; ordenar por outras colunas; planilha no celular.

### Emenda E34 (extra): Operador fotografa, Gestor decide, empresas e chat interno (03/12/2026)

- **Pedido do usuário (dono do produto, protótipo aprovado de 7 quadros):** o Operador recebe, fotografa (12 fotos rotuladas) e envia ao Gestor; o Gestor decide Estoque Bom ou Problema; a decisão volta à Bancada e o Operador guarda ("Guardei no estoque"). Tudo separado por empresa, com chat interno por devolução e a planilha do Gestor (E33) com o visual novo.
- **Texto completo, modelo de dados, migrações 0022 a 0027, contratos, frentes de execução, bancos de teste e perguntas em aberto:** [2026-12-03-e34-contrato.md](2026-12-03-e34-contrato.md). Só contrato e plano; nada construído ainda.
- **Resumo das decisões:** tabela `empresas` nova (a "empresa" não existia como entidade); `empresa_id` em devolução e retirada, filtro único por `Escopo` (tipo obrigatório nas consultas); dois status novos (`AGUARDANDO_ANALISE`, `AGUARDANDO_GUARDAR`, ambos na etapa 3); `fluxo_versao` mantém as devoluções em andamento no fluxo antigo; chat em `conversas` e `mensagens_devolucao`; as migrações são todas da Frente 0 e a `0027` (`NOT NULL` da empresa) fica para um segundo deploy.
- **E36. Catálogo do ML por empresa (11/12, extra):** spec `specs/2026-11-19-catalogo-ml-design.md` (§12 e §13), plano `plans/2026-11-19-catalogo-ml.md`.
  - **Tarefa:** `ml.catalogo` `{ conta?: string; pedidaEm?: string }`, 5 tentativas, expira em 7.200 s, agenda `0 4 * * 1` (só reimporta contas já importadas).
  - **Banco:** tabelas `produto_anuncio` (produto × empresa × anúncio × variação, `ausente_desde`), `ean_repetido_catalogo` e `importacoes_catalogo_ml`; enum `situacao_catalogo_ml`. Migração `0032` (só acrescenta).
  - **Interface:** `ConectorMercadoLivre` ganha `buscarAnunciosDaConta` e `lerAnunciosEmLote`; `cadastrarProdutosDosAnuncios` aceita a origem `{ catalogo: conta }` e devolve `semTitulo`, `produtoPorSku` e `eanRepetido`; `listarProdutos` ganha `empresaId`; `AtualizarEnquantoProcessa` ganha `texto`; `obterReclamacao` passa a ler o anúncio com `include_attributes=all`.
  - **Histórico:** entidade `catalogo_ml`; chave `ml_catalogo_pedido`.

- **E37. Motivo do cliente no item da Retirada do Full (14/12, extra):** spec `specs/2026-11-16-retirada-full-design.md` ("Motivo do cliente no item").
  - **Tarefa:** `ml.pedidos-reclamacoes` `{ conta?: string }`, 5 tentativas, expira em 900 s. Pedida pela `ml.varredura` (uma por conta com reclamação sem leitura, chave única por janela de 15 min) e pela tela da retirada (adianta a vez). Lê até 540 reclamações por tarefa, uma por segundo, no máximo 9 min.
  - **Banco:** `itens_retirada_full.pedido_ml` (nulo ou `^2000[0-9]{12}$`, CHECK); `reclamacoes_ml.pedido_id` (nulo ou só dígitos, CHECK; índice) e `reclamacoes_ml.pedido_lido_em` (índice parcial por conta das que faltam ler). Migração `0036_retirada_pedido_reclamacao` (só acrescenta).
  - **Interface:** `ConectorMercadoLivre` ganha `obterPedidoDaReclamacao(reclamacaoId)`; `DadosDevolucaoML` ganha `pedidoId?` (a sincronização grava; ausente não marca a leitura; nulo não apaga o conhecido); `motivosDosPedidos(db, pedidos, { conta, empresaId })` em `motivo-cliente.ts`; `informarPedidoDoItem` e `motivosDosItensDaRetirada` nas retiradas.
  - **Histórico:** `retirada_full_pedido_ml_alterado` (entidade `retirada_full`, dados `{ itemId, antes, depois }`).

- **E38. Mensagens da mediação, chat do pós-venda e motivo inteiro (14/12, extra):** spec `specs/2026-11-16-retirada-full-design.md` ("Motivo do cliente no item", item "A mediação do ML..."); contrato do Bitbrain, caminho 16.
  - **Tipos:** `MensagemCompradorML` ganha `papel?: 'comprador' | 'mediador'` (ausente = comprador). `obterMensagensComprador` (nome mantido) devolve o comprador e a mediação, as 10 mais recentes e sempre a primeira da mediação; nunca a loja. `DadosDevolucaoML` ganha `chatPosVenda?`. `ConectorMercadoLivre` ganha `obterChatPosVenda(pedidoId)` (lê o `pack_id` do pedido; sem pacote, o pedido; `mark_as_read=false`). `MotivoDoCliente` ganha `chatPosVenda`. `textoMotivoReclamacao` junta detalhe, descrição e nome.
  - **Banco:** `reclamacoes_ml.mensagens_lidas_em` (índice parcial por conta das que faltam), `reclamacoes_ml.chat_pos_venda` (jsonb) e `reclamacoes_ml.chat_pos_venda_lido_em`. Migrações `0037_reclamacao_mensagens_mediador` (só acrescenta) e `0038_limpar_motivos_reclamacao` (esvazia `motivos_reclamacao_ml`, que é só cache).
  - **Tarefa:** a mesma `ml.pedidos-reclamacoes`; a seleção passa a ser `pedido_lido_em` nulo **ou** `mensagens_lidas_em` nulo; cada reclamação faz só as leituras que faltam (pedido, mensagens, texto do motivo fora do cache, uma vez por código e lote). O resultado ganha `mensagens`. A varredura pede a tarefa também quando só faltam as mensagens; a frase "a busca ainda está terminando" continua só para o pedido.
  - **Leitura na hora:** `lerReclamacaoDoPedidoNaHora(db, pedido, dono)` (`mercado-livre/leitura-na-hora.ts`, prazo 8 s, nunca lança) e `lerReclamacaoDoItemNaHora` (retiradas), chamadas por `pedidoDoItemAcao` (depois de gravar) e `pedidoDoItemGestorAcao`.
  - **Sincronização:** grava `mensagens_lidas_em` quando lê as mensagens e o chat (com `chat_pos_venda_lido_em`) da reclamação com devolução; a releitura sem o dado não apaga o que estava gravado.

### Emenda E40 (extra): pacote sem nenhum número no Recebimento (Suporte nº 132, 16/12/2026)

- **Pedido do usuário (operador do armazém, pelo Suporte do sistema, nº 132, tipo melhoria, empresa Megadino):** "as vezes chega devolução aqui no armazen que nao tem nenhum numero de identificação, seria bom se tivesse como nos darmos entrada - conferir eles - fazer todo o procedimento de fotos e videos e depois o gestor ligar eles com  venda certa e empresa."
- **Como ficou (16/12, branch `suporte-132-sem-numero`, a partir do `main` `3e39ff4`; sem migração, 39 continuam):**
  - **A tela (extra):** na Bancada, com o Recebimento aberto, o botão "Pacote sem nenhum número" (dica "sem rastreio, pedido ou etiqueta (extra)", alvo de toque de 64 px no mínimo, largura toda, do mesmo desenho dos botões de origem) fica embaixo do campo e do "Ler com a câmera" (com a câmera aberta, embaixo do campo, no painel). Ele some enquanto há uma pergunta sobre o pacote lido ("De onde veio este pacote?", a ficha do pedido, "Este pacote ainda não tem empresa"): esse pacote tem número. O toque (trava do toque duplo de 0,7 s: o botão surge com o "Chegou um pacote") pula a leitura do código: a câmera fecha, o campo do rastreio sai da tela e abre a seção "Pacote sem nenhum número" (foco no título), com "De qual empresa?" (a ativa marcada; só com duas ou mais), "De qual marketplace?" (os seis e "Não sei", com o "Voltar", que sai da seção e devolve o foco ao campo) e, depois do marketplace, a mesma "Quais produtos vieram?" da E32 ("Registrar chegada e conferir", "Registrar sem informar produtos (o Gestor liga depois)", "Voltar"). Sem "É retirada do Full": a retirada nasce do código da etiqueta ou da sacola. O erro do servidor aparece dentro da seção, com a lista de produtos preservada.
  - **O que se cria:** `criarSemNumero(db, idEnvio, usuario, empresaId, agora, canal, produtos?)` em `recebimento.ts` grava como a `criarNaoIdentificada` da E31/E32 (as duas usam `gravarNaoIdentificada`): Aguardando conferência, `nao_identificada = true`, origem manual, o canal e uma unidade por peça; **`rastreio` nulo** (a coluna já aceitava nulo e não é única; as telas já mostravam "—" e "Sem rastreio"). O evento é o mesmo (`criada_nao_identificada` sem produtos, `recebimento_sem_cadastro_produtos_informados` com produtos), com `semNumero: true` e `idEnvio` nos dados; o histórico acrescenta "(pacote sem nenhum número)" ao rótulo (`complementos.ts`).
  - **Decisão de desenho, o número do pacote:** nenhum código inventado e nenhuma coluna nova. O código DEV é o único número; o cartão verde diz "Escreva DEV-… no pacote: é o único número dele (extra)." (a confirmar com o dono). Com produtos, "Conferir agora" e as Fotos 1 e 2, como na E32; sem produtos, as fotos e "Próximo pacote" (o Gestor liga antes da conferência, como na E31).
  - **Um pacote, uma devolução (idempotência):** sem rastreio, a trava da E31 por rastreio não serve. A tela gera um `idEnvio` (UUID, `novoIdCliente`) ao tocar no botão e o reusa nos reenvios do mesmo pacote; o servidor recusa id que não é UUID e, com a trava consultiva `pg_advisory_xact_lock(1, hashtext('sem-numero:<id>'))`, procura em `eventos_historico` (o mesmo usuário, as duas ações, `dados->>'idEnvio'`) a devolução já criada com ele e a devolve (`jaRegistrada`, o cartão diz "O registro já tinha sido feito: nada foi criado de novo."). O toque duplo, os dois envios ao mesmo tempo e o reenvio depois de um erro de rede caem na mesma devolução; outro pacote sem número tem outro id. A ação é a `registrarChegadaAcao` com `intencao=criar_sem_numero` (os mesmos campos da E32, sem `rastreio`).
  - **O Gestor liga à venda e à empresa (nada novo no servidor):** "Identificar devolução" (E31/E32) já funciona sem rastreio: liga canal e pedido e, com as unidades do Operador, não as recria. "Mudar de empresa" (E34, no Corrigir (Gestor), enquanto nenhuma unidade está em lote) troca a empresa, antes ou depois de identificar. O formulário "Identificar devolução" ganha uma linha (extra): "Empresa de hoje: X. Se a venda é de outra empresa, use "Mudar de empresa" em Corrigir (Gestor), antes ou depois de salvar (extra)", com o link `#corrigir`, que abre o bloco recolhido (`AbrirPorAncora`); só aparece quando o Gestor tem outra empresa que recebe registro. O Gestor também pode pôr um rastreio depois, em Corrigir dados.
  - **Permissões:** as da não identificada (`exigirTransicao` com `naoIdentificada`): Operador e Gestor; o Fiscal é recusado. A empresa vem do formulário e é conferida no servidor (`empresaParaCriar`), como em toda criação.
- **Testes:** unidade (a seção na `FormularioRecebimento`: o botão e a dica, a trava, a câmera que fecha, o envio com `criar_sem_numero`, `idEnvio` UUID, empresa, canal e produtos sem `rastreio`, o "sem produtos", o erro na seção com o mesmo `idEnvio` no reenvio, o cartão verde com "Conferir agora" e as fotos, um `idEnvio` por pacote, o "Voltar" com o foco no campo, o botão escondido com "De onde veio"; a ação com e sem produtos, o aviso do repetido e as recusas; o complemento do histórico; o `FormularioIdentificar` com e sem a linha da empresa); integração (`sem-numero.int.test.ts`: sem rastreio com unidades e evento, sem produtos, a conferência do Operador, Fiscal e id inválido recusados, o mesmo id duas vezes e ao mesmo tempo, ids diferentes, o id de outro usuário, Identificar e Mudar de empresa, Corrigir dados com rastreio vazio e depois com rastreio); e2e no computador e no celular (`pacote-sem-numero.spec.ts`: o Operador registra com produtos pelo toque duplo e confere, o "Voltar" e o "sem produtos", o Gestor identifica e muda a empresa, o link do Identificar abre o Corrigir).
- **Fica de fora:** um código próprio do pacote sem número além do DEV (etiqueta impressa); "É retirada do Full" sem código; escolher a empresa dentro do "Identificar devolução" (continua no "Mudar de empresa", a confirmar com o dono); aviso ao Gestor quando chega pacote sem número (aparece na fila como não identificada).
