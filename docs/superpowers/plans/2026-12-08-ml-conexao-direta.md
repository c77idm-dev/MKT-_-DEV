# Conexão direta com o ML, conta por conta: etapa 1 (conectar e ler) — Plano de implementação

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cada conta do ML da lista pode ser ligada direto ao ML (OAuth do app próprio) e passa a ser lida sem o Bitbrain, enquanto as outras seguem no Bitbrain; o Gestor volta uma conta ao Bitbrain com um toque.

**Architecture:** `ML_CONECTOR=bitbrain` continua. Uma linha em `contas_marketplace` com a coluna nova `conta` (= `contas_bitbrain.empresa`) torna a conta "direta". A fábrica do conector escolhe o transporte pela conta; varredura, tarefas, avisos e alertas continuam por conta, com a mesma chave. As respostas ao ML ("OK" e contestação) **não mudam nesta etapa**: continuam à mão em todas as contas, porque os ramos `modo === 'bitbrain'` de `resultado.ts`, `contestacoes.ts` e `respostas-manuais.ts` ficam como estão.

**Tech Stack:** Next.js (ler `node_modules/next/dist/docs/` antes de escrever código, ver `AGENTS.md`), TypeScript, Drizzle + Postgres, Vitest (`npm test`, `npm run test:int`), Playwright (`npm run test:e2e:bitbrain`).

**Spec:** `docs/superpowers/specs/2026-12-08-ml-conexao-direta-design.md` (seções 5.1 a 5.4, 5.6, 5.7, 5.8). A seção 5.5 (envio automático) é a etapa 2, outro plano.

## Global Constraints

