# Suporte do sistema pelo Bitbrain (E39) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** quem usa as Devoluções abre e acompanha pedidos de suporte (problema, melhoria ou dúvida) que chegam ao Suporte do Bitbrain, sem sair do sistema.

**Architecture:** o servidor das Devoluções é uma ponte sem estado. As rotas `/api/suporte/*` conferem a sessão, põem o `bitbrain_id` da pessoa e repassam às rotas novas do Bitbrain (`/integracao/devolucoes/suporte/*`), com o `BITBRAIN_TOKEN`. Nada do suporte fica no banco das Devoluções. A chave `SUPORTE_BITBRAIN` deixa tudo como hoje até as rotas do Bitbrain estarem no ar. Nos testes, o Bitbrain falso ganha as rotas de suporte em memória.

**Tech Stack:** Next.js (App Router; ler `node_modules/next/dist/docs/` antes de escrever código), TypeScript, zod, Drizzle/Postgres (só leitura de `usuarios`, `empresas`, `devolucoes` e `retiradas_full`), Vitest (unidade e `vitest.int.config.mts`), Playwright (`playwright.bitbrain.config.ts`).

**Spec:** `docs/superpowers/specs/2026-12-15-suporte-bitbrain-design.md` (E39, extra). Ler inteira antes da tarefa 1.

## Global Constraints

- Tudo é **(extra)**. Comentários novos levam "(extra, E39)".
- Textos da tela em português do Brasil, exatamente como na spec, seção 6.1.
- Mobile-first: 360 px, alvos de toque com `min-h-11` (44 px).
- O navegador nunca chama o Bitbrain direto e nunca vê o `BITBRAIN_TOKEN`.
- O `usuario_id` enviado ao Bitbrain é **sempre** o `usuarios.bitbrain_id` da sessão (`^\d{1,12}$`), nunca um valor vindo do navegador.
- Nada do texto, dos anexos, do token nem do `usuario_id` vai para o log. No log vão só o caminho sem query, o código HTTP e o tempo.
- Timeout de 5 s em toda chamada ao Bitbrain.
- Fotos: JPEG, PNG ou WebP; até 4 por envio; até 5 MB cada; o corpo inteiro do envio até 6 MB (`client_max_body_size 6m` do nginx, que não muda).
- Texto de 1 a 4000 caracteres. Tipos: `problema`, `melhoria`, `duvida`. Situações: `aberta`, `andamento`, `resolvida`, mostradas como "Aberto", "Em andamento" e "Resolvido".
- Consulta das respostas novas a cada 2 minutos (120 000 ms), só com `document.visibilityState === 'visible'`.
- Publicar só com o ok do Nathan, em dois passos na VPS.
- Testes desta máquina: só o e2e das telas tocadas, mais `npm run typecheck`, `npm run lint` e a unidade inteira (`npx vitest run`) antes do push.

## Review Focus

1. **Pessoa sem `bitbrain_id`** (entrou com a senha das Devoluções): a tela mostra "Entre pelo Bitbrain para falar com o suporte." e nenhuma rota chama o Bitbrain. Teste na tarefa 4.
2. **Bitbrain fora do ar ou lento (>5 s) no meio do uso**: o cabeçalho e as telas do Fluxo continuam abrindo, o contador some sem erro, e só a área do suporte mostra o aviso. Testes nas tarefas 3 e 6.
3. **`referencia` de um registro que a pessoa não enxerga** (outra empresa, apagado ou inventado): o pedido é aberto **sem** a referência, e não com erro. Assim não se revela se o código existe. Teste na tarefa 4.
4. **Envio com 4 fotos grandes depois de reduzidas, passando de 6 MB juntas**: recusa com a mensagem certa, e o texto digitado fica no campo. Testes nas tarefas 4 e 6.
5. **Pedido resolvido enquanto a pessoa digita** (409 `resolvido`): a tela troca o campo por "Pedido resolvido. Se precisar, abra um novo." e não perde o texto sem avisar. Teste na tarefa 6.

---

## Mapa de arquivos

