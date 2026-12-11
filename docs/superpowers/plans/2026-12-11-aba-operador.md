# Aba Operador e dossiê na análise — plano de implementação

> **Para agentes:** SUB-SKILL OBRIGATÓRIA: use superpowers:subagent-driven-development (recomendado) ou superpowers:executing-plans para seguir este plano tarefa a tarefa. Os passos usam caixas (`- [ ]`).

**Objetivo:** tela `/operador`, só do Gestor, com Hoje, Decidir/Revisar, Agora, Esperando o operador, Feito e Conversas; atualização sozinha; dossiê liberado a partir do envio para análise.

**Arquitetura:**
- Um módulo novo `src/modules/operador/`:
  - `dominio.ts`, puro: períodos, médias e ordem;
  - `consultas.ts`: SQL pelo escopo.
- A página server component `src/app/(app)/operador/page.tsx` junta essas consultas com as que já existem (`filaDeAnalise`, `filaDeAnaliseRetiradas`, `juntarFilasDeAnalise`, `caixaDeEntrada`).
- O dossiê ganha uma regra pura `podeGerarDossie`, usada pela geração e pelos botões.

**Tecnologia:** Next.js (App Router, a versão do repositório — ler `node_modules/next/dist/docs/` antes de escrever código), TypeScript, Drizzle/Postgres, Vitest (unidade e integração), Playwright (`computador` e `celular`).

**Spec:** `docs/superpowers/specs/2026-12-11-aba-operador-design.md`

## Restrições gerais
- Textos e comentários em português do Brasil; o que é novo leva "(extra)" no comentário.
- Celular primeiro: 390×844, sem rolagem lateral, cartões, alvos ≥ 44 px, contraste ≥ 4,5:1.
- Toda função que lê `devolucoes`, `retiradasFull`, `evidencias`, `itensDevolucao`, `conversas` ou `mensagens*`:
  - usa `devolucaoNoEscopo`, `retiradaNoEscopo` ou `sqlDevolucaoNoEscopo`/`sqlRetiradaNoEscopo`;
  - entra em `FUNCOES_ESCOPADAS` (`src/modules/empresas/escopo.manifesto.ts`).

  Sem isso, falham o `escopo.arquitetura.test.ts` e o `vazamento.int.test.ts`.
- Dia = America/Sao_Paulo (UTC−3 fixo; o Brasil não tem horário de verão desde 2019).
- Acesso à tela: `exigirOuBancada('analisar_devolucoes')`.
- Nenhuma regra de negócio nova; as ações continuam as de `fluxo/analise/acoes*.ts`, `chat/acoes.ts` etc.
- Não mexer em `src/modules/planilha/**`, `src/components/planilha/**` nem no resto de `fluxo/page.tsx` (outra sessão), só no array `ACOES_FLUXO`.
- Cada commit termina com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Ramo `aba-operador`. Não publicar.

## Foco da revisão
1. Empresa B com operador que também trabalha na empresa A: nada da A aparece na B, nem nos números do dia nem na lista do filtro (teste de vazamento com o operador nas duas).
2. Virada do dia: uma conferência enviada às 23:50 de ontem (SP) não conta em Hoje, e uma de 00:10 de hoje conta, mesmo com o servidor em UTC (teste de unidade de `inicioDoDiaSP` com `agora` = 02:30Z).
3. Devolução devolvida para correção (EM_CONFERENCIA, `conferenteId` nulo): aparece em Agora com o selo, não quebra o filtro e some ao filtrar um operador (teste de integração).
4. Dossiê em EM_CONFERENCIA depois de pedir correção (já tinha `enviadaAnaliseEm`): continua recusado (teste de unidade de `podeGerarDossie`).
5. Atualização sozinha com a pessoa digitando no filtro, ou com a aba escondida: não recarrega (teste de unidade do componente com timers falsos).

---

### Tarefa 1: dossiê liberado a partir do envio para análise

