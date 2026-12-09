# Entrar nas Devoluções pelo Bitbrain, fase 1 — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Quem está logado no Bitbrain entra nas Devoluções com um clique: a rota `/entrar` confere o passe assinado pelo Bitbrain, acha o usuário das Devoluções e abre a sessão normal. O login com senha continua existindo (fase 1).

**Architecture:** O passe é um JWT HS256 conferido com `node:crypto` (sem biblioteca nova). A ligação do usuário é pelo e-mail na primeira vez e por `usuarios.bitbrain_id` depois. A sessão é a de hoje, com uma marca de origem (`sessoes.origem`). Uma tarefa do worker, de hora em hora, pergunta ao Bitbrain se cada pessoa com sessão de origem `bitbrain` segue ativa e apaga as sessões de quem não está. Sem `BITBRAIN_PASSE_SEGREDO` no servidor, nada muda.

**Tech Stack:** Next.js (ler `node_modules/next/dist/docs/` antes de escrever rota, página ou ação: ver `AGENTS.md`), TypeScript, Drizzle + Postgres, pg-boss (worker), Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-09-entrada-pelo-bitbrain-design.md`. Lado do Bitbrain (pronto, commit `db64263` de lá): resumo na seção "Contrato com o Bitbrain" abaixo.

**Fora deste plano (fase 2, outro plano):** a chave `LOGIN_SO_PELO_BITBRAIN`, a entrada de emergência e o alerta de uso dela. A troca do verde pelo laranja no sistema inteiro também é outro trabalho.

## Contrato com o Bitbrain (valores fixos)

- Bitbrain: `https://app.bitbrain.com.br`. Devoluções (futuro): `https://devolucoes.bitbrain.com.br`.
- Entrada: `GET https://app.bitbrain.com.br/devolucoes/entrar[?destino=/caminho]` → `302` para `<Devoluções>/entrar?passe=<JWT>[&destino=/caminho]`.
- Passe: JWT HS256; a chave é o texto do segredo em UTF-8 (sem decodificar base64). Cabeçalho `{"alg":"HS256","typ":"JWT"}`. Campos: `iss` = `"bitbrain"`, `aud` = `"devolucoes"`, `sub` (id do usuário, texto, ex.: `"6"`), `email`, `nome` (pode vir vazio: aí vale o e-mail), `iat`, `exp` (= `iat` + 60), `jti` (UUID).
- Vetor de teste do Bitbrain. Segredo: `segredo-de-teste-NAO-USAR-em-producao-0123456789`. Passe:

```
eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJiaXRicmFpbiIsImF1ZCI6ImRldm9sdWNvZXMiLCJzdWIiOiI0MiIsImVtYWlsIjoib3BlcmFkb3JAZXhlbXBsby5jb20uYnIiLCJub21lIjoiT3BlcmFkb3IgR2FscMOjbyIsImlhdCI6MTc2NTI5NjAwMCwiZXhwIjoxNzY1Mjk2MDYwLCJqdGkiOiI5YjJmNmMxZS0zZDRhLTRiOGUtOWYwMC0xYTJiM2M0ZDVlNmYifQ.xmZwYIcsQr2uqFOKXT1RvmW7ppRXT94nde5m1pei3oE
```

  Conteúdo: `sub` `"42"`, `email` `operador@exemplo.com.br`, `nome` `Operador Galpão`, `iat` `1765296000`, `exp` `1765296060`, `jti` `9b2f6c1e-3d4a-4b8e-9f00-1a2b3c4d5e6f`.
- Usuário ativo: `GET <BITBRAIN_URL>/integracao/devolucoes/usuario?id=<sub>` com `Authorization: Bearer <BITBRAIN_TOKEN>` → `200 {"ativo": true|false}`.

## Global Constraints

- Textos de tela, comentários, nomes e commits em português do Brasil, no estilo do código vizinho. Celular primeiro. O que é novo leva "(extra)" no comentário ou no título da tela.
- Variáveis novas: `BITBRAIN_PASSE_SEGREDO` e `BITBRAIN_ENTRADA_URL`. Sem `BITBRAIN_PASSE_SEGREDO`, nada muda: `/entrar` recusa, o emblema e o link não aparecem, a tarefa não consulta ninguém. Este plano é a emenda ao contrato que os comentários de `src/lib/env.ts:21` e `src/modules/fila/tarefas.ts:1` pedem.
- O passe, o segredo e o token nunca vão para log, histórico, URL de redirecionamento nem tela. O e-mail da pessoa não vai para URL.
- Ninguém é criado sozinho: e-mail que não existe nas Devoluções não entra. Papel e empresas continuam nas Devoluções.
- O cadastro de usuário não muda: `senha_hash` continua obrigatório. O login com senha continua funcionando igual.
- Migração só acrescenta. Número `0030`. Gerar com `npm run db:gerar`.
- Sem biblioteca nova de JWT: `node:crypto` (`createHmac`, `timingSafeEqual`), como em `src/modules/midia/links.ts`.
- Componente `'use client'` não importa valor de módulo que importa o banco (`src/lib/cliente.arquitetura.test.ts`). Ler `eventosHistorico` com `.from(` exige o escopo de empresas (`src/modules/empresas/escopo.arquitetura.test.ts`): este plano só grava eventos, não lê.
- VPS dividida com outros sistemas: só o arquivo de nginx das Devoluções muda; nada no nginx global.
- Cada tarefa termina com `npm run typecheck`, `npm run lint`, os testes dela e um commit. Um comando de teste por vez, em primeiro plano. Sem push e sem deploy.
- Ramo `entrada-bitbrain`, a partir de `ml-conexao-direta`.