| Arquivo | Responsabilidade |
|---|---|
| `docs/integracao/pedido-bitbrain-suporte.md` (novo) | Contrato exato para a sessão do Bitbrain e texto para colar lá |
| `src/modules/suporte/contrato.ts` (novo) | Esquemas zod e tipos das respostas do Bitbrain; códigos de `motivo`; caminhos |
| `src/modules/suporte/config.ts` (novo) | `configSuporte()` a partir da chave `SUPORTE_BITBRAIN` |
| `src/lib/env.ts` (mudar) | Chave `SUPORTE_BITBRAIN` e validação |
| `src/conectores/marketplace/bitbrain/falso-suporte.ts` (novo) | Rotas de suporte do Bitbrain falso, em memória |
| `src/conectores/marketplace/bitbrain/falso.ts` (mudar) | Encaminha `/integracao/devolucoes/suporte/*` para o falso do suporte |
| `src/modules/suporte/cliente.ts` (novo) | Chamadas ao Bitbrain; `ErroSuporte` com `motivo` e mensagem da tela |
| `src/modules/suporte/servidor.ts` (novo) | Regras do lado das Devoluções: `bitbrain_id`, `tela`, referência permitida, fotos, cache de 60 s |
| `src/app/api/suporte/**/route.ts` (novos) | As 5 rotas autenticadas |
| `src/app/(app)/suporte/**` (novos) | Lista, novo pedido e conversa |
| `src/components/suporte/**` (novos) | Componentes de tela do suporte e o botão do cabeçalho |
| `src/components/AppShell.tsx`, `src/app/(app)/layout.tsx` (mudar) | Botão "Suporte" |
| `src/components/chat/ConversaInterna.tsx`, `ConversaDevolucao.tsx`, `ConversaRetirada.tsx` e as 6 páginas que os usam (mudar) | A aba "Suporte do sistema" |
| `tests/e2e/bitbrain-suporte.spec.ts` (novo), `tests/e2e/chat.spec.ts` (mudar) | e2e |

---

### Task 1: Contrato e configuração

**Files:**
- Create: `docs/integracao/pedido-bitbrain-suporte.md`, `src/modules/suporte/contrato.ts`, `src/modules/suporte/contrato.test.ts`, `src/modules/suporte/config.ts`, `src/modules/suporte/config.test.ts`
- Modify: `src/lib/env.ts`, `src/lib/env.test.ts`, `.env.example`, `.env.producao.example`

**Interfaces:**
- Produces:
  - `CAMINHO_SUPORTE = '/integracao/devolucoes/suporte'`
  - `TIPOS_SUPORTE = ['problema','melhoria','duvida'] as const` e `type TipoSuporte`
  - `SITUACOES_SUPORTE = ['aberta','andamento','resolvida'] as const` e `type SituacaoSuporte`
  - `ROTULO_SITUACAO: Record<SituacaoSuporte,string>` (`'Aberto' | 'Em andamento' | 'Resolvido'`) e `ROTULO_TIPO: Record<TipoSuporte,string>` (`'Problema' | 'Melhoria' | 'Dúvida'`)
  - `MOTIVOS_ERRO_SUPORTE = ['campo','conta_inativa','origem','nao_encontrado','resolvido','arquivo_grande','limite_pessoa','limite_token'] as const`
  - esquemas zod: `esquemaPedidoResumo`, `esquemaListaPedidos` (`{ pedidos: PedidoResumo[] }`), `esquemaMensagemSuporte`, `esquemaConversa` (`{ pedido: PedidoResumo, mensagens: MensagemSuporte[] }`), `esquemaCriado` (`{ pedido_id: number, mensagem: MensagemSuporte }`), `esquemaErro` (`{ erro: string, motivo: MotivoErroSuporte }`)
  - `PedidoResumo = { id: number; tipo: TipoSuporte; titulo: string; status: SituacaoSuporte; referencia: string|null; tela: string|null; nao_lidas: number; atualizada_em: string }`
  - `MensagemSuporte = { id: number; autor: 'usuario'|'suporte'|'sistema'; texto: string; criada_em: string; anexos: AnexoSuporte[] }`
  - `AnexoSuporte = { id: number; nome: string; tipo: string; tamanho: number }`
  - em `config.ts`: `configSuporte(env?: Env): { ligado: false } | { ligado: true; url: string; token: string; fetchFn: typeof fetch }`. Usa `fetchParaUrlDoBitbrain` para o falso.

- [ ] **Step 1: Escrever o pedido ao Bitbrain** em `docs/integracao/pedido-bitbrain-suporte.md`, no formato de `docs/integracao/bitbrain-rota-devolucoes.md`:
  - a tabela de rotas da spec 6.3, com os campos JSON acima, os corpos de erro e os 8 códigos de `motivo` com o HTTP de cada um;
  - o limite separado de 60 por minuto em `/integracao/devolucoes/suporte/` (fora do `DEVOLUCOES_RPM`);
  - as 3 colunas, a etiqueta no kanban e as 4 perguntas da spec 7;
  - os testes pedidos no Bitbrain: pedido de outra pessoa dá 404; `pode_entrar` falso dá 403 `conta_inativa`; resolvido dá 409; a origem `devolucoes` não vem do chamador;
  - no fim, "Texto para colar na sessão do Claude Code do Bitbrain".