**Arquivos:**
- Modificar:
  - `src/modules/dossie/dominio.ts` (`DadosDossie` ganha `status` e `enviadaAnaliseEm`; nova `podeGerarDossie`; texto de `MENSAGEM_CONFERENCIA_PENDENTE`);
  - `src/modules/dossie/carregar.ts` (preencher os dois campos; `obterConferencia` já devolve `status` e `enviadaAnaliseEm`);
  - `src/modules/dossie/gerar.ts:45`;
  - `src/modules/dossie/pdf.ts:407`;
  - `src/app/(app)/fluxo/devolucoes/[codigo]/secoes/SecaoConferencia.tsx:106`;
  - `src/app/(app)/fluxo/devolucoes/[codigo]/secoes/SecaoAnalise.tsx` (botão do dossiê no painel; devolução apenas).
- Testes: `src/modules/dossie/dominio.test.ts`, `src/modules/dossie/pdf.test.ts`, `src/modules/dossie/carregar.int.test.ts`.

**Interfaces:**
- Produz: `podeGerarDossie(d: { status: StatusDevolucao; conferidaEm: Date | null; enviadaAnaliseEm: Date | null }): boolean` em `src/modules/dossie/dominio.ts`.

- [ ] **Passo 1: testes que falham** (`dominio.test.ts`, `describe('podeGerarDossie')`):
  - `conferidaEm` preenchido, qualquer status → `true` (fluxo antigo);
  - `AGUARDANDO_ANALISE` + `enviadaAnaliseEm` → `true`;
  - `AGUARDANDO_GUARDAR` + `enviadaAnaliseEm` → `true`;
  - `EM_CONFERENCIA` + `enviadaAnaliseEm` preenchido + `conferidaEm` nulo → `false` (correção pedida);
  - `AGUARDANDO_ANALISE` sem `enviadaAnaliseEm` → `false`;
  - `AGUARDANDO_CONFERENCIA` → `false`;
  - `MENSAGEM_CONFERENCIA_PENDENTE` contém "enviada para análise".

  Em `pdf.test.ts`, com `conferidaEm: null` e `enviadaAnaliseEm` preenchido, o texto do PDF tem "Enviada para análise" e não tem "Fim da conferência: —".
- [ ] **Passo 2:** `npx vitest run src/modules/dossie` → falha (`podeGerarDossie` não existe).
- [ ] **Passo 3: implementar.**
  - `podeGerarDossie`: `conferidaEm !== null || (enviadaAnaliseEm !== null && status in ['AGUARDANDO_ANALISE','AGUARDANDO_GUARDAR','AGUARDANDO_NF','CONCLUIDA'])`.
  - Novo texto da mensagem: `'O dossiê de provas fica disponível depois que a conferência for enviada para análise.'`.
  - `gerar.ts`: `if (!podeGerarDossie(dados)) return { tipo: 'conferencia_pendente' };`.
  - `pdf.ts`: sem `conferidaEm` e com `enviadaAnaliseEm`, `e.campo('Enviada para análise', formatarDataHora(d.enviadaAnaliseEm))`; senão, como hoje.
  - `SecaoConferencia`: `{podeGerarDossie(d) && <BotaoDossie codigo={codigo} />}`.
  - `SecaoAnalise`: o mesmo botão, lendo `status`/`conferidaEm`/`enviadaAnaliseEm` da devolução.
- [ ] **Passo 4:** em `carregar.int.test.ts`, um caso com `devolucaoV2Teste` enviada para análise: `carregarDossie` traz `status: 'AGUARDANDO_ANALISE'` e `enviadaAnaliseEm` preenchido. Rodar `npx vitest run src/modules/dossie` e `npm run test:int -- src/modules/dossie`: passam.
- [ ] **Passo 5:** commit `feat(dossie): libera o dossiê a partir do envio para análise (extra)`.

### Tarefa 2: "quem enviou" nos cartões da análise

**Arquivos:**
- Modificar:
  - `src/modules/analise/consultas.ts` (`CartaoAnalise` + select);
  - `src/modules/analise/consultas-retiradas.ts` (`CartaoAnaliseRetirada` + select).
- Testes: `src/modules/analise/consultas.int.test.ts`, `src/modules/analise/consultas-retiradas.int.test.ts`.