## Review Focus

1. Passe repetido, inclusive duas requisições ao mesmo tempo com o mesmo passe: só uma abre sessão (Tarefa 3).
2. Pessoa que chega pelo Bitbrain num aparelho com a sessão de outra pessoa aberta: a sessão antiga é encerrada, e a nova é a da pessoa do passe (Tarefa 3).
3. E-mail do passe com maiúsculas ou espaços; `nome` vazio; `destino` apontando para outro site (`//evil`, `https://…`, `/\evil`): entra pelo e-mail normalizado, e o destino externo é ignorado (Tarefas 2 e 3).
4. Bitbrain fora do ar, lento ou respondendo formato estranho na conferência de hora em hora: ninguém é derrubado, a tarefa não lança por causa de uma pessoa, e as outras são conferidas (Tarefa 4).
5. Usuário desativado nas Devoluções, ou cujo `bitbrain_id` já pertence a outro usuário: não entra e nada é gravado além do `jti` (Tarefa 3).

---

### Task 1: Banco, ambiente e sessão com origem

**Files:**
- Modify: `src/db/schema/auth.ts`; Create: `drizzle/0030_*.sql` (por `npm run db:gerar`)
- Modify: `src/lib/env.ts`, `src/lib/env.test.ts`, `.env.example`
- Create: `src/modules/auth/config-bitbrain.ts`, `src/modules/auth/config-bitbrain.test.ts`
- Modify: `src/modules/auth/sessoes.ts`, `src/modules/auth/sessoes.int.test.ts`
- Create: `src/modules/auth/cookie-sessao.ts`; Modify: `src/app/login/acoes.ts`

**Interfaces:**
- Produces:
  - `usuarios.bitbrainId: text('bitbrain_id')` nulo, índice único parcial `usuarios_bitbrain_id_uq` (`where "bitbrain_id" is not null`); `usuarios.ultimaEntradaBitbrainEm: timestamp('ultima_entrada_bitbrain_em', { withTimezone: true })` nulo.
  - `sessoes.origem: text('origem').notNull().default('senha')`, com `check` `sessoes_origem` (`"origem" in ('senha','bitbrain')`).
  - Tabela `passesBitbrainUsados` (`passes_bitbrain_usados`): `jti text` pk, `expira_em timestamptz not null`.
  - Env: `BITBRAIN_PASSE_SEGREDO: opcional()` (quando vem, 32 caracteres ou mais; senão `lerEnv` recusa com mensagem que cita o nome da variável e não o valor); `BITBRAIN_ENTRADA_URL: opcional()` (quando vem, URL `http(s)`; em produção só `https`).
  - `config-bitbrain.ts`:

```ts
export type ConfigEntradaBitbrain = { segredo: string; entradaUrl: string; consultaUrl: string; consultaToken: string };
/** Único lugar que lê as variáveis da entrada pelo Bitbrain. */
export function configEntradaBitbrain(env?: Record<string, unknown>): ConfigEntradaBitbrain;
export function entradaBitbrainLigada(c: ConfigEntradaBitbrain): boolean; // segredo preenchido
/** Endereço para onde mandar quem quer entrar; null sem entradaUrl. Acrescenta ?destino= só para caminho interno. */
export function urlDeEntradaNoBitbrain(c: ConfigEntradaBitbrain, destino?: string | null): string | null;
```

    `consultaUrl` = `BITBRAIN_URL` sem a barra do fim; `consultaToken` = `BITBRAIN_TOKEN`.
  - `criarSessao(db, usuarioId, agora = new Date(), origem: 'senha' | 'bitbrain' = 'senha')` grava a origem. Chamadas existentes não mudam.
  - `cookie-sessao.ts`: `opcoesCookieSessao(expiraEm: Date)` devolvendo exatamente as opções que `src/app/login/acoes.ts:36-42` usa hoje (`httpOnly`, `sameSite: 'lax'`, `secure` em produção, `path: '/'`, `expires`). `acoes.ts` passa a usar a função.

