# Aba Operador (extra) e dossiê na análise (extra)

Data: 11/12/2026. Pedido do Nathan (Gestor), aprovado nesta data (opção A e o desenho abaixo).

## Por quê
Nas palavras dele: "tem que ter uma aba ou alguma coisa escrito operador e lá eu consigo ver os processos todos, tudo que ele está fazendo em tempo real, tudo que já foi feito, decisões que eu tenho que tomar em relação ao estoque bom ou ruim … pois se ficar tudo junto do jeito que está vai ficar confuso".

Hoje o trabalho do Operador está espalhado:
- a Análise (`/fluxo/analise`);
- o Histórico (`/fluxo/historico`), que só filtra por quem DECIDIU, não por operador;
- as Conversas (`/fluxo/mensagens`);
- os Alertas;
- as Retiradas do Full.

Nenhuma lista se atualiza sozinha. E o dossiê de provas só sai depois do "Guardei" (`conferidaEm`), tarde demais para contestar no ML.

## Objetivos
1. Uma tela só, **Operador**, para o Gestor, com:
   - **Hoje:** números do dia por operador.
   - **Decidir:** o que espera o Gestor.
   - **Agora:** o que está em andamento com cada operador.
   - **Esperando o operador:** decidido, falta guardar.
   - **Feito:** o histórico por operador e período.
   - **Conversas sem resposta.**
2. A tela se atualiza sozinha.
3. O dossiê de provas pode ser baixado assim que a conferência é enviada para análise.

## Não objetivos
- Nenhuma regra de negócio nova. A decisão Bom/Problema, o pedir correção, o guardar e as conversas continuam nas ações que já existem.
- Não mexe na Planilha nem no restante do `/fluxo/page.tsx`. Outra sessão está mudando a Planilha (tirar o Quadro, o Total "em aberto", os cartões Finalizadas e Canceladas e a frase da Retirada do Full). Daqui, só um card a mais no `ACOES_FLUXO`.
- Não conta bipe por bipe: o sistema não guarda bipes como eventos. "Bipadas" = unidades com `eanLido` preenchido; na retirada, a soma de `quantidade`.
- Não esconde menus antigos. Depois o Nathan diz quais.

## Anti-objetivos
- Mostrar dado de outra empresa. Tudo respeita o escopo (E34), e as funções novas entram no manifesto de escopo e no teste de vazamento.
- Duplicar a regra da decisão. A tela leva ao painel de análise que já existe.
- Criar uma tela que só funciona no computador. Celular primeiro (390×844, sem rolagem lateral, cartões, alvos ≥ 44 px).

## Abordagens consideradas
- **A (escolhida pelo Nathan):** tela nova só do Gestor, que junta as partes e reaproveita consultas e ações. Menos risco: não muda as telas que todos usam.
- B: transformar o `/fluxo` nesse painel. Mexe na tela mais usada, que está sendo mudada por outra sessão agora.
- C: só um filtro por operador nas telas existentes. Continua espalhado, que é o problema.

## Desenho

### Endereço, acesso e menu
- Rota `/operador` (fora de `/fluxo`). O `NavAbas` marca a aba ativa com `startsWith(href + '/')`; com `/fluxo/operador` as abas Fluxo e Operador ficariam ativas juntas.
- Acesso: `exigirOuBancada('analisar_devolucoes')`. O Gestor entra, o Operador vai para a Bancada e o Fiscal recebe 404. Pedido: "só o Gestor".
- Aba nova em `ABAS` (`src/modules/auth/permissoes.ts`): `{ rotulo: 'Operador', href: '/operador', acao: 'analisar_devolucoes' }`, logo depois de Fluxo. Precisa de ícone em `ICONES` e de rótulo curto em `ROTULO_CURTO` (`NavAbas.tsx`). No celular a barra do Gestor passa a 6 itens: conferir que cabe em 390 px.
- Card no `ACOES_FLUXO` (`fluxo/page.tsx`): "Operador · Acompanhar o operador", permissão `analisar_devolucoes`.
- Seletor de empresa igual ao das outras telas (`obterEscopo(usuario, params.empresa)`).