**Interfaces:**
- Produz: os dois tipos de cartão ganham `enviadaPorId: string | null` e `enviadaPorNome: string | null` (`enviada_analise_por` → `usuarios.nome`, por `leftJoin` com alias, como os outros nomes do arquivo). `CartaoFilaAnalise` herda os campos.

- [ ] **Passo 1: testes que falham.** Nos dois `.int.test.ts`, depois de `enviarParaAnalise` pelo operador de teste: `fila.paraDecidir[0].enviadaPorId === operador.id` e `enviadaPorNome === operador.nome`.
- [ ] **Passo 2:** `npm run test:int -- src/modules/analise` → falha.
- [ ] **Passo 3:** acrescentar os campos nos selects. Nada mais muda: a ordem e os filtros continuam iguais.
- [ ] **Passo 4:** `npm run test:int -- src/modules/analise` e `npx tsc --noEmit` passam.
- [ ] **Passo 5:** commit `feat(analise): cartão da fila mostra quem enviou para análise (extra)`.

### Tarefa 3: regras puras do Operador

**Arquivos:**
- Criar `src/modules/operador/dominio.ts`; teste `src/modules/operador/dominio.test.ts`.

**Interfaces:**
- Produz:
  - `type Periodo = 'hoje' | '7d' | '30d'`;
  - `lerPeriodo(texto: string): Periodo` (valor inválido → `'hoje'`);
  - `intervaloDoPeriodo(p: Periodo, agora: Date): { de: Date; ate: Date }`: `de` = 00:00 de SP do dia de hoje (hoje), de 6 dias atrás (7d) ou de 29 dias atrás (30d); `ate` = `agora`;
  - `inicioDoDiaSP(agora: Date): Date`;
  - `mediaMinutos(duracoesMs: number[]): number | null` (arredonda para minuto inteiro; vazio → `null`);
  - `type NumerosOperador = { operadorId: string; nome: string; enviadas: number; guardadas: number; minutosMedioConferencia: number | null }`;
  - `ordenarNumeros(n: NumerosOperador[]): NumerosOperador[]` (mais enviadas primeiro; empate pelo nome).

- [ ] **Passo 1: testes que falham.**
  - `inicioDoDiaSP(new Date('2026-12-11T02:30:00Z'))` = `2026-12-10T03:00:00Z`;
  - `inicioDoDiaSP(new Date('2026-12-11T15:00:00Z'))` = `2026-12-11T03:00:00Z`;
  - `intervaloDoPeriodo('7d', new Date('2026-12-11T15:00:00Z')).de` = `2026-12-05T03:00:00Z`;
  - `lerPeriodo('xyz')` = `'hoje'`;
  - `mediaMinutos([])` = `null`;
  - `mediaMinutos([6*60000, 9*60000])` = `8` (7,5 arredonda para cima);
  - `ordenarNumeros` ordena por enviadas desc e depois pelo nome.
- [ ] **Passo 2:** `npx vitest run src/modules/operador/dominio.test.ts` → falha.
- [ ] **Passo 3:** implementar. Sem imports com "@/", para os testes de unidade rodarem sem banco, como em `planilha/dominio.ts`.
- [ ] **Passo 4:** os testes passam.
- [ ] **Passo 5:** commit `feat(operador): regras de período e números do dia (extra)`.

### Tarefa 4: consultas do Operador

**Arquivos:**
- Criar `src/modules/operador/consultas.ts`; teste `src/modules/operador/consultas.int.test.ts`.
- Modificar `src/modules/empresas/escopo.manifesto.ts` (entradas novas, `frente: 'E'`) e `src/modules/empresas/vazamento.int.test.ts` se ele precisar de dados novos (operador com trabalho nas duas empresas).