- [ ] **Step 1: Testes que falham.**
  - `env.test.ts`: `BITBRAIN_PASSE_SEGREDO` com 31 caracteres → `lerEnv` lança, e a mensagem contém `BITBRAIN_PASSE_SEGREDO` e não contém o valor; com 32 → aceita; ausente → aceita. `BITBRAIN_ENTRADA_URL=ftp://x` → lança; `http://x` com `NODE_ENV=production` → lança; `https://app.bitbrain.com.br/devolucoes/entrar` → aceita.
  - `config-bitbrain.test.ts`: sem segredo → `entradaBitbrainLigada` falso; `urlDeEntradaNoBitbrain(c)` = `https://app.bitbrain.com.br/devolucoes/entrar`; com destino `/fluxo/analise` → `…/entrar?destino=%2Ffluxo%2Fanalise`; com destino `//evil.com` → sem `destino`; sem `entradaUrl` → `null`.
  - `sessoes.int.test.ts`: `criarSessao(db, id)` grava `origem = 'senha'`; `criarSessao(db, id, agora, 'bitbrain')` grava `'bitbrain'`; inserir `origem = 'outra'` direto → erro do check `sessoes_origem`.
- [ ] **Step 2:** `npm test -- src/lib/env.test.ts src/modules/auth/config-bitbrain.test.ts` e `npm run test:int -- src/modules/auth/sessoes.int.test.ts` — FALHAM.
- [ ] **Step 3:** Schema e `npm run db:gerar` (conferir que o SQL só tem `ADD COLUMN`, `CREATE TABLE`, o check e o índice). Env, config, `criarSessao`, `cookie-sessao.ts`, `.env.example` (as duas variáveis comentadas, com uma linha de explicação cada). `destinoInterno` é da Tarefa 2: nesta tarefa, `urlDeEntradaNoBitbrain` usa uma checagem local equivalente e a Tarefa 2 troca pelo import.
- [ ] **Step 4:** Os mesmos comandos, mais `npm test -- src/app/login` — PASSAM. `npm run typecheck`, `npm run lint`.
- [ ] **Step 5:** Commit `feat(auth): colunas, variáveis e origem da sessão para a entrada pelo Bitbrain (0030, extra)`.

### Task 2: Conferir o passe (função pura)

**Files:**
- Create: `src/modules/auth/passe-bitbrain.ts`, `src/modules/auth/passe-bitbrain.test.ts`
- Modify: `src/modules/auth/config-bitbrain.ts` (usar `destinoInterno` no lugar da checagem local)

**Interfaces:**
- Produces:

```ts
export const VALIDADE_MAXIMA_PASSE_S = 60;
export const FOLGA_RELOGIO_PASSE_S = 30;
export type DadosPasse = { sub: string; email: string; nome: string; iat: number; exp: number; jti: string };
export type MotivoPasse = 'formato' | 'algoritmo' | 'assinatura' | 'emissor' | 'audiencia' | 'campo' | 'vencido' | 'futuro' | 'validade';
export function conferirPasse(passe: string, segredo: string, agora: Date): { ok: true; dados: DadosPasse } | { ok: false; motivo: MotivoPasse };
/** Caminho do próprio site: começa com '/', sem '//', sem '\\', sem caractere de controle, até 500 caracteres. Fora disso, null. */
export function destinoInterno(destino: string | null | undefined): string | null;
```

Regras de `conferirPasse`, nesta ordem: três partes separadas por ponto e base64url válido, senão `formato`; cabeçalho JSON com `alg` exatamente `"HS256"`, senão `algoritmo`; assinatura HMAC-SHA256 de `cabeçalho.conteúdo` com a chave = `Buffer.from(segredo, 'utf8')`, comparada com `timingSafeEqual` (tamanhos diferentes = `assinatura`); `iss === 'bitbrain'`, senão `emissor`; `aud === 'devolucoes'`, senão `audiencia`; `sub`, `email` e `jti` textos não vazios, `nome` texto (pode ser vazio), `iat` e `exp` números inteiros, senão `campo`; `exp - iat > 60` ou `exp <= iat` → `validade`; `iat > agora + 30 s` → `futuro`; `exp <= agora` → `vencido`. Em `dados`: `email` com `trim()` e minúsculas; `nome` com `trim()`, e quando vazio vale o e-mail. A assinatura é conferida antes de qualquer campo do conteúdo ser usado. Passe com mais de 4000 caracteres → `formato`.

- [ ] **Step 1: Testes que falham** (`passe-bitbrain.test.ts`). Um ajudante local `assinar(cabecalho, conteudo, segredo)` monta passes; o vetor do Bitbrain (seção "Contrato") entra literal.