- Textos de tela, comentários, nomes e commits em português do Brasil, no estilo do código vizinho. Celular primeiro.
- O que não está na spec `2026-11-11-gestao-devolucoes-design.md` leva "(extra)" no comentário ou no título da tela.
- Nenhum valor novo de `ML_CONECTOR`. Os modos `api` e `falso` não mudam de comportamento; a bateria de hoje continua verde.
- Sem `ML_CLIENT_ID`, `ML_CLIENT_SECRET`, `ML_REDIRECT_URI` e `CHAVE_CRIPTOGRAFIA` no servidor, nada muda na produção: sem botão de conectar, sem conta direta.
- Migração só acrescenta. Número `0029`. Gerar com `npm run db:gerar`.
- Token, `client_secret` e dado pessoal do comprador nunca vão para log, erro de tela nem histórico.
- Sem volta automática ao Bitbrain: conta direta em RECONECTAR para de sincronizar e alerta.
- Componente `'use client'` não importa valor de módulo que importa o banco (`src/lib/cliente.arquitetura.test.ts`).
- Cada tarefa termina com `npm run typecheck`, `npm run lint`, os testes dela, e um commit. Commits terminam com `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Ramo `ml-conexao-direta`, a partir de `etiqueta-amarela-pedido-ml`. Sem push e sem deploy.

## Review Focus

1. Gestor logado no ML com a conta errada: nada é gravado e a tela diz qual vendedor entrou e qual conta foi pedida (Tarefa 3).
2. Conectar de novo a mesma conta (reconexão depois de RECONECTAR): a linha é atualizada para ATIVA, não duplica, e a `conta` não muda (Tarefa 2).
3. "Voltar ao Bitbrain" com tarefa `ml.sincronizar-reclamacao` na fila: a tarefa roda pelo Bitbrain, sem erro (Tarefa 4).
4. Conta direta em RECONECTAR, sozinha ou com outras: a varredura não lança nem tenta para sempre, e as outras contas são lidas (Tarefa 4).
5. Aviso do ML de conta direta desmarcada em "recebe devoluções", ou de vendedor sem conta direta: gravado, sem tarefa (Tarefa 5).

---

### Task 1: Banco e configuração

**Files:**
- Modify: `src/db/schema/mercado-livre.ts` (tabela `contasMarketplace`)
- Create: `drizzle/0029_*.sql` (por `npm run db:gerar`)
- Modify: `src/modules/mercado-livre/config.ts`, `src/modules/mercado-livre/config.test.ts`
- Modify: `src/modules/mercado-livre/fabrica-conector.ts` (`fetchDoML`)
- Test: `src/modules/mercado-livre/tabelas.int.test.ts`

**Interfaces:**
- Produces:
  - coluna `contasMarketplace.conta: text('conta')`, nula, com referência a `contasBitbrain.empresa` (`onDelete: 'restrict'`) e índice único parcial `contas_marketplace_conta_uq` (`where "conta" is not null`).
  - `faltasConexaoDireta(c: ConfigML): string[]` — nomes que faltam entre `ML_CLIENT_ID`, `ML_CLIENT_SECRET`, `ML_REDIRECT_URI`, `CHAVE_CRIPTOGRAFIA`.
  - `podeConectarDireto(c: ConfigML): boolean` — `c.modo === 'bitbrain'` e `faltasConexaoDireta(c)` vazio.
  - `usaMLFalso(c: ConfigML): boolean` — `c.modo === 'falso'`, ou `c.bitbrainUrl === URL_BITBRAIN_FALSO && c.permitirFalsos`.
  - `fetchDoML(config)` passa a devolver `fetchFalsoML` quando `usaMLFalso(config)`.

- [ ] **Step 1: Testes de unidade que falham** em `config.test.ts`:

```ts
it('podeConectarDireto: só no modo bitbrain com as quatro variáveis', () => {
  const base = { ML_CONECTOR: 'bitbrain', BITBRAIN_URL: 'https://b.exemplo', BITBRAIN_TOKEN: 't' };
  const completo = { ...base, ML_CLIENT_ID: '1', ML_CLIENT_SECRET: 's', ML_REDIRECT_URI: 'https://x/api/ml/retorno', CHAVE_CRIPTOGRAFIA: CHAVE_VALIDA };
  expect(podeConectarDireto(configML(base))).toBe(false);
  expect(faltasConexaoDireta(configML(base))).toEqual(['ML_CLIENT_ID', 'ML_CLIENT_SECRET', 'ML_REDIRECT_URI', 'CHAVE_CRIPTOGRAFIA']);
  expect(podeConectarDireto(configML(completo))).toBe(true);
  expect(podeConectarDireto(configML({ ...completo, ML_CONECTOR: 'api' }))).toBe(false);
});
it('usaMLFalso: modo falso, ou Bitbrain falso com PERMITIR_FALSOS=1', () => {
  expect(usaMLFalso(configML({ ML_CONECTOR: 'falso' }))).toBe(true);
  expect(usaMLFalso(configML({ ML_CONECTOR: 'bitbrain', BITBRAIN_URL: URL_BITBRAIN_FALSO, PERMITIR_FALSOS: '1' }))).toBe(true);
  expect(usaMLFalso(configML({ ML_CONECTOR: 'bitbrain', BITBRAIN_URL: URL_BITBRAIN_FALSO }))).toBe(false);
  expect(usaMLFalso(configML({ ML_CONECTOR: 'bitbrain', BITBRAIN_URL: 'https://b.exemplo', PERMITIR_FALSOS: '1' }))).toBe(false);
});
```

`CHAVE_VALIDA`: 32 bytes em base64 (use o que o arquivo de teste já tiver, ou `Buffer.alloc(32, 1).toString('base64')`).

- [ ] **Step 2:** `npm test -- src/modules/mercado-livre/config.test.ts` — FALHA (funções não existem).
- [ ] **Step 3:** Implementar as três funções em `config.ts` e trocar a condição de `fetchDoML`.
- [ ] **Step 4:** Acrescentar a coluna e o índice no schema; `npm run db:gerar`; conferir que o SQL gerado só tem `ALTER TABLE ... ADD COLUMN`, a FK e o `CREATE UNIQUE INDEX`.
- [ ] **Step 5: Teste de integração** em `tabelas.int.test.ts`: duas linhas de `contas_marketplace` com a mesma `conta` → erro de índice único; duas com `conta` nula → aceito; `conta` que não existe em `contas_bitbrain` → erro de FK.
- [ ] **Step 6:** `npm test -- src/modules/mercado-livre`, `npm run test:int -- src/modules/mercado-livre/tabelas.int.test.ts`, `npm run typecheck`, `npm run lint` — tudo verde.
- [ ] **Step 7:** Commit `feat(ml): coluna conta em contas_marketplace e chaves da conexão direta (0029, extra)`.

### Task 2: Contas diretas (módulo)

**Files:**
- Create: `src/modules/mercado-livre/contas-diretas.ts`
- Create: `src/modules/mercado-livre/contas-diretas.int.test.ts`
- Modify: `src/modules/historico/rotulos/mercado-livre.ts`

**Interfaces:**
- Consumes: `contasMarketplace.conta` (Task 1); `chaveCriptografia`, `cifrar` como em `contas.ts`; `registrarEvento`; `pode(usuario.perfil, 'administrar')`.
- Produces:

```ts
export type MotivoRecusaDireta = 'conta_desconhecida' | 'conta_errada' | 'vendedor_repetido';
export class ErroContaDireta extends Error { constructor(public readonly motivo: MotivoRecusaDireta, public readonly vendedor: string) }
export type ContaDireta = { id: string; conta: string; sellerId: string; situacao: SituacaoConta; conectadaEm: Date; conectadaPorNome: string | null };