### Layout
O topo mostra o título "Operador", "atualizado há N s" e os filtros Empresa e Operador (Todos ou um operador).

1. **Hoje**, por operador: conferências enviadas para análise, guardadas e tempo médio da conferência. Uma linha por operador com algo hoje (dia de America/Sao_Paulo). Com filtro de operador, só a dele.
2. Atalhos com o número de cada seção (âncoras): Decidir (N), Agora (N), Esperando (N), Feito, Conversas (N).
3. **Decidir**: o "Para decidir" de `filaDeAnalise` + `filaDeAnaliseRetiradas` (via `juntarFilasDeAnalise`), na ordem que a Análise já usa (urgente do ML primeiro, depois as mais antigas; chamada minha: o desenho dizia "mais antigas primeiro", mas tirar a urgência piora a tela). Logo abaixo, a sub-lista **Revisar** (`revisar` da mesma fila: decididas que o operador editou depois, `editadaAposDecisaoEm`), que também espera o Gestor e entra no número Decidir (N) (chamada minha). O cartão mostra código, tipo (devolução ou retirada), produto, unidades, quem enviou e há quanto tempo, e o número de fotos prontas. O botão "Decidir" leva ao painel de análise que já existe (`/fluxo/analise?codigo=…`, mesma empresa). Na devolução, mostra também o botão do dossiê.
   - (Chamada minha.) O desenho falava em botões Bom/Problema no cartão. A decisão é por unidade (`FormularioDecisao`, com motivos e observação), e repetir isso no cartão duplicaria a regra. Por isso o cartão leva ao painel.
4. **Agora**:
   - Devoluções em `EM_CONFERENCIA` com `conferenteId`: operador, "desde" `conferenciaIniciadaEm`, unidades bipadas/total e fotos (tipos distintos prontos, como em `fotosPorDevolucao`).
   - Devoluções em `EM_CONFERENCIA` sem dono (correção pedida, ninguém pegou ainda): selo "Devolvida para correção".
   - Retiradas `ABERTA`: quem abriu (`recebidaPor`), desde `recebidaEm`, itens e soma das quantidades.
5. **Esperando o operador**: devoluções e retiradas em `AGUARDANDO_GUARDAR` que NÃO estão no Revisar, com quem decidiu, há quanto tempo (`analisadaEm`) e o selo "Atrasada" quando `guardaVencida(analisadaEm, agora)`. O filtro de operador usa quem enviou para análise (`enviadaAnalisePor`).
6. **Feito**: período Hoje / 7 dias / 30 dias (padrão Hoje).
   - Devoluções com `guardadaEm` no período (operador = `guardadaPor`).
   - Devoluções do fluxo antigo (sem `guardadaEm`) com `conferidaEm` no período (operador = `conferenteId`): o fluxo novo ligou em 04/12 e ainda há devoluções antigas terminando (chamada minha).
   - Retiradas guardadas (`guardadaEm`) ou conferidas no fluxo antigo (`concluidaEm`), com operador = `guardadaPor` ou `recebidaPor`.
   - O cartão mostra código, tipo, destino resumido (N Bom / N Problema) e hora; tocar abre o detalhe. Paginação simples, 30 por página.
7. **Conversas sem resposta**: `caixaDeEntrada(db, escopo, { aba: 'ABERTAS' })`, até 10, com o trecho da última mensagem e o link para `/fluxo/mensagens?conversa=…`.

### Quem conta como operador (chamada minha)
- "Operador" = quem fez trabalho de operador (conferir, enviar para análise, guardar, abrir/conferir retirada), seja qual for o perfil. O Gestor também pode fazer isso (`operar_devolucoes`); quando faz, aparece com o nome dele nas linhas de Hoje e Feito.
- A lista do filtro Operador = pessoas que aparecem como autoras nas colunas abaixo nos últimos 30 dias, na empresa escolhida, por nome.
- Coluna do filtro em cada seção:
  - Decidir e Revisar: `enviadaAnalisePor` (a fila de análise ganha esse campo e o nome);
  - Agora: `conferenteId`; na retirada aberta, `recebidaPor`. Devolução sem dono (correção pedida) aparece em "Todos" e some ao filtrar;
  - Esperando: `enviadaAnalisePor`;
  - Feito e Hoje: como descrito em cada um.