```ts
const SEGREDO = 'segredo-de-teste-NAO-USAR-em-producao-0123456789';
const NO_PRAZO = new Date(1765296010 * 1000);
it('aceita o passe de exemplo do Bitbrain', () => {
  expect(conferirPasse(PASSE_DO_BITBRAIN, SEGREDO, NO_PRAZO)).toEqual({
    ok: true,
    dados: { sub: '42', email: 'operador@exemplo.com.br', nome: 'Operador Galpão', iat: 1765296000, exp: 1765296060, jti: '9b2f6c1e-3d4a-4b8e-9f00-1a2b3c4d5e6f' },
  });
});
```

  Demais casos, um `it` cada, com o motivo exato: segredo errado → `assinatura`; um caractere do conteúdo trocado → `assinatura`; `alg: 'none'` com assinatura vazia → `algoritmo`; `alg: 'HS512'` → `algoritmo`; `iss: 'outro'` → `emissor`; `aud: 'bitbrain'` → `audiencia`; sem `jti` → `campo`; `sub` numérico em vez de texto → `campo`; `exp = iat + 61` → `validade`; `agora = exp` → `vencido`; `iat = agora + 31 s` → `futuro`; `iat = agora + 29 s` → aceito; `'abc'`, `'a.b'`, `''` e um texto de 5000 caracteres → `formato`; `email: '  Operador@Exemplo.com.br '` → `dados.email === 'operador@exemplo.com.br'`; `nome: ''` → `dados.nome` igual ao e-mail.
  `destinoInterno`: `'/fluxo/analise?x=1'` → igual; `null`, `''`, `'fluxo'`, `'//evil.com'`, `'/\\evil.com'`, `'https://evil.com'`, `'/a\nb'`, `'/' + 'a'.repeat(500)` → `null`.
- [ ] **Step 2:** `npm test -- src/modules/auth/passe-bitbrain.test.ts` — FALHA (módulo não existe).
- [ ] **Step 3:** Implementar. O arquivo não importa banco nem `server-only` (é usado em teste de unidade e pelo e2e para assinar passes de teste).
- [ ] **Step 4:** `npm test -- src/modules/auth` — PASSA. `npm run typecheck`, `npm run lint`.
- [ ] **Step 5:** Commit `feat(auth): conferência do passe do Bitbrain (HS256, 60 s, extra)`.

### Task 3: A entrada (`/entrar`)

**Files:**
- Create: `src/modules/auth/entrada-bitbrain.ts`, `src/modules/auth/entrada-bitbrain.int.test.ts`
- Create: `src/app/entrar/route.ts`, `src/app/entrar/route.test.ts`
- Create: `src/app/entrar/falhou/page.tsx`, `src/app/entrar/sem-acesso/page.tsx`
- Modify: `src/modules/historico/rotulos/base.ts`, `src/modules/historico/eventos.test.ts`

**Interfaces:**
- Consumes: `conferirPasse`, `destinoInterno` (Task 2); `criarSessao(…, 'bitbrain')`, `opcoesCookieSessao`, `configEntradaBitbrain`, `entradaBitbrainLigada`, `urlDeEntradaNoBitbrain`, `usuarios.bitbrainId`, `passesBitbrainUsados` (Task 1); `encerrarSessao`, `paginaInicial`, `registrarEvento`, `COOKIE_SESSAO`, `criarLimitador` e `ipDaRequisicao` (`src/lib/limite-taxa.ts`).
- Produces:

```ts
export type MotivoRecusaEntrada = 'passe' | 'repetido' | 'sem_acesso' | 'conflito';
export type ResultadoEntrada =
  | { ok: true; usuario: UsuarioSessao; token: string; expiraEm: Date }
  | { ok: false; motivo: MotivoRecusaEntrada; detalhe?: MotivoPasse };
export async function entrarPeloBitbrain(db: Db, p: { passe: string; segredo: string; tokenSessaoAtual: string | null; agora: Date }): Promise<ResultadoEntrada>;
```

Regras de `entrarPeloBitbrain`:
1. `conferirPasse` falhou → `{ ok: false, motivo: 'passe', detalhe }`. Nada no banco.
2. Numa transação: insere o `jti` em `passes_bitbrain_usados` com `expira_em = exp`; se já existia (`onConflictDoNothing` sem linha devolvida) → `repetido`. O `jti` fica gravado mesmo quando os passos seguintes recusam.
3. Procura o usuário por `bitbrain_id = sub`. Achou e está ativo → é ele. Achou e está inativo → `sem_acesso`.
4. Não achou pelo id: procura por `email` igual ao do passe. Não existe ou está inativo → `sem_acesso`. Existe com `bitbrain_id` preenchido (outro `sub`) → `conflito`. Existe com `bitbrain_id` nulo → grava `bitbrain_id = sub`.
5. Com o usuário: grava `ultima_entrada_bitbrain_em = agora`; se `tokenSessaoAtual` veio, encerra essa sessão; cria a sessão com origem `'bitbrain'`; evento `entidade: 'usuario'`, `entidadeId: usuario.id`, `acao: 'usuario_entrou_bitbrain'`, `usuarioId: usuario.id`, `dados: { primeiraVez: boolean }`.
- Rótulo novo: `usuario_entrou_bitbrain: 'Entrou pelo Bitbrain'` (e a ação na lista que `eventos.test.ts` exige).