**Interfaces:**
- Consome: `inicioDoDiaSP`, `mediaMinutos`, `ordenarNumeros`, `NumerosOperador` (Tarefa 3).
- Produz:
  - `type ItemAgora`:
    ```ts
    | { tipo: 'DEVOLUCAO'; id: string; codigo: string; produto: string | null; operadorId: string | null; operadorNome: string | null;
        desde: Date | null; unidades: number; bipadas: number; fotos: number; correcaoPedida: boolean }
    | { tipo: 'RETIRADA'; id: string; codigo: string; operadorId: string | null; operadorNome: string | null;
        desde: Date | null; itens: number; quantidade: number }
    ```
  - `emAndamento(db: DbOuTx, escopo: Escopo): Promise<ItemAgora[]>`:
    - devoluções `EM_CONFERENCIA` (operador = `conferenteId`, desde = `conferenciaIniciadaEm`, `bipadas` = unidades com `ean_lido` não nulo, `fotos` = tipos distintos `PRONTA` de `FOTOS_DO_PACOTE_V2` com `item_id` nulo, `correcaoPedida` = `correcao_pedida_em` não nulo e `conferente_id` nulo);
    - retiradas `ABERTA` (operador = `recebidaPor`, desde = `recebidaEm`, `itens` = linhas, `quantidade` = soma);
    - ordem: mais antigo primeiro.
  - `type LinhaFeito = { tipo: 'DEVOLUCAO' | 'RETIRADA'; id: string; codigo: string; operadorId: string | null; operadorNome: string | null; em: Date; bom: number; problema: number }`.
  - `feitoNoPeriodo(db, escopo, f: { de: Date; ate: Date; operadorId?: string | null; pagina: number }): Promise<{ linhas: LinhaFeito[]; total: number }>`, 30 por página, mais recente primeiro:
    - devoluções com `guardada_em` no período (operador `guardada_por`);
    - devoluções sem `guardada_em` com `conferida_em` no período (operador `conferente_id`);
    - retiradas com `guardada_em` no período (operador `guardada_por`) ou, sem ele, `situacao = 'CONFERIDA'` com `concluida_em` no período (operador `recebida_por`);
    - `bom`/`problema` = unidades/itens por destino.
  - `numerosDoDia(db, escopo, agora: Date): Promise<NumerosOperador[]>`, desde `inicioDoDiaSP(agora)`:
    - `enviadas` = devoluções + retiradas com `enviada_analise_em` ≥ início, por `enviada_analise_por`;
    - `guardadas` = devoluções + retiradas com `guardada_em` ≥ início, por `guardada_por`;
    - `minutosMedioConferencia` = `mediaMinutos` de `enviada_analise_em − conferencia_iniciada_em` das devoluções enviadas hoje (ambas não nulas).

    Devolve via `ordenarNumeros`.
  - `operadoresRecentes(db, escopo, agora: Date): Promise<{ id: string; nome: string }[]>`: ids distintos dos últimos 30 dias em `enviada_analise_por`, `guardada_por`, `conferente_id` e `recebida_por` (retiradas), ordenados pelo nome.
  - `idsDoOperadorNoEscopo(db, escopo, agora: Date): Promise<string[]>`: os ids de devolução/retirada que entram em `numerosDoDia` e `operadoresRecentes`. É usada só pelo manifesto.

- [ ] **Passo 1: testes que falham** (`consultas.int.test.ts`, empresas A e B das fábricas, `devolucaoV2Teste`, `fotosV2Teste`, fábricas de retirada):
  - `emAndamento` traz a devolução em conferência do operador X com `bipadas`/`fotos` certos;
  - traz a devolvida para correção com `correcaoPedida: true` e `operadorId: null`;
  - traz a retirada aberta com a soma das quantidades;
  - não traz nada da empresa B.
  - `feitoNoPeriodo`:
    - a devolução guardada hoje entra em Hoje com `bom`/`problema` certos;
    - a guardada há 10 dias só entra em 30d;
    - com `operadorId` de Y, a de X some;
    - a do fluxo antigo (`conferidaEm` sem `guardadaEm`) entra.
  - `numerosDoDia`: X enviou 2 e guardou 1 hoje → `{ enviadas: 2, guardadas: 1 }`; um envio de ontem às 23:50 SP não conta.
  - `operadoresRecentes`: X e Y, sem quem só trabalhou na empresa B.