### Números do dia
Saem das colunas, sem `eventos_historico`, que não tem `empresa_id` e está no detector de arquitetura:
- **enviadas:** devoluções e retiradas com `enviadaAnaliseEm` hoje, por `enviadaAnalisePor`. Se uma devolução foi reenviada depois de correção, conta a última vez (limite aceito).
- **guardadas:** `guardadaEm` hoje, por `guardadaPor`.
- **tempo médio da conferência:** média de `enviadaAnaliseEm − conferenciaIniciadaEm` das devoluções enviadas hoje pelo operador. Só devoluções: a retirada não tem início de conferência.

### Atualização automática
Componente cliente `AtualizarSozinho`:
- chama `router.refresh()` a cada 20 s só com a aba visível (`visibilitychange`, como em `ConversaInterna`) e de novo ao voltar à aba;
- mostra "atualizado há N s" pela hora do servidor, que vem como prop;
- não atualiza enquanto o foco está num campo de filtro.

### Dossiê na análise
- `gerar.ts:45` hoje recusa sem `conferidaEm`. Passa a aceitar também quando a devolução já foi enviada para análise: `enviadaAnaliseEm` preenchido e status `AGUARDANDO_ANALISE`, `AGUARDANDO_GUARDAR`, `AGUARDANDO_NF` ou `CONCLUIDA`.
  - Em `EM_CONFERENCIA` (inclusive depois de correção pedida) continua recusando: as fotos podem estar sendo trocadas.
  - O fluxo antigo não muda (`conferidaEm`).
- Regra numa função pura em `src/modules/dossie/dominio.ts` (ex.: `podeGerarDossie`), usada pela geração e pelos botões.
- `carregarDossie` passa a trazer `status` e `enviadaAnaliseEm`. No PDF, o campo "Fim da conferência" (`pdf.ts:407`), sem `conferidaEm`, mostra a data de `enviadaAnaliseEm` com o rótulo "Enviada para análise".
- Onde o botão aparece:
  - `SecaoConferencia` (gate trocado pela função);
  - `SecaoAnalise` (painel de decisão);
  - cartões do Decidir.
- A mensagem `MENSAGEM_CONFERENCIA_PENDENTE` passa a falar "antes de enviar para análise".

## Restrições
- Next.js deste repositório: ler o guia em `node_modules/next/dist/docs/` antes de escrever código (AGENTS.md).
- Toda função nova que lê devoluções, retiradas, evidências, itens ou conversas:
  - usa os helpers de escopo (`devolucaoNoEscopo`, `retiradaNoEscopo` ou `sql…NoEscopo`);
  - entra em `FUNCOES_ESCOPADAS` (`escopo.manifesto.ts`);
  - tem caso no `vazamento.int.test.ts`.
- Português do Brasil e "(extra)" nos comentários.
- TDD:
  - unidade para as funções puras (`podeGerarDossie`, montagem dos números e agrupamentos);
  - integração para as consultas (escopo e operador);
  - e2e `computador` + `celular`:
    - o Gestor vê as seções;
    - o Operador vai para a Bancada e o Fiscal recebe 404;
    - nenhuma rolagem lateral;
    - o dossiê baixa em `AGUARDANDO_ANALISE`;
    - a página se atualiza sozinha.

  O e2e roda também no modo `test:e2e:v2r`, o fluxo novo.
- Ramo `aba-operador`. Não publicar sem o ok do Nathan.

## Fica para o construtor
- Os nomes das funções de consulta e onde ficam (sugestão: `src/modules/operador/`).
- O ícone da aba.
- Como reaproveitar os cartões que já existem (`CartaoDevolucao` e os cartões da análise) sem mudar o visual deles.