Rota `GET /entrar` (`export const dynamic = 'force-dynamic'`; modelo de cookie e redirect: `src/app/api/ml/retorno/route.ts`):
- Toda resposta leva `Cache-Control: no-store` e `Referrer-Policy: no-referrer`.
- Entrada desligada (`!entradaBitbrainLigada`) → `303` para `/entrar/falhou`.
- Limite: 30 por minuto por IP (`criarLimitador`); estourou → `303` para `/entrar/falhou`.
- Sem `passe` na query → `303` para `/entrar/falhou`.
- `ok` → grava o cookie `sessao` com `opcoesCookieSessao(expiraEm)` e `303` para `destinoInterno(destino) ?? paginaInicial(usuario.perfil)`.
- `sem_acesso` e `conflito` → `303` para `/entrar/sem-acesso`. `passe` e `repetido` → `303` para `/entrar/falhou`.
- Log de cada recusa: `console.warn('[entrada-bitbrain]', motivo, detalhe ?? '')`. Nunca o passe, o e-mail ou o `sub`.
- Os redirecionamentos são caminhos do próprio site; nada do passe vai na URL.

Páginas (sem login, visual da tela de login de hoje, celular primeiro):
- `/entrar/falhou`: título `Não foi possível entrar`, texto `Volte ao Bitbrain e toque em Devoluções de novo.`, botão `Voltar ao Bitbrain` (link para `urlDeEntradaNoBitbrain`; sem `entradaUrl`, link `Ir para o login` → `/login`).
- `/entrar/sem-acesso`: título `Sem acesso às Devoluções`, texto `Sua conta do Bitbrain ainda não tem acesso às Devoluções. Peça a um Gestor para cadastrar o seu e-mail.`, botão `Voltar ao Bitbrain` (mesma regra).

- [ ] **Step 1: Testes de integração que falham** (`entrada-bitbrain.int.test.ts`; passes assinados com um ajudante de teste usando o segredo de teste; padrão de banco de `sessoes.int.test.ts`).
  - `primeira entrada pelo e-mail`: usuário `gestor@exemplo.com.br` ativo, passe `sub: '6'` → `ok`; `usuarios.bitbrain_id = '6'`; `ultima_entrada_bitbrain_em` gravada; sessão com `origem = 'bitbrain'`; evento `usuario_entrou_bitbrain` com `dados.primeiraVez === true`.
  - `segunda entrada pelo id, com e-mail trocado no Bitbrain`: mesmo `sub`, `email: 'novo@exemplo.com.br'` → `ok`, mesmo usuário, `primeiraVez === false`.
  - `e-mail com maiúsculas e espaços` → `ok`.
  - `e-mail desconhecido` → `sem_acesso`; nenhuma sessão, nenhum evento; `jti` gravado.
  - `usuário inativo` (pelo e-mail e pelo id) → `sem_acesso`.
  - `e-mail de usuário já ligado a outro sub` → `conflito`; `bitbrain_id` não muda.
  - `passe repetido` → a segunda chamada devolve `repetido` e não cria sessão.
  - `duas chamadas ao mesmo tempo com o mesmo passe` (`Promise.all`) → exatamente uma `ok`, uma `repetido`, uma sessão.
  - `passe vencido` → `{ motivo: 'passe', detalhe: 'vencido' }`; `passes_bitbrain_usados` vazia.
  - `sessão de outra pessoa aberta no navegador`: `tokenSessaoAtual` de outro usuário → `ok`, a sessão antiga não existe mais, a nova é do usuário do passe.
- [ ] **Step 2: Testes da rota que falham** (`route.test.ts`, com `vi.mock` de `entrada-bitbrain` e dos cookies, no padrão de `src/app/login/acoes.test.ts`): desligada → `303` `/entrar/falhou`; `ok` com `destino=/fluxo/analise` → `303` `/fluxo/analise` e cookie gravado; `ok` com `destino=//evil.com` → `303` para `paginaInicial`; `sem_acesso` → `/entrar/sem-acesso`; `repetido` → `/entrar/falhou`; toda resposta com `Cache-Control: no-store` e `Referrer-Policy: no-referrer`; em nenhum caso o `Location` contém `passe=`; `console.warn` de uma recusa não contém o texto do passe.
- [ ] **Step 3:** `npm run test:int -- src/modules/auth/entrada-bitbrain.int.test.ts` e `npm test -- src/app/entrar src/modules/historico` — FALHAM.
- [ ] **Step 4:** Implementar módulo, rota, páginas e rótulo.
- [ ] **Step 5:** Os mesmos comandos — PASSAM. `npm run typecheck`, `npm run lint`.
- [ ] **Step 6:** Commit `feat(auth): rota /entrar abre a sessão com o passe do Bitbrain (extra)`.

### Task 4: Conta desligada no Bitbrain (conferência de hora em hora)

**Files:**
- Modify: `src/conectores/marketplace/bitbrain/cliente.ts`, `cliente.test.ts`, `falso.ts`, `falso.test.ts`
- Create: `src/modules/auth/conferencia-bitbrain.ts`, `src/modules/auth/conferencia-bitbrain.int.test.ts`
- Modify: `src/modules/fila/tarefas.ts`, `tarefas.test.ts`; `src/modules/acabamento/dominio.ts`, `dominio.test.ts`
- Modify: `src/modules/historico/rotulos/base.ts`, `eventos.test.ts`
- Create: `src/worker/manipuladores/auth.ts`; Modify: `src/worker/index.ts`