- [ ] **Step 2: Teste que falha** em `contrato.test.ts`:
  - `esquemaListaPedidos` aceita um exemplo com `status: 'andamento'` e recusa `status: 'fechado'`;
  - `esquemaErro` recusa um `motivo` fora da lista;
  - `esquemaConversa` aceita `anexos: []`.
- [ ] **Step 3: Teste que falha** em `config.test.ts`:
  - `SUPORTE_BITBRAIN` ausente dá `{ ligado: false }`;
  - `'1'` com `BITBRAIN_URL` e `BITBRAIN_TOKEN` dá `ligado: true`;
  - no `env.test.ts`, `SUPORTE_BITBRAIN=1` sem `BITBRAIN_URL` dá o erro `'SUPORTE_BITBRAIN: precisa de BITBRAIN_URL e BITBRAIN_TOKEN'`.
- [ ] **Step 4: Rodar** `npx vitest run src/modules/suporte src/lib/env.test.ts`. Esperado: FAIL.
- [ ] **Step 5: Implementar** `contrato.ts` e `config.ts`. Em `env.ts`, `SUPORTE_BITBRAIN: lista(['0','1'] as const, '0')` e a validação. Acrescentar `SUPORTE_BITBRAIN=0` aos dois `.example`, com um comentário.
- [ ] **Step 6: Rodar de novo.** Esperado: PASS.
- [ ] **Step 7: Commit** `feat(suporte): contrato com o Bitbrain e chave SUPORTE_BITBRAIN (extra, E39)`.

### Task 2: Bitbrain falso com as rotas de suporte

**Files:**
- Create: `src/conectores/marketplace/bitbrain/falso-suporte.ts`, `src/conectores/marketplace/bitbrain/falso-suporte.test.ts`
- Modify: `src/conectores/marketplace/bitbrain/falso.ts` (em `fetchBitbrainFalso`, antes do `if (url.pathname !== CAMINHO_ML)`)

**Interfaces:**
- Consumes: os esquemas e `CAMINHO_SUPORTE` da tarefa 1; `USUARIO_FALSO_DESLIGADO` e `USUARIO_FALSO_FORA_DO_AR` de `falso.ts`.
- Produces:
  - `respostaSuporteFalso(url: URL, init?: RequestInit): Promise<Response>`
  - `zerarSuporteFalso(): void`
  - `USUARIO_FALSO_SUPORTE_LIMITE = '429'` (sempre 429 `limite_pessoa`)

- [ ] **Step 1: Teste que falha**, cobrindo:
  - `POST pedidos` com `usuario_id=6`, `tipo=melhoria`, `texto='Botão'` dá 201 e cria o pedido com `titulo:'Botão'`, `status:'aberta'`;
  - `GET pedidos?usuario_id=7` não lista o pedido do 6;
  - `GET pedidos/{id}/mensagens?usuario_id=7` dá 404 `nao_encontrado`;
  - `usuario_id=999` dá 403 `conta_inativa`, e `500` dá 502;
  - `zerarSuporteFalso()` + `resolverPedidoFalso(id)` (exportada só para testes) faz o POST de mensagem dar 409 `resolvido`;
  - um anexo acima de 5 MB dá 413 `arquivo_grande`;
  - `GET pedidos?referencia=DEV-000874` filtra;
  - o GET de mensagens zera o `nao_lidas`;
  - `responderComoSuporteFalso(id, texto)` (só testes) soma 1 ao `nao_lidas`.
- [ ] **Step 2: Rodar** `npx vitest run src/conectores/marketplace/bitbrain/falso-suporte.test.ts`. Esperado: FAIL.
- [ ] **Step 3: Implementar.** Estado em `Map` no módulo; o multipart é lido com `await new Request(url, init).formData()`; os anexos são guardados em memória e servidos em `GET anexos/{id}`.
- [ ] **Step 4: Rodar de novo.** Esperado: PASS. Depois, `npx vitest run src/conectores/marketplace/bitbrain`, para nada antigo quebrar.
- [ ] **Step 5: Commit** `test(suporte): Bitbrain falso com as rotas de suporte (extra, E39)`.

### Task 3: Cliente do suporte

**Files:**
- Create: `src/modules/suporte/cliente.ts`, `src/modules/suporte/cliente.test.ts`