- [ ] **Passo 2:** `npm run test:int -- src/modules/operador` → falha.
- [ ] **Passo 3:** implementar com os helpers de escopo (SQL à mão com `sqlDevolucaoNoEscopo`/`sqlRetiradaNoEscopo` quando usar `union`). Registrar `emAndamento`, `feitoNoPeriodo` (período de 30 dias) e `idsDoOperadorNoEscopo` no manifesto, cada `ids` devolvendo os ids que a função enxerga.
- [ ] **Passo 4:** `npm run test:int -- src/modules/operador src/modules/empresas` e `npx vitest run src/modules/empresas` (arquitetura) passam.
- [ ] **Passo 5:** commit `feat(operador): consultas da aba Operador pelo escopo da empresa (extra)`.

### Tarefa 5: atualização sozinha

**Arquivos:**
- Criar `src/components/operador/AtualizarSozinho.tsx` ("use client"); teste `src/components/operador/AtualizarSozinho.test.tsx`.

**Interfaces:**
- Produz: `AtualizarSozinho({ geradoEm, intervaloMs = 20000 }: { geradoEm: string; intervaloMs?: number })`. Mostra "atualizado há N s" (até 59 s; depois "há N min") e chama `router.refresh()`:
  - a cada `intervaloMs`, só com `document.visibilityState === 'visible'` e sem `input`/`select`/`textarea` focado;
  - também ao voltar a aba para visível.

- [ ] **Passo 1: testes que falham** (timers falsos, `next/navigation` simulado):
  - depois de 20 s visível → `refresh` chamado 1 vez;
  - com `visibilityState = 'hidden'` → não chama;
  - com um `<input>` focado → não chama;
  - evento `visibilitychange` para visível → chama;
  - o texto muda de "atualizado há 0 s" para "atualizado há 5 s".
- [ ] **Passo 2:** `npx vitest run src/components/operador` → falha.
- [ ] **Passo 3:** implementar. Seguir o padrão de `src/components/chat/ConversaInterna.tsx:175-185`. Limpar intervalo e ouvinte no desmontar.
- [ ] **Passo 4:** os testes passam.
- [ ] **Passo 5:** commit `feat(operador): tela se atualiza sozinha (extra)`.

### Tarefa 6: a tela `/operador`, o menu e o e2e

**Arquivos:**
- Criar:
  - `src/app/(app)/operador/page.tsx`;
  - `src/components/operador/SecoesOperador.tsx` (cartões das seções; pode ser dividido em mais arquivos);
  - `tests/e2e/operador.spec.ts`.
- Modificar:
  - `src/modules/auth/permissoes.ts` (`ABAS`: `{ rotulo: 'Operador', href: '/operador', acao: 'analisar_devolucoes' }` logo depois de Fluxo);
  - `src/components/NavAbas.tsx` (`ICONES['/operador']`, ícone de pessoa em traço 24×24; `ROTULO_CURTO['/operador'] = 'Operador'`);
  - `src/app/(app)/fluxo/page.tsx` (`ACOES_FLUXO`: `{ permissao: 'analisar_devolucoes', href: '/operador', quando: 'Acompanhar o operador', rotulo: 'Operador', icone: <um ícone que já existe em MenuAcoesFluxo, ex. 'historico'> }`);
  - `src/modules/auth/permissoes.test.ts`, `src/components/NavAbas.test.tsx`, `src/components/MenuAcoesFluxo.test.tsx` se listarem as abas.

**Interfaces:**
- Consome:
  - `filaDeAnalise`, `filaDeAnaliseRetiradas`, `juntarFilasDeAnalise` (com `enviadaPorId`/`enviadaPorNome`, Tarefa 2);
  - `emAndamento`, `feitoNoPeriodo`, `numerosDoDia`, `operadoresRecentes` (Tarefa 4);
  - `lerPeriodo`, `intervaloDoPeriodo` (Tarefa 3);
  - `AtualizarSozinho` (Tarefa 5);
  - `podeGerarDossie`, `BotaoDossie` (Tarefa 1);
  - `caixaDeEntrada(db, escopo, { aba: 'ABERTAS', pagina: 1 })` (primeiras 10 linhas).