**Interfaces:**
- Consumes: `OpcoesBitbrain`, `ErroBitbrain`, `fetchDoBitbrain` (`src/modules/mercado-livre/fabrica-conector.ts`), `configEntradaBitbrain` (Task 1), `sessoes.origem`, `usuarios.bitbrainId`.
- Produces:
  - `cliente.ts`: `CAMINHO_USUARIO = '/integracao/devolucoes/usuario'`; `usuarioAtivoNoBitbrain(p: OpcoesBitbrain & { id: string }): Promise<boolean>` — `GET …?id=<id>` com o Bearer, timeout de 5 s; `401` → `ErroBitbrain` `token`; outro não-ok → `fora_do_ar`; corpo que não é `{ ativo: boolean }` → `formato`.
  - `falso.ts`: atende `CAMINHO_USUARIO`; `USUARIO_FALSO_DESLIGADO = '999'` → `{ ativo: false }`; `USUARIO_FALSO_FORA_DO_AR = '500'` → resposta `502`; qualquer outro id → `{ ativo: true }`.
  - `conferencia-bitbrain.ts`:

```ts
export type ResultadoConferencia = { conferidos: number; encerrados: number; semResposta: number };
/** Para cada usuário com sessão de origem 'bitbrain' ainda válida: pergunta ao Bitbrain; inativo = apaga as sessões 'bitbrain' dele. */
export async function conferirContasNoBitbrain(db: Db, o: { url: string; token: string; fetchFn?: typeof fetch; agora: Date }): Promise<ResultadoConferencia>;
```

    Uma consulta por usuário (não por sessão). `conferidos` conta quem teve resposta (ativo ou inativo). `false` → apaga só as sessões `origem = 'bitbrain'` daquele usuário e registra o evento `usuario_saiu_bitbrain` (`entidade: 'usuario'`, `usuarioId: null`, `dados: { motivo: 'inativo_no_bitbrain' }`). Erro numa consulta (`ErroBitbrain` ou rede) → conta em `semResposta`, não apaga nada, segue para o próximo, não lança. Sessões `origem = 'senha'` nunca são tocadas. Também apaga de `passes_bitbrain_usados` as linhas com `expira_em` há mais de 1 dia.
  - Tarefa `auth.conferir-bitbrain`: payload `{}`, `{ ...PADRAO, agenda: '7 * * * *' }`. Manipulador: sem `segredo`, sem `consultaUrl` ou sem `consultaToken` → devolve `{ conferidos: 0, encerrados: 0, semResposta: 0 }` sem consultar; senão chama `conferirContasNoBitbrain` com `fetchDoBitbrain`.
  - `ROTULO_TAREFA['auth.conferir-bitbrain'] = 'Conferir contas no Bitbrain'`. Rótulo de ação `usuario_saiu_bitbrain: 'Sessão encerrada: conta desligada no Bitbrain'`.

- [ ] **Step 1: Testes que falham.**
  - `cliente.test.ts`: URL chamada = `<url>/integracao/devolucoes/usuario?id=42` com `authorization: Bearer <token>`; `{ativo:true}` → `true`; `{ativo:false}` → `false`; `401` → `ErroBitbrain` com `motivo === 'token'`; `502` → `fora_do_ar`; `{"ativo":"sim"}` → `formato`; id com caractere especial é codificado na query.
  - `falso.test.ts`: os três ids fixos.
  - `conferencia-bitbrain.int.test.ts` (Bitbrain falso): usuário A (`bitbrain_id '6'`, uma sessão `bitbrain` e uma `senha`), B (`'999'`, duas sessões `bitbrain` e uma `senha`), C (`'500'`, uma sessão `bitbrain`), D (sessão `bitbrain` vencida) → resultado `{ conferidos: 2, encerrados: 1, semResposta: 1 }`; A intacto; B fica só com a sessão `senha` e ganha o evento; C intacto; D não foi consultado. `fetchFn` que lança erro de rede em todas → `{ conferidos: 0, encerrados: 0, semResposta: 3 }`, nada apagado, não lança. Linha de `passes_bitbrain_usados` com `expira_em` de 2 dias atrás some; a de 1 hora atrás fica.
  - `tarefas.test.ts` e `dominio.test.ts`: a lista exata ganha `auth.conferir-bitbrain`, a agenda `'7 * * * *'` e o rótulo.
- [ ] **Step 2:** `npm test -- src/conectores/marketplace/bitbrain src/modules/fila src/modules/acabamento/dominio.test.ts src/modules/historico` e `npm run test:int -- src/modules/auth/conferencia-bitbrain.int.test.ts` — FALHAM.
- [ ] **Step 3:** Implementar cliente, falso, módulo, tarefa, manipulador (registrado em `MANIPULADORES`) e rótulos.
- [ ] **Step 4:** Os mesmos comandos — PASSAM. `npm run typecheck`, `npm run lint`, `npm run build:scripts`.
- [ ] **Step 5:** Commit `feat(auth): conta desligada no Bitbrain perde a sessão em até 1 hora (extra)`.