**Interfaces:**
- Consumes: as tarefas 1 e 2.
- Produces:
  - `type OpcoesSuporte = { url: string; token: string; fetchFn?: typeof fetch; timeoutMs?: number }` (padrão 5000)
  - `listarPedidos(o, usuarioId: string, filtro?: { referencia?: string }): Promise<PedidoResumo[]>`
  - `abrirPedido(o, usuarioId: string, dados: { tipo: TipoSuporte; texto: string; referencia?: string; tela?: string; empresa?: string; fotos: File[] }): Promise<{ pedidoId: number }>`
  - `conversaDoPedido(o, usuarioId: string, pedidoId: number): Promise<{ pedido: PedidoResumo; mensagens: MensagemSuporte[] }>`
  - `responderPedido(o, usuarioId: string, pedidoId: number, dados: { texto: string; fotos: File[] }): Promise<void>`
  - `baixarAnexo(o, usuarioId: string, anexoId: number): Promise<Response>`
  - `class ErroSuporte extends Error { status: number; motivo: MotivoErroSuporte | 'fora_do_ar' | 'formato' }`
  - `mensagemDoErro(e: ErroSuporte): string`, que devolve os textos exatos:
    - `fora_do_ar` e `formato`: "O suporte não respondeu. Tente de novo em instantes."
    - `conta_inativa`: "Sua conta no Bitbrain não está ativa para o suporte."
    - `limite_pessoa`: "Muitos envios. Espere um minuto."
    - `limite_token`: "O suporte está ocupado. Tente de novo em instantes."
    - `resolvido`: "Pedido resolvido. Se precisar, abra um novo."
    - `arquivo_grande`: "Foto grande demais (até 5 MB)."
    - `nao_encontrado`: "Pedido não encontrado."
    - `campo` e `origem`: "Não consegui enviar. Confira o texto e as fotos."

- [ ] **Step 1: Teste que falha** com o `fetchBitbrainFalso`:
  - abre e lista;
  - 403 `conta_inativa` vira `ErroSuporte` com esse `motivo`;
  - 502 vira `fora_do_ar`;
  - um `fetchFn` que nunca responde estoura em 5 s com `fora_do_ar` (usar `timeoutMs: 50` no teste);
  - resposta fora do esquema vira `formato`;
  - a `URL` chamada nunca leva o texto na query;
  - um `console.error` espionado não recebe o texto nem o `usuario_id`.
- [ ] **Step 2: Rodar** `npx vitest run src/modules/suporte/cliente.test.ts`. Esperado: FAIL.
- [ ] **Step 3: Implementar** com `AbortSignal.timeout(timeoutMs)`, o header `authorization: Bearer <token>` e `FormData` para os envios.
- [ ] **Step 4: Rodar de novo.** Esperado: PASS.
- [ ] **Step 5: Commit** `feat(suporte): cliente das rotas de suporte do Bitbrain (extra, E39)`.

### Task 4: Regras do servidor das Devoluções

**Files:**
- Create: `src/modules/suporte/servidor.ts`, `src/modules/suporte/servidor.test.ts`, `src/modules/suporte/servidor.int.test.ts`

**Interfaces:**
- Consumes: as tarefas 1 e 3; `exigirAcessoDevolucaoPorCodigo` (`src/modules/empresas/acesso.ts:121`); `retiradaDoChatPorCodigo` (`src/modules/chat/retirada.ts:71`); `devolucaoVisivel` e `retiradaVisivel`.
- Produces:
  - `bitbrainIdDoUsuario(db: DbOuTx, usuarioId: string): Promise<string | null>`: só devolve se casar com `^\d{1,12}$`.
  - `telaDoCaminho(caminho: string): string | null`: tira os segmentos que são código (`DEV-…`, `RF-…`), uuid ou só dígitos; minúsculas; só `[a-z0-9_/-]`; sem a barra inicial; até 60. Exemplos: `'/fluxo/retiradas-full/RF-000013' → 'fluxo/retiradas-full'`, `'/' → null`.
  - `referenciaPermitida(db: DbOuTx, usuario: UsuarioSessao, codigo: string | null): Promise<string | null>`: `^(DEV|RF)-\d{1,9}$` e a pessoa enxerga o registro; senão `null`, sem lançar.
  - `conferirFotos(fotos: File[]): { ok: true } | { ok: false; mensagem: string }`. Mensagens: "Mande até 4 fotos.", "Só fotos JPEG, PNG ou WebP.", "Foto grande demais (até 5 MB).", "As fotos passam de 6 MB juntas. Mande menos fotos." O tipo é conferido pelos primeiros bytes, não só pelo `type`.
  - `naoLidasEmCache(usuarioId: string, buscar: () => Promise<number>, agora?: number): Promise<number>`: 60 s por pessoa.
  - `zerarCacheSuporte(): void`.
  - `MENSAGEM_SEM_BITBRAIN = 'Entre pelo Bitbrain para falar com o suporte.'`