- Parâmetros da URL: `empresa`, `operador` (id), `periodo` (`hoje|7d|30d`), `pagina` (do Feito).

- [ ] **Passo 1: e2e que falha** (`tests/e2e/operador.spec.ts`, projetos `computador` e `celular`; dados com `comBanco`, como em `historico.spec.ts`):
  - o Gestor abre `/operador?empresa=…` e vê os títulos "Hoje", "Decidir", "Agora", "Esperando o operador", "Feito", "Conversas sem resposta";
  - uma devolução enviada para análise aparece em Decidir com o nome do operador e o link "Decidir" para `/fluxo/analise?codigo=DEV-…`;
  - o botão "Baixar dossiê de provas (PDF)" nesse cartão responde 200 com `application/pdf`;
  - a decidida e editada depois aparece em "Revisar"; a decidida sem edição, em "Esperando o operador";
  - filtrar `?operador=<Y>` esconde a devolução de X;
  - `semRolagemLateral(page)`;
  - o Operador que abre `/operador` vai para `/bancada`; o Fiscal recebe 404;
  - a aba "Operador" aparece no menu do Gestor e não aparece no do Operador nem no do Fiscal;
  - atualização: ao criar uma devolução em conferência pelo banco, depois de esperar ~21 s a seção Agora mostra o código novo, sem recarregar a página (`test.slow()`).
- [ ] **Passo 2:** `npx playwright test tests/e2e/operador.spec.ts` → falha.
- [ ] **Passo 3: página.**
  - `exigirOuBancada('analisar_devolucoes')`, `obterEscopo`, consultas em `Promise.all`.
  - Filtros (operador, período) por `<form method="get">`, como no Histórico.
  - Ordem: topo (título, `AtualizarSozinho`, filtros), Hoje, atalhos com números (âncoras `#decidir`, `#agora`, `#esperando`, `#feito`, `#conversas`) e as seções.
  - Decidir = `paraDecidir` + sub-lista "Revisar" (`revisar`); o número é a soma.
  - Esperando = `aguardandoGuardar`, com selo "Atrasada" quando `guardaVencida`.
  - O filtro de operador vale em Decidir, Revisar e Esperando por `enviadaPorId`; em Agora por `operadorId`, e a sem dono some com o filtro; Feito e Hoje pela consulta.
  - Retirada: link para `/fluxo/retiradas-full/<codigo>`; devolução: `/fluxo/devolucoes/<codigo>`; Decidir: `/fluxo/analise?codigo=<codigo>&empresa=<id>`.
  - Conversas: até 10 linhas, link para `/fluxo/mensagens?conversa=<id>`.
  - Seção vazia mostra a frase do estilo `VAZIO` (ex.: "Nada esperando a sua decisão.").
- [ ] **Passo 4:**
  - `npx playwright test tests/e2e/operador.spec.ts` passa;
  - `npm run test:e2e:v2r -- tests/e2e/operador.spec.ts` passa;
  - `npx vitest run src/modules/auth src/components` passa;
  - `npm run lint` e `npx tsc --noEmit` limpos.
- [ ] **Passo 5:** commit `feat(operador): aba Operador do Gestor (extra)`.

### Tarefa 7: bateria e andamento

**Arquivos:**
- Modificar `docs/superpowers/andamento.md` (seção "Onde paramos": aba Operador e dossiê na análise prontos no ramo `aba-operador`, fora do `main` e da VPS; como testar).
- Modificar `docs/operacao/guia-de-uso.html` (parágrafo curto da aba Operador e do dossiê na análise).

- [ ] **Passo 1:** rodar `npm test`, `npm run test:int`, `npm run test:e2e:v2r`, `npm run lint` e `npx tsc --noEmit`. Anotar os números no andamento. Falha fora destas tarefas: anotar, não corrigir.
- [ ] **Passo 2:** commit `docs: andamento e guia da aba Operador (extra)` e `git push -u origin aba-operador`.