### Task 5: Telas (login, menu, Usuários)

**Files:**
- Modify: `src/app/login/page.tsx`, `src/app/login/MarcaLogin.tsx` (e o teste do componente, se houver)
- Create: `src/components/EmblemaBitbrain.tsx`
- Modify: `src/components/AppShell.tsx`, `src/app/(app)/layout.tsx`
- Modify: `src/modules/auth/gestao.ts`, `gestao.int.test.ts`
- Modify: `src/app/(app)/configuracoes/usuarios/page.tsx`, `acoes.ts`, `AcoesUsuario.tsx` (e testes vizinhos)
- Modify: `src/modules/historico/rotulos/base.ts`, `eventos.test.ts`

**Interfaces:**
- Consumes: `configEntradaBitbrain`, `entradaBitbrainLigada`, `urlDeEntradaNoBitbrain` (Task 1); `usuarios.bitbrainId`, `ultimaEntradaBitbrainEm`.
- Produces:
  - `UsuarioLista` ganha `entraPeloBitbrain: boolean` e `ultimaEntradaBitbrainEm: Date | null`.
  - `desligarDoBitbrain(db: Db, alvoId: string, ator: UsuarioSessao): Promise<void>` em `gestao.ts`: só Gestor; limpa `bitbrain_id`; apaga as sessões `origem = 'bitbrain'` do alvo; evento `usuario_desligado_bitbrain`. Rótulo: `'Desligado da conta do Bitbrain'`.
  - `desligarDoBitbrainAcao(alvoId: string)` em `usuarios/acoes.ts`.

Telas:
- **Login** (só com a entrada ligada e `entradaUrl` preenchida): na marca, o emblema do Bitbrain (círculo verde `#2f7d5c` com o desenho de três nós ligados, como no protótipo `docs/integracao/prototipo-entrada-bitbrain.html`) aparece menor, saindo de trás do emblema das Devoluções, à direita; com o mouse em cima ou com foco sai mais um pouco e mostra `Entrar pelo Bitbrain`. É um link (`<a>`) para `urlDeEntradaNoBitbrain(config)`, com `aria-label="Entrar pelo Bitbrain"`, alvo de toque de 44 px, e respeita `prefers-reduced-motion`. O formulário de e-mail e senha não muda. Com a entrada desligada, a tela fica idêntica à de hoje.
- **Menu** (`AppShell`): com a entrada ligada e `entradaUrl` preenchida, um link `Bitbrain` perto do "Sair", para a origem de `entradaUrl` (`https://app.bitbrain.com.br`). O `layout.tsx` passa a URL por prop (o `AppShell` não lê ambiente).
- **Usuários**: em cada usuário, a linha `Entra pelo Bitbrain · última vez em <data>` quando ligado; para o Gestor, o botão `Desligar do Bitbrain` com segundo toque (mesmo padrão do "Desativar"). Nada aparece para quem nunca entrou pelo Bitbrain.

- [ ] **Step 1: Testes que falham.**
  - `gestao.int.test.ts`: `desligarDoBitbrain` limpa o id, apaga só as sessões `bitbrain` (a de senha fica) e grava o evento; Operador como ator → `ErroGestaoUsuario`; `listarUsuarios` devolve `entraPeloBitbrain` e a data.
  - Componentes: `MarcaLogin` sem URL não tem o link; com URL tem o link com `href` certo e `aria-label="Entrar pelo Bitbrain"`. `AcoesUsuario` mostra `Desligar do Bitbrain` só quando `entraPeloBitbrain`.
- [ ] **Step 2:** `npm run test:int -- src/modules/auth/gestao.int.test.ts` e `npm test -- src/app/login "src/app/(app)/configuracoes/usuarios" src/components src/modules/historico` — FALHAM.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Os mesmos comandos, mais `npm test -- src/lib/cliente.arquitetura.test.ts` — PASSAM. `npm run typecheck`, `npm run lint`.
- [ ] **Step 5:** Commit `feat(auth): emblema do Bitbrain no login, link no menu e vínculo na tela de Usuários (extra)`.

### Task 6: e2e, nginx, roteiro e registro

**Files:**
- Modify: `tests/e2e/dados.ts` (`ambienteE2E('bitbrain')` ganha `BITBRAIN_PASSE_SEGREDO` = o segredo de teste e `BITBRAIN_ENTRADA_URL` = `https://app.bitbrain.com.br/devolucoes/entrar`)
- Create: `tests/e2e/bitbrain-entrada.spec.ts`
- Modify: `docker/nginx/devolucoes.conf`
- Create: `docs/operacao/entrada-bitbrain.md`
- Modify: `docs/superpowers/andamento.md`

**Interfaces:**
- Consumes: tudo das Tarefas 1 a 5. No e2e, o passe é assinado no próprio teste com `node:crypto` e o segredo de teste (não há Bitbrain no ar).