- [ ] **Step 1: Testes de unidade que falham** para `telaDoCaminho` (os dois exemplos, mais um caminho de 200 caracteres cortado em 60), `conferirFotos` (5 fotos; um GIF renomeado `.jpg`; 5,1 MB; 3 de 1,9 MB somando 5,7 MB passa e 4 de 1,6 MB somando 6,4 MB recusa) e `naoLidasEmCache` (duas chamadas em 59 s fazem uma só busca; aos 61 s busca de novo).
- [ ] **Step 2: Testes de integração que falham:**
  - `bitbrainIdDoUsuario` nulo para quem entrou com a senha;
  - `referenciaPermitida` devolve `DEV-…` da própria empresa e `null` para outra empresa, apagada, inexistente e `'XYZ-1'`.
- [ ] **Step 3: Rodar** `npx vitest run src/modules/suporte/servidor.test.ts` e `npx vitest run -c vitest.int.config.mts src/modules/suporte`. Esperado: FAIL.
- [ ] **Step 4: Implementar.**
- [ ] **Step 5: Rodar de novo.** Esperado: PASS.
- [ ] **Step 6: Commit** `feat(suporte): regras do lado das Devoluções (extra, E39)`.

### Task 5: Rotas `/api/suporte/*`

**Files:**
- Create:
  - `src/app/api/suporte/pedidos/route.ts` (GET, POST)
  - `src/app/api/suporte/pedidos/[id]/mensagens/route.ts` (GET, POST)
  - `src/app/api/suporte/anexos/[id]/route.ts` (GET)
  - `src/app/api/suporte/rotas.int.test.ts`

**Interfaces:**
- Consumes: as tarefas 1, 3 e 4; `usuarioAtual`; `consultaPermitida` com a chave `suporte:<usuarioId>`; `empresasEAtiva` (conta da empresa ativa para `empresa`).
- Produces (o JSON que as telas usam):
  - `GET /api/suporte/pedidos?referencia=` → `{ pedidos: PedidoResumo[]; naoLidas: number }`
  - `POST /api/suporte/pedidos` (multipart `tipo`, `texto`, `referencia?`, `de` = caminho da tela de origem, `fotos`) → 201 `{ pedidoId }`
  - `GET /api/suporte/pedidos/[id]/mensagens` → `{ pedido, mensagens }`
  - `POST` na mesma rota (multipart `texto`, `fotos`) → 201 `{}`
  - `GET /api/suporte/anexos/[id]` → o arquivo
  - todo erro: `{ erro: string }` com o texto da tarefa 3 ou 4

  Regras comuns:
  - `SUPORTE_BITBRAIN=0`: 404 `{ erro: 'Suporte desligado.' }`;
  - sem sessão: 401;
  - `sec-fetch-site: cross-site`: 403;
  - sem `bitbrain_id`: 403 com `MENSAGEM_SEM_BITBRAIN`;
  - `[id]` fora de `^\d{1,12}$`: 404.

  O `GET anexos` repassa:
  - `image/jpeg|png|webp` com `content-disposition: inline`;
  - PDF, XLSX, XLSM, XLS e CSV com `content-disposition: attachment; filename="<nome saneado>"`;
  - qualquer outro tipo: 415 `{ erro: 'Anexo disponível só no Bitbrain.' }`.

  Sempre com `cache-control: private, no-store` e `x-content-type-options: nosniff`.

- [ ] **Step 1: Testes de integração que falham.** Chamam os handlers com `Request` montado e o Bitbrain falso:
  - o `usuario_id` enviado é o da sessão mesmo com `usuario_id=1` na query ou no formulário;
  - a `referencia` de outra empresa some do pedido;
  - `de=/fluxo/retiradas-full/RF-000013` chega como `tela=fluxo/retiradas-full`;
  - um PDF vem com `attachment`;
  - um `text/html` vem 415;
  - a chave desligada dá 404;
  - 6,4 MB de fotos dá 413 com a mensagem de 6 MB, sem chamar o Bitbrain.
- [ ] **Step 2: Rodar** `npx vitest run -c vitest.int.config.mts src/app/api/suporte`. Esperado: FAIL.
- [ ] **Step 3: Implementar** no molde de `src/app/api/conversas/[codigo]/mensagens/route.ts` (`dynamic = 'force-dynamic'`, cabeçalhos, mesma ordem das conferências). O `GET pedidos` sem `referencia` usa `naoLidasEmCache`.
- [ ] **Step 4: Rodar de novo.** Esperado: PASS.
- [ ] **Step 5: Commit** `feat(suporte): rotas autenticadas do suporte (extra, E39)`.