export async function listarContasDiretas(db: DbOuTx): Promise<ContaDireta[]>;
export async function contaDiretaDe(db: DbOuTx, conta: string): Promise<{ id: string; sellerId: string; situacao: SituacaoConta } | null>;
/** Chaves de contas_bitbrain cujo seller_id aparece em mais de uma linha. */
export async function contasComVendedorRepetido(db: DbOuTx): Promise<Set<string>>;
export async function conectarContaDireta(db: DbOuTx, p: { tokens: TokensML; conta: string; usuario: UsuarioSessao; config: ConfigML; agora: Date }): Promise<{ contaId: string }>;
export async function voltarAoBitbrain(db: DbOuTx, conta: string, usuario: UsuarioSessao, agora: Date): Promise<boolean>;
```

Regras de `conectarContaDireta`, numa transação:
- não é Gestor → `ErroContaML('Só o Gestor conecta a conta do Mercado Livre.')`;
- `conta` não existe em `contas_bitbrain` → `ErroContaDireta('conta_desconhecida', vendedor)`;
- a conta está em `contasComVendedorRepetido` → `'vendedor_repetido'`;
- `String(tokens.userId) !== contas_bitbrain.seller_id` da conta → `'conta_errada'` (nada gravado);
- senão grava por `onConflictDoUpdate` no alvo `(canal, sellerId)`, com `conta`, tokens cifrados, `situacao: 'ATIVA'`, `conectadaPor`, `conectadaEm`;
- evento: `entidade: 'conta_bitbrain'`, `entidadeId: conta`, `acao: 'ml_conta_direta_conectada'`, `dados: { sellerId }`.

`voltarAoBitbrain`: só Gestor; apaga a linha `where conta = ?`; evento `ml_conta_direta_desconectada` com `dados: { sellerId }`; devolve `false` sem evento quando não havia linha.

Rótulos novos: `ml_conta_direta_conectada: 'Conta ligada direto no Mercado Livre'`, `ml_conta_direta_desconectada: 'Conta voltou ao Bitbrain'`.

- [ ] **Step 1: Testes de integração que falham** (`contas-diretas.int.test.ts`; fábricas e limpeza como em `contas-bitbrain.int.test.ts`). Contas de teste: `loja-a` (seller `111`), `loja-b` (seller `222`).
  - `conecta a conta certa`: tokens com `userId: 111`, conta `loja-a` → linha com `conta = 'loja-a'`, `sellerId = '111'`, `situacao = 'ATIVA'`; `accessToken` gravado diferente do texto puro; um evento `ml_conta_direta_conectada`.
  - `duas contas diretas ao mesmo tempo`: conectar `loja-a` e `loja-b` → `listarContasDiretas` devolve as duas.
  - `conta errada não grava nada`: tokens `userId: 222`, conta `loja-a` → `ErroContaDireta` com `motivo === 'conta_errada'` e `vendedor === '222'`; `contas_marketplace` vazia; nenhum evento.
  - `conta desconhecida`: conta `nao-existe` → `motivo === 'conta_desconhecida'`.
  - `vendedor repetido`: `loja-c` também com seller `111` → conectar `loja-a` dá `'vendedor_repetido'`; `contasComVendedorRepetido` = `{'loja-a','loja-c'}`.
  - `reconexão`: linha de `loja-a` em `RECONECTAR` → conectar de novo → uma linha só, `ATIVA`, `conta = 'loja-a'`.
  - `voltar ao Bitbrain`: apaga só `loja-a`, `loja-b` fica; segunda chamada devolve `false` e não cria evento.
  - `Operador não conecta nem volta`: `ErroContaML`.
- [ ] **Step 2:** `npm run test:int -- src/modules/mercado-livre/contas-diretas.int.test.ts` — FALHA.
- [ ] **Step 3:** Implementar o módulo e os rótulos.
- [ ] **Step 4:** O mesmo comando — PASSA. `npm run typecheck`, `npm run lint`.
- [ ] **Step 5:** Commit `feat(ml): contas diretas por conta do Bitbrain (conectar, voltar, listar) (extra)`.

### Task 3: OAuth por conta

**Files:**
- Modify: `src/modules/mercado-livre/oauth-estado.ts`, `oauth-estado.test.ts`
- Modify: `src/modules/mercado-livre/conexao.ts`, `conexao.int.test.ts`
- Modify: `src/app/api/ml/retorno/route.ts`
- Modify: `src/modules/mercado-livre/mensagem-ok.ts`, `mensagem-ok.test.ts`

**Interfaces:**
- Consumes: `conectarContaDireta`, `ErroContaDireta` (Task 2).
- Produces:
  - `EstadoOAuth` ganha `conta: string | null`; `criarEstadoOAuth(p: { usuarioId; usarPkce; chave; agora; conta?: string })`; `lerEstadoOAuth` devolve `conta` (`null` quando o cookie antigo não traz).
  - `ERROS_CONEXAO` ganha `'conta_errada'`, `'conta_desconhecida'`, `'vendedor_repetido'`.
  - `concluirConexaoML` devolve `'conectada' | 'conectada_direta' | ErroConexao | { erro: 'conta_errada'; conta: string; vendedor: string }`.
  - `mensagemContaErrada(nomeConta: string, vendedor: string): string`.
  - `mensagemOkConexao('conectada_direta')` = `'Conta ligada direto no Mercado Livre. A primeira leitura já foi pedida.'`

Textos fixos (spec 5.2):
- `mensagemContaErrada('MEGADINO 2', '222')` = `'Você entrou no Mercado Livre com outra conta (vendedor 222). Para ligar a MEGADINO 2, saia do Mercado Livre neste navegador, entre com a conta dela e tente de novo.'`
- `conta_errada` (sem os dados): `'Você entrou no Mercado Livre com outra conta. Saia do Mercado Livre neste navegador, entre com a conta certa e tente de novo.'`
- `conta_desconhecida`: `'Esta conta não está na lista. Toque em "Atualizar contas" e tente de novo.'`
- `vendedor_repetido`: `'Duas contas da lista têm o mesmo vendedor do ML. Fale com o suporte antes de ligar direto.'`

Comportamento de `concluirConexaoML`: com `estado.conta` preenchido, depois de `trocarCodigo`, chama `conectarContaDireta` (não `conectarConta`); `ErroContaDireta` vira o código do motivo (`conta_errada` no formato de objeto, com `conta` e `vendedor`); sucesso devolve `'conectada_direta'` e enfileira `ml.varredura`. Com `estado.conta` nulo, o caminho de hoje, sem mudança.

A rota redireciona: `conectada_direta` → `?ok=conectada_direta`; objeto → `?erro=conta_errada&conta=<chave>&vendedor=<N>` (com `encodeURIComponent`).

- [ ] **Step 1: Testes que falham.**
  - `oauth-estado.test.ts`: `criarEstadoOAuth({ ..., conta: 'loja-a' })` → `lerEstadoOAuth(...).conta === 'loja-a'`; sem `conta` → `null`; cookie cifrado de um JSON sem o campo `conta` → `conta === null`.
  - `conexao.int.test.ts` (modo bitbrain, `fetchFn` do ML falso; conferir em `src/conectores/marketplace/mercadolivre/falso.ts` qual vendedor a troca de código devolve e cadastrar `loja-a` com esse `seller_id`):
    - `conta certa` → `'conectada_direta'`, linha com `conta = 'loja-a'`, `ml.varredura` enfileirada;
    - `conta errada` (estado pede `loja-b`, seller diferente) → `{ erro: 'conta_errada', conta: 'loja-b', vendedor: <o do falso> }`, `contas_marketplace` vazia, nada na fila;
    - `estado sem conta no modo api` → comportamento antigo (os testes existentes continuam passando).
  - `mensagem-ok.test.ts`: o texto de `conectada_direta` acima.
- [ ] **Step 2:** `npm test -- src/modules/mercado-livre/oauth-estado.test.ts src/modules/mercado-livre/mensagem-ok.test.ts` e `npm run test:int -- src/modules/mercado-livre/conexao.int.test.ts` — FALHAM.
- [ ] **Step 3:** Implementar em `oauth-estado.ts`, `conexao.ts`, `mensagem-ok.ts` e na rota.
- [ ] **Step 4:** Os mesmos comandos — PASSAM. `npm run typecheck`, `npm run lint`.
- [ ] **Step 5:** Commit `feat(ml): o OAuth guarda a conta pedida e recusa a conta errada (extra)`.

### Task 4: Leitura pela conta direta (fábrica, varredura, token)

**Files:**
- Modify: `src/modules/mercado-livre/fabrica-conector.ts` (`obterConectorDaConta`)
- Modify: `src/modules/mercado-livre/contas-bitbrain.ts` (`ContaBitbrain`, `listarContasBitbrain`, `contasParaVarrer`, `contaAtrasada`, `contarContasIndisponiveis`)
- Modify: `src/modules/mercado-livre/tarefas.ts` (`varrerContasBitbrain`, `renovarTokensML`)
- Test: `src/modules/mercado-livre/varredura-bitbrain.int.test.ts`, `tarefas.int.test.ts`, `contas-bitbrain.int.test.ts`
- Test: `src/modules/retiradas/etiqueta-amarela-ml.int.test.ts`

**Interfaces:**
- Consumes: `contaDiretaDe` (Task 2), `podeConectarDireto`, `fetchDoML` (Task 1), `criarClienteML`, `tokenValido`.
- Produces:
  - `obterConectorDaConta(db, empresa, o)`: se `contaDiretaDe(db, empresa)` existe, devolve `new ConectorML({ sellerId: <o de contas_marketplace>, cliente: criarClienteML({ accessToken, renovarToken, fetchFn: fetchDoML(config) }) })`, com `tokenValido` naquela linha (mesmo desenho de `criarConectorMLDaConta`). Senão, o cliente do Bitbrain, como hoje. `o` ganha `agora?: () => Date`.
  - `ContaBitbrain` ganha `direta: boolean` e `situacaoDireta: SituacaoConta | null` (left join em `contas_marketplace` por `conta`).
  - `contasParaVarrer`: `recebe_devolucoes` e (`disponivel` ou direta).
  - `contaAtrasada`: `recebeDevolucoes && (disponivel || direta) && situacaoDireta !== 'RECONECTAR' && sincronizacaoAtrasada(...)`.
  - `contarContasIndisponiveis`: não conta a conta direta.
  - `contarContasDiretasParaReconectar(db: DbOuTx): Promise<number>` — diretas em `RECONECTAR` com `recebe_devolucoes`.
  - `renovarTokensML`: no modo bitbrain, roda `renovarContasAVencer` quando `podeConectarDireto(config)`; senão `{ renovadas: 0, reconectar: 0 }`.
  - `varrerContasBitbrain`: `ErroContaReconectar` de uma conta vira `{ empresa, erro }` no resultado e **não** conta como `falha` (não lança, mesmo sendo a única conta).

- [ ] **Step 1: Testes de integração que falham.**
  - `varredura-bitbrain.int.test.ts`, caso `varredura mista`: `loja-a` direta (ML falso), `loja-b` pelo Bitbrain falso, `loja-c` direta em `RECONECTAR`, as três marcadas. Esperado: tarefas `{ claimId, conta: 'loja-a' }` e `{ claimId, conta: 'loja-b' }` na fila; `ultima_sincronizacao_em` gravada em `contas_bitbrain` para `loja-a` e `loja-b`, nula em `loja-c`; a função não lança.
  - Caso `só uma conta, em RECONECTAR`: devolve `{ enfileiradas: 0, contas: [{ empresa: 'loja-c', erro: ... }] }`, sem lançar.
  - Caso `conta direta que o Bitbrain não lista mais` (`disponivel = false`): é lida.
  - Caso `voltar ao Bitbrain com tarefa na fila`: `sincronizarReclamacao(db, fila, id, agora, 'loja-a')` depois de `voltarAoBitbrain` → lê pelo Bitbrain falso e grava `reclamacoes_ml.conta = 'loja-a'`.
  - Caso `a devolução da conta direta cai na empresa da conta`: sincronizar uma reclamação pela conta direta → `reclamacoes_ml.conta = 'loja-a'` e a devolução na empresa de `loja-a`, não no balde.
  - `tarefas.int.test.ts`: `renovarTokensML` no modo bitbrain com as variáveis `ML_*` e uma conta direta vencendo em 1 h → `{ renovadas: 1, reconectar: 0 }`; sem as variáveis → `{ renovadas: 0, reconectar: 0 }`.
  - `contas-bitbrain.int.test.ts`: `contarContasIndisponiveis` ignora a direta; `contaAtrasada` verdadeiro para direta com `disponivel = false` parada há 2 h, falso para direta em `RECONECTAR`; `contarContasDiretasParaReconectar` = 1 com uma direta marcada em `RECONECTAR`.
  - `etiqueta-amarela-ml.int.test.ts`: um caso em que a empresa da retirada tem conta direta → o pedido é lido pelo ML falso (não pelo Bitbrain falso).
  - Dado pessoal: num caso de erro (o ML falso respondendo 500 com `{"buyer":{"nickname":"COMPRADOR-SECRETO"}}` no corpo), espiar `console.error`/`console.warn` e conferir que nenhuma chamada contém `COMPRADOR-SECRETO`.
- [ ] **Step 2:** `npm run test:int -- src/modules/mercado-livre src/modules/retiradas/etiqueta-amarela-ml.int.test.ts` — os casos novos FALHAM.
- [ ] **Step 3:** Implementar as mudanças da seção Interfaces.
- [ ] **Step 4:** O mesmo comando — PASSA inteiro (os casos antigos também). `npm test`, `npm run typecheck`, `npm run lint`.
- [ ] **Step 5:** Commit `feat(ml): a conta direta é lida pelo ML e as outras pelo Bitbrain (extra)`.

### Task 5: Avisos do ML e alertas

**Files:**
- Modify: `src/modules/mercado-livre/notificacoes.ts`, `notificacoes.int.test.ts`
- Modify: `src/modules/acabamento/alertas.ts` (casos `conta_ml_reconectar`, linhas 53-54) e o teste de integração de alertas que cobre esses casos

**Interfaces:**
- Consumes: `contasMarketplace.conta`, `contasBitbrain.recebeDevolucoes`, `contarContasDiretasParaReconectar` (Task 4).
- Produces:
  - `receberNotificacaoML`: a busca da conta traz `conta` e, quando `conta` não é nula, `recebe_devolucoes` (join em `contas_bitbrain`). Linha com `conta` e `recebe_devolucoes = true` → enfileira `{ claimId, conta }`. Linha com `conta` e desmarcada → não enfileira. Linha sem `conta` (modo `api`) → `{ claimId }`, como hoje.
  - Alerta `conta_ml_reconectar`: no modo bitbrain, `contagem(await contarContasDiretasParaReconectar(db))`; fora dele, como hoje.

- [ ] **Step 1: Testes de integração que falham.**
  - `aviso de conta direta marcada` → `enfileirada: true` e a tarefa tem `conta: 'loja-a'`.
  - `aviso de conta direta desmarcada` → gravado em `notificacoes_recebidas`, `enfileirada: false`.
  - `aviso de vendedor sem conta direta` → gravado, `enfileirada: false`.
  - `aviso no modo api` → tarefa `{ claimId }` sem `conta` (caso existente continua passando).
  - Alertas: modo bitbrain com uma direta marcada em `RECONECTAR` → `conta_ml_reconectar` com `quantidade: 1`; sem nenhuma → `null`.
- [ ] **Step 2:** `npm run test:int -- src/modules/mercado-livre/notificacoes.int.test.ts src/modules/acabamento` — FALHAM os novos.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** O mesmo comando — PASSA. `npm run typecheck`, `npm run lint`.
- [ ] **Step 5:** Commit `feat(ml): o aviso do ML e o alerta de reconectar seguem a conta direta (extra)`.

### Task 6: Tela (Configurações › Mercado Livre)

**Files:**
- Create: `src/app/(app)/configuracoes/mercado-livre/acoes-direta.ts`
- Create: `src/app/(app)/configuracoes/mercado-livre/ConexaoDireta.tsx` (`'use client'`, no padrão de `AcoesConta.tsx`, com o segundo toque no "Voltar ao Bitbrain")
- Modify: `tipos-bitbrain.ts`, `ContasBitbrain.tsx`, `ContasBitbrain.test.tsx`, `page.tsx`
- Modify: `src/modules/mercado-livre/mensagem-ok.ts` (`voltou_bitbrain`)
- Test e2e: `tests/e2e/bitbrain-conexao-direta.spec.ts` (ver `playwright.bitbrain.config.ts` e `bitbrain-configuracoes.spec.ts`; usar o helper `recarregar(page)`)

**Interfaces:**
- Consumes: `podeConectarDireto`, `faltasConexaoDireta`, `usaMLFalso`, `chaveCriptografia` (Task 1); `contasComVendedorRepetido`, `voltarAoBitbrain`, `listarContasDiretas` (Task 2); `criarEstadoOAuth` com `conta`, `mensagemContaErrada` (Task 3); `ContaBitbrain.direta`/`situacaoDireta` (Task 4); `urlAutorizacaoFalsa`, `montarUrlAutorizacao`.
- Produces:
  - `conectarDiretoAcao(dados: FormData): Promise<EstadoConta>` — campo `empresa`. Só Gestor. Recusa com mensagem quando: `!podeConectarDireto(config)` (`'Faltam no servidor: X, Y.'`), conta fora de `contas_bitbrain` (texto de `conta_desconhecida`), conta em `contasComVendedorRepetido` (texto de `vendedor_repetido`). Senão grava o cookie como `conectarAcao` faz (mesmas opções), com `conta`, e redireciona para `usaMLFalso(config) ? urlAutorizacaoFalsa(state) : montarUrlAutorizacao(...)`.
  - `voltarAoBitbrainAcao(dados: FormData): Promise<EstadoConta>` — campo `empresa`; chama `voltarAoBitbrain`; `revalidatePath` e `redirect('/configuracoes/mercado-livre?ok=voltou_bitbrain')`.
  - `mensagemOkConexao('voltou_bitbrain')` = `'A conta voltou a ser lida pelo Bitbrain.'`
  - `ContaVista` ganha `conexao: { tipo: 'bitbrain' } | { tipo: 'direta'; situacao: 'ATIVA' | 'RECONECTAR'; conectadaEm: string; conectadaPorNome: string | null }`, `podeConectar: boolean`, `vendedorRepetido: boolean`.

Tela, por conta (spec 5.6):
- Linha `Conexão: Bitbrain` ou `Conexão: Direta no ML · conectada em <data> por <nome>`.
- Direta em `RECONECTAR`: selo de erro `Precisa reconectar` e o texto `O Mercado Livre recusou o acesso. Conecte de novo.`
- Botões: `Conectar direto no ML` (conexão Bitbrain, `podeConectar` e sem `vendedorRepetido`); `Reconectar` (direta em `RECONECTAR`); `Voltar ao Bitbrain` (toda direta; segundo toque `Toque de novo para voltar ao Bitbrain`).
- `vendedorRepetido`: sem botão, com o texto de `vendedor_repetido`.
- O selo `Indisponível no Bitbrain` não aparece na conta direta.
- Largura total no celular (`w-full sm:w-auto`), como os botões vizinhos.

Na página:
- Parágrafo de abertura passa a: `As devoluções do ML chegam pelo Bitbrain ou, na conta ligada direto, pelo próprio Mercado Livre. Marque as contas que mandam devoluções para a bancada. As respostas ao ML (o "OK" e a contestação) são dadas à mão, em Contestações ML.`
- Erro `conta_errada` com `conta` e `vendedor` na URL: `vendedor` só é aceito se casar `/^\d{1,20}$/` e `conta` só se estiver na lista; aí mostra `mensagemContaErrada(nome, vendedor)`. Fora disso, o texto fixo de `conta_errada`.
- Bloco novo, no modo bitbrain, `App do sistema no Mercado Livre (extra)`: os quatro `Dado` que já existem no bloco "App no ML Developers" (URL de retorno, URL de notificações, Tópico, Permissões) e, quando `faltasConexaoDireta` não é vazio, `Para ligar uma conta direto faltam no servidor: X, Y.` Extrair os quatro `Dado` para um componente e usar nos dois modos.

- [ ] **Step 1: Teste de componente que falha** (`ContasBitbrain.test.tsx`): conta Bitbrain com `podeConectar` mostra o botão `Conectar direto no ML`; sem `podeConectar` não mostra; direta ATIVA mostra `Conexão: Direta no ML` e `Voltar ao Bitbrain`, sem `Conectar direto no ML`; direta em RECONECTAR mostra `Precisa reconectar` e `Reconectar`; `vendedorRepetido` mostra o texto e nenhum botão de conectar.
- [ ] **Step 2:** `npm test -- "src/app/(app)/configuracoes/mercado-livre"` — FALHA.
- [ ] **Step 3:** Implementar ações, componente, tipos e página.
- [ ] **Step 4:** O mesmo comando — PASSA. `npm test -- src/lib/cliente.arquitetura.test.ts` — PASSA.
- [ ] **Step 5: e2e** `bitbrain-conexao-direta.spec.ts`, computador e celular: Gestor abre a tela, toca em `Conectar direto no ML` numa conta cujo `seller_id` é o do ML falso → volta com `Conta ligada direto no Mercado Livre.` e a linha mostra `Conexão: Direta no ML`; toca duas vezes em `Voltar ao Bitbrain` → `A conta voltou a ser lida pelo Bitbrain.` e a linha mostra `Conexão: Bitbrain`. Segundo teste: conectar numa conta de outro `seller_id` → alerta começando com `Você entrou no Mercado Livre com outra conta (vendedor`. Sem rolamento horizontal em 360 px. Se o ambiente do `playwright.bitbrain.config.ts` não tiver `ML_CLIENT_ID`, `ML_CLIENT_SECRET`, `ML_REDIRECT_URI` e `CHAVE_CRIPTOGRAFIA`, acrescentar valores de teste lá.
- [ ] **Step 6:** `npm run test:e2e:bitbrain` — PASSA inteiro (os 16 de antes mais os novos). `npm run typecheck`, `npm run lint`.
- [ ] **Step 7:** Commit `feat(ml): ligar e desligar a conexão direta por conta na tela (extra)`.

### Task 7: Bateria e registro

**Files:**
- Modify: `docs/superpowers/andamento.md` (entrada nova no topo de "Onde paramos")
- Create: `docs/operacao/conexao-direta-ml.md` — roteiro curto: as 3 linhas do `.env.producao`, a conferência dos 5 `seller_id` diferentes (`select seller_id, count(*) from contas_bitbrain group by 1 having count(*) > 1;` deve voltar vazio), a conta piloto, a volta ("Voltar ao Bitbrain" ou imagem anterior).

- [ ] **Step 1:** `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:int`, `npm run build:scripts` — verdes; anotar os números.
- [ ] **Step 2:** `npm run test:e2e:bitbrain` e, do `npm run test:e2e`, os specs `integracao-ml`, `mercado-livre`, `ficha-venda`, `ficha-venda-chegada`, `seguranca` — verdes.
- [ ] **Step 3:** Escrever o roteiro e a entrada do `andamento.md` (o que foi feito, números da bateria, o que falta: publicar, variáveis na VPS, conta piloto, etapa 2 do envio automático).
- [ ] **Step 4:** Commit `docs: andamento e roteiro da conexão direta com o ML`.