- [ ] **Step 1: e2e** `bitbrain-entrada.spec.ts`, computador e celular:
  - `entra com o passe`: passe válido para o e-mail do Gestor do e2e → `page.goto('/entrar?passe=…')` → cai em `/fluxo`, a URL final não tem `passe=`.
  - `Operador cai na Bancada`.
  - `destino interno`: `&destino=/configuracoes/usuarios` → cai lá; `&destino=//evil.com` → cai na página inicial do perfil.
  - `e-mail sem cadastro` → `/entrar/sem-acesso`, com o título `Sem acesso às Devoluções`.
  - `passe repetido`: usar o mesmo passe em outro contexto de navegador → `/entrar/falhou`.
  - `passe vencido` → `/entrar/falhou`.
  - `login mostra o emblema`: `/login` tem o link `Entrar pelo Bitbrain` com `href` começando em `https://app.bitbrain.com.br/devolucoes/entrar`; o login com senha continua funcionando.
  - `Usuários`: depois de entrar pelo passe, a tela mostra `Entra pelo Bitbrain`; `Desligar do Bitbrain` (dois toques) remove a linha.
  - Sem rolamento horizontal em 360 px nas duas páginas novas.
- [ ] **Step 2:** `npx playwright test -c playwright.bitbrain.config.ts tests/e2e/bitbrain-entrada.spec.ts` — PASSA. Depois `npm run test:e2e:bitbrain` inteiro — PASSA (22 de antes mais os novos).
- [ ] **Step 3: nginx** (`docker/nginx/devolucoes.conf`): `location = /entrar` com os mesmos `proxy_set_header` e `proxy_pass` do `location /`, mais `access_log off;` (a query com o passe não entra no log; nada no nginx global muda). Comentário explicando o motivo.
- [ ] **Step 4: Roteiro** `docs/operacao/entrada-bitbrain.md`, para o usuário executar na VPS um comando por vez (ele cola e devolve a saída; opera por uma sessão da Claude web), no estilo e com as regras de `docs/operacao/conexao-direta-ml.md` (função `dc()` com `env -u IMAGEM_TAG`, `</dev/null`, `dc up -d web worker` com os nomes, `nginx -t && systemctl reload nginx`, nunca restart, nada de outros sites). Nenhum comando imprime segredo; nenhum bloco, colado ao pé da letra, grava um marcador no `.env.producao`. Partes:
  1. Pré-requisito: imagem deste ramo publicada, com dump antes.
  2. Variáveis no `.env.producao`: `BITBRAIN_ENTRADA_URL=https://app.bitbrain.com.br/devolucoes/entrar` (pode colar) e `BITBRAIN_PASSE_SEGREDO` (digitada no `nano`, nunca no chat; é a mesma do `DEVOLUCOES_PASSE_SEGREDO` do Bitbrain). Conferência sem mostrar valor (`grep -c`). `BITBRAIN_URL` e `BITBRAIN_TOKEN` já existem.
  3. Atualizar o arquivo de nginx das Devoluções com o `location = /entrar`, `nginx -t`, reload.
  4. Teste no endereço de hoje: conferir que `/entrar` sem passe leva a "Não foi possível entrar". A entrada de verdade só funciona depois do item 5 (o Bitbrain redireciona para `devolucoes.bitbrain.com.br`).
  5. Endereço novo `devolucoes.bitbrain.com.br`: o registro A é feito no painel do domínio (lado do Bitbrain); conferir com `dig +short devolucoes.bitbrain.com.br` (esperado `179.199.128.100`); acrescentar o nome ao `server_name`; certificado com o certbot para o nome novo; conferir `https://devolucoes.bitbrain.com.br/api/saude`. O endereço antigo continua respondendo (o redirecionamento para o novo fica para depois da fase 2, para não quebrar o atalho do Operador antes da hora). Trocar `ML_REDIRECT_URI` para o endereço novo e avisar o administrador para trocar as duas URLs no app do ML.
  6. Volta: tirar as duas variáveis e `dc up -d web worker`; as sessões abertas pelo Bitbrain seguem até vencer.
  Não inventar caminho de arquivo, nome de serviço nem comando do certbot: o que não estiver nos documentos do repositório vira passo de conferência ("rode X e me mande a saída").
- [ ] **Step 5: Registro** em `docs/superpowers/andamento.md`: entrada nova no topo de "Onde paramos"; e a regra de "Como trabalhamos" que diz "O sistema não tem nada a ver com o bitbrain. Nunca use domínio ou marca bitbrain." passa a dizer que, por decisão do usuário em 09/12/2026, as Devoluções são parte do ecossistema do Bitbrain (entrada pela conta do Bitbrain, subdomínio `devolucoes.bitbrain.com.br`, cor `#c97a2e`), com código, banco e servidor próprios.
- [ ] **Step 6: Bateria**, um comando por vez, saída em arquivo: `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:int`, `npm run build:scripts`, e do `npm run test:e2e` os specs `login`, `permissoes`, `usuarios`, `seguranca`. Números reais no relatório e no andamento.
- [ ] **Step 7:** Commit `feat(auth): e2e, nginx e roteiro da entrada pelo Bitbrain (extra)`.