### Task 6: Telas `/suporte`, `/suporte/novo` e `/suporte/[id]`

**Files:**
- Create:
  - `src/app/(app)/suporte/page.tsx`, `src/app/(app)/suporte/novo/page.tsx`, `src/app/(app)/suporte/[id]/page.tsx`
  - `src/components/suporte/ListaPedidosSuporte.tsx`, `FormularioPedidoSuporte.tsx`, `ConversaSuporte.tsx`, e um `.test.tsx` para cada

**Interfaces:**
- Consumes: as rotas da tarefa 5; `comprimirFoto` (`src/components/midia/comprimirFoto.ts`); `FotoAmpliada`; os rótulos da tarefa 1.
- Produces:
  - `ListaPedidosSuporte({ pedidos, referencia? }: { pedidos: PedidoResumo[]; referencia?: string })`, reaproveitada na aba da tarefa 8;
  - `FormularioPedidoSuporte({ referencia, de }: { referencia: string | null; de: string })`. A página `/suporte/novo` lê `?referencia=` e `?de=` (o `de` vai para o servidor como está e é normalizado lá).

  Telas:
  - **`/suporte`:** botão "Novo pedido" (`/suporte/novo?de=/suporte`); lista; vazio: "Você ainda não pediu nada ao suporte".
  - **`/suporte/novo`:**
    - tipo em três botões de opção, obrigatório;
    - texto com contador de 4000;
    - "Anexar foto" (até 4, `comprimirFoto` em cada);
    - o aviso de dados de cliente da spec 6.1;
    - a linha "Sobre DEV-000874" quando houver referência;
    - ao enviar com sucesso, vai para `/suporte/<id>`.
  - **`/suporte/[id]`:**
    - balões no visual da `ConversaInterna`; a equipe aparece como "Suporte" e as mensagens do sistema em cinza;
    - fotos na `FotoAmpliada`; outros anexos com link "Baixar <nome> (PDF, 1,2 MB)";
    - pedido resolvido: o campo some e aparece "Pedido resolvido. Se precisar, abra um novo.";
    - consulta a cada 120 000 ms com a aba visível, e de novo logo depois de enviar.
  - **Erros (todas as telas):** o texto do `{ erro }` aparece num `role="alert"`, e o texto digitado e as fotos ficam no formulário. Sem `bitbrain_id`, só a mensagem `MENSAGEM_SEM_BITBRAIN`, sem formulário. Com a chave desligada, a página dá `notFound()`.

- [ ] **Step 1: Testes de componente que falham** (Testing Library):
  - a lista mostra "Em andamento" e o selo "1 nova";
  - o formulário sem tipo não envia e mostra "Escolha o tipo";
  - com a resposta 429 `{ erro: 'Muitos envios. Espere um minuto.' }`, a mensagem aparece e o texto continua no campo;
  - com 409, a conversa troca o campo pelo aviso de resolvido e mantém o rascunho visível para copiar;
  - um anexo PDF vira o link "Baixar".
- [ ] **Step 2: Rodar** `npx vitest run src/components/suporte`. Esperado: FAIL.
- [ ] **Step 3: Implementar** as páginas (servidor: `exigirUsuario`, `configSuporte`, `bitbrainIdDoUsuario`) e os componentes (cliente).
- [ ] **Step 4: Rodar de novo.** Esperado: PASS.
- [ ] **Step 5: Commit** `feat(suporte): telas de lista, novo pedido e conversa (extra, E39)`.

### Task 7: Botão "Suporte" no cabeçalho

**Files:**
- Create: `src/components/suporte/BotaoSuporte.tsx`, `src/components/suporte/BotaoSuporte.test.tsx`
- Modify: `src/components/AppShell.tsx` (prop `suporte?: boolean`; botão antes de `BotaoAlertas`), `src/components/AppShell.test.tsx`, `src/app/(app)/layout.tsx` (passa `suporte={configSuporte().ligado}`)

**Interfaces:**
- Consumes: `GET /api/suporte/pedidos` (`naoLidas`).
- Produces: `BotaoSuporte()`. É um link para `/suporte`, `min-h-11`; no celular só o ícone, do `sm` para cima o ícone e "Suporte". Consulta a cada 120 000 ms com a aba visível. Com `naoLidas > 0`, mostra o número e o `aria-label` "Suporte, N respostas novas" ("1 resposta nova" no singular). Erro ou 403: sem número, sem mensagem.

- [ ] **Step 1: Testes que falham:**
  - com `naoLidas: 2`, `getByRole('link', { name: 'Suporte, 2 respostas novas' })`;
  - com o fetch rejeitado, `getByRole('link', { name: 'Suporte' })` e nenhum `alert`;
  - o `AppShell` sem `suporte` não mostra o link.
- [ ] **Step 2: Rodar** `npx vitest run src/components/suporte/BotaoSuporte.test.tsx src/components/AppShell.test.tsx`. Esperado: FAIL.
- [ ] **Step 3: Implementar.** Ícone em SVG inline, no traço dos ícones do `MenuAcoesFluxo` (balão de conversa).
- [ ] **Step 4: Rodar de novo.** Esperado: PASS.
- [ ] **Step 5: Commit** `feat(suporte): botão Suporte no cabeçalho (extra, E39)`.

### Task 8: Aba "Suporte do sistema" na conversa do registro

**Files:**
- Create: `src/components/suporte/PainelSuporteRegistro.tsx`, `src/components/suporte/PainelSuporteRegistro.test.tsx`
- Modify:
  - `src/components/chat/ConversaInterna.tsx` (prop `suporte?: boolean`; abas com estado)
  - `ConversaDevolucao.tsx` e `ConversaRetirada.tsx` (repassam `suporte`)
  - `ConversaDevolucao.test.tsx`
  - as 6 chamadas: `fluxo/devolucoes/[codigo]/conferencia/page.tsx:113`, `fluxo/devolucoes/[codigo]/page.tsx:249`, `fluxo/mensagens/page.tsx:208` e `:210`, `fluxo/mensagens/[codigo]/page.tsx:73` e `:75`, `fluxo/retiradas-full/[codigo]/page.tsx:269`

**Interfaces:**
- Consumes: `ListaPedidosSuporte` (tarefa 6); `GET /api/suporte/pedidos?referencia=`.
- Produces: `PainelSuporteRegistro({ codigo }: { codigo: string })`. Mostra:
  - a lista filtrada, ou "Nenhum pedido sobre DEV-000874 ainda.";
  - o link "Novo pedido sobre DEV-000874" para `/suporte/novo?referencia=DEV-000874&de=<location.pathname>`.

  Com `suporte` falso ou ausente, a aba fica **exatamente** como hoje: desligada, com "· em breve". Com `suporte` verdadeiro, a aba é clicável, `aria-selected` acompanha a escolha, e o painel troca com a conversa.

- [ ] **Step 1: Testes que falham:**
  - o teste atual "a aba aparece desabilitada" continua passando sem a prop;
  - com `suporte`, clicar na aba mostra "Novo pedido sobre DEV-000012", com `href` contendo `referencia=DEV-000012`;
  - a aba "Sobre a devolução" volta à conversa.
- [ ] **Step 2: Rodar** `npx vitest run src/components/chat src/components/suporte/PainelSuporteRegistro.test.tsx`. Esperado: FAIL.
- [ ] **Step 3: Implementar.** As páginas passam `suporte={configSuporte().ligado}`.
- [ ] **Step 4: Rodar de novo**, depois `npm run typecheck`. Esperado: PASS e 0 erros.
- [ ] **Step 5: Commit** `feat(suporte): aba Suporte do sistema na conversa da devolução e da retirada (extra, E39)`.

### Task 9: e2e, documentação e fechamento

**Files:**
- Create: `tests/e2e/bitbrain-suporte.spec.ts`
- Modify:
  - `playwright.bitbrain.config.ts` (o `webServer` liga `SUPORTE_BITBRAIN=1`)
  - `tests/e2e/apoio-bitbrain.ts`, se precisar entrar pelo passe para ter `bitbrain_id`
  - `docs/superpowers/specs/2026-11-11-gestao-devolucoes-design.md` (linha da emenda E39 apontando para a spec nova)
  - `docs/superpowers/andamento.md`
  - `docs/operacao/deploy-vps.md` (como ligar: `SUPORTE_BITBRAIN=1` no `.env.producao` só depois das rotas do Bitbrain no ar)

- [ ] **Step 1: Escrever o e2e** (celular e computador), entrando pelo passe do Bitbrain falso:
  - abre `/suporte`, vazio;
  - "Novo pedido", Melhoria, texto e 1 foto; chega à conversa;
  - na devolução, a aba "Suporte do sistema" mostra o pedido com referência e o link "Novo pedido sobre DEV-…";
  - depois de `responderComoSuporteFalso` (rota de teste do falso, ou um estado semeado), o botão do cabeçalho mostra "Suporte, 1 resposta nova";
  - quem entrou com a senha vê "Entre pelo Bitbrain para falar com o suporte.";
  - todo botão novo tem pelo menos 44 px de altura (`alturaMinima`, como em `chat.spec.ts`).
- [ ] **Step 2: Rodar** `npx playwright test -c playwright.bitbrain.config.ts tests/e2e/bitbrain-suporte.spec.ts` e `npx playwright test tests/e2e/chat.spec.ts tests/e2e/chat-retirada.spec.ts`. Esperado: tudo passa, e a aba continua desligada no `chat.spec.ts`, que roda com a chave desligada.
- [ ] **Step 3: Rodar** `npm run typecheck`, `npm run lint` e `npx vitest run`. Esperado: 0 erros, a unidade inteira passando.
- [ ] **Step 4: Atualizar** a spec principal (E39), o andamento e o `deploy-vps.md`.
- [ ] **Step 5: Commit** `test(suporte): e2e do suporte e docs da E39 (extra)`.
- [ ] **Step 6: Abrir o PR.** Publicar só com o ok do Nathan, com `SUPORTE_BITBRAIN=0` até o Bitbrain avisar que as rotas estão no ar. Depois, na VPS, trocar para `1`, `dc up -d web worker` e conferir na tela.

### Emenda E41 (extra): colar o print na mensagem (Suporte nº 133, 16/12/2026)

Pedido do Josias (Gestor), Suporte nº 133, melhoria, aberto da tela "fluxo": "Poder colcar o print direto na mensagem para anexear no suporte". Desenho na spec do suporte, seção 8. Ramo `suporte-133-colar-print`, a partir do `main` `fd18a08`; código e testes no commit `a631ebb`. Fora do `main` e da VPS até o ok do Nathan.

**Files:**
- Modify: `src/components/suporte/CampoFotos.tsx` (o caminho comum `escolher` ganha a conferência do tipo e a trava de "preparando"; `colar` exposto pelo `ref` como `ColarFotos`; `DICA_COLAR_PRINT`)
- Modify: `src/components/suporte/FormularioPedidoSuporte.tsx` e `src/components/suporte/ConversaSuporte.tsx` (a caixa de texto chama `colar` no `onPaste` e ganha a dica)
- Modify: `src/modules/suporte/contrato.ts` (`TIPOS_FOTO` e `MENSAGEM_TIPO_FOTO`) e `src/modules/suporte/servidor.ts` (usa a mesma mensagem)
- Test: `FormularioPedidoSuporte.test.tsx`, `ConversaSuporte.test.tsx`, `tests/e2e/bitbrain-suporte.spec.ts`

**Interfaces:**
- `type ColarFotos = { colar: (e: ClipboardEvent<HTMLElement>) => void }`; `<CampoFotos ref={...} />` (o `ref` como prop, React 19).
- `colar`: pega só os itens `kind === 'file'` com tipo `image/*`; sem imagem, não faz nada; sem `text/plain` junto, barra a colagem normal (`preventDefault`); manda as imagens para o mesmo `escolher` do "Anexar foto".
- `escolher`: recusa arquivo com tipo fora de JPEG, PNG e WebP ("Só fotos JPEG, PNG ou WebP."; sem tipo, a compressão decide; os nomes antigos `image/jpg`, `image/pjpeg` e `image/x-png` passam); corta no limite de 4 ("Até 4 fotos por mensagem."); não faz nada com `desligado` ou enquanto prepara outra foto.

- [x] **Step 1: Testes de unidade que falham** (11 novos; 9 falharam antes da mudança; o de "só texto" e o dos nomes antigos de tipo já passavam, como devem, porque guardam o que já funcionava): a dica na caixa; colar um print vira anexo com a prévia, a colagem normal é barrada e a foto vai no envio; print com texto deixa a colagem normal (o texto entra) e anexa; só texto e PDF copiado não anexam; a quinta foto colada é recusada com "Até 4 fotos por mensagem."; GIF colado e escolhido recusado com "Só fotos JPEG, PNG ou WebP."; `image/pjpeg`, `image/jpg`, `image/x-png` e sem tipo continuam aceitos no "Anexar foto"; colar enquanto a foto anterior é preparada não faz nada; na conversa, o print colado vai junto com o texto, só texto não anexa e a quinta é recusada.
- [x] **Step 2: Implementar** e rodar de novo: PASS.
- [x] **Step 3: e2e** em `bitbrain-suporte.spec.ts` (computador e celular, build de produção): `paste` com `DataTransfer` e um PNG feito no navegador no "Seu pedido" (prévia, texto mantido, envio com a foto) e, na conversa, um PNG 3840×2160 de mais de 5 MB (prévia, envio 201, a foto no balão e, na conversa que a tela recarrega, o anexo é um JPEG abaixo de 2 MB; uma consulta a mais daria 429, o limite é de 60 por minuto por pessoa).
- [x] **Step 4:** `npm run typecheck`, `npm run lint`, `npm test`.
