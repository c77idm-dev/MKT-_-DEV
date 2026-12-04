# E35 (extra): Retirada do Full no mesmo processo da devolução. Contrato e plano de execução

Escrito em 04/12/2026 pelo arquiteto da E35. Só contrato e plano: nada de código de produção, nada de migração escrita (a migração está **especificada** aqui; quem a escreve é a Frente 0). Branch `e35-retirada-processo`, saída do `main` em `701daf3` (E34 + E36 no ar, fluxo novo das devoluções ligado na VPS com `FLUXO_DAS_NOVAS=2`). Worktree `C:/Users/JEFFERSON LIMA/devolucoes-wt/e35`.

A spec `specs/2026-11-11-gestao-devolucoes-design.md` é vinculante; a Retirada do Full já é extra (melhoria 3, `specs/2026-11-16-retirada-full-design.md`; E27, E29, E30, E34). Tudo o que vai além da frase do usuário abaixo leva **"(extra)"**. Telas em pt-BR, celular primeiro (390×844). O formato segue o contrato da E34 (`plans/2026-12-03-e34-contrato.md`), cujas regras R1 a R11 continuam valendo para a devolução e servem de modelo aqui.

**Antes de escrever código Next:** esta é a Next.js 16.4.6 (App Router), diferente do que o modelo conhece. Ler o guia certo em `node_modules/next/dist/docs/` (por exemplo `searchParams`/`params` são `Promise`, `cookies()` é assíncrono). React 19, Drizzle 0.45 + postgres.js, zod 4, pg-boss, Vitest, Playwright (`computador` e `celular`).

## Decisão do usuário (03/12, confirmada em 04/12 com "SIM")

> "E35: Retirada do Full no mesmo processo da devolução: 12 fotos POR ITEM, Gestor decide, Guardei com foto no mesmo dia, chat e histórico."

Literal: (1) a retirada segue o **mesmo processo** da devolução do fluxo 2 (E34); (2) **12 fotos por item**; (3) **o Gestor decide** (Estoque Bom ou Estoque Problema); (4) **"Guardei" com foto, no mesmo dia** da decisão; (5) **chat** na retirada; (6) **histórico** (linha do tempo e página Histórico). Hoje (E30/E34) o Operador decide Bom/Problema por item sozinho, com uma foto opcional por item e a foto da etiqueta obrigatória, sem análise do Gestor e sem chat (era a pendência "chat na Retirada do Full", §13 da E34).

Tudo o mais abaixo é recomendação do arquiteto, espelhando a devolução do fluxo 2. O que não está na frase vai marcado **(extra)**. O que precisa mesmo do usuário está na §15, cada pergunta com a resposta padrão para o trabalho seguir.

## Decisões de desenho (resumo; o detalhe está nas seções)

| # | Ponto | Decisão | Marca |
|---|---|---|---|
| D1 | O que é "item" | A **linha** da retirada (`itens_retirada_full`: um produto, ou um EAN sem cadastro, com quantidade). 12 fotos por linha, não por unidade física. Para fotografar à parte uma unidade diferente (avariada), o Operador **separa** a linha (o "Dividir" da E30, agora sem destino) e a linha nova ganha as suas 12. | literal ("por item"); separar = (extra, já era E30) |
| D2 | Quais 12 fotos | **As mesmas 12 da devolução v2**, mesmos tipos e rótulos (`PROD_FRENTE`…`PROD_DEFEITO`, `ETIQ_1..3`, `CODIGO_BARRAS`), mesma grade (`GradeFotos12`), agora com `item_retirada_id`. "Defeito" dispensável com **"Sem defeito"** por item, como a R9-5 da E34. Na retirada, "Etiqueta" = a etiqueta do produto (a do Full/ML colada na peça); o texto de ajuda diz isso. | literal (12); "Sem defeito" (extra, espelho da E34) |
| D3 | Foto da etiqueta da retirada | **Fica**, por retirada, o mesmo tipo `FOTO_1_ETIQUETA` (a etiqueta do saco do armazém, "Ret. ID …"), obrigatória para enviar ao Gestor (hoje é para concluir). Não conta nas 12. Pode ser refeita depois do envio. | (extra, mantém o que existe) |
| D4 | Foto opcional do item (`FOTO_3_PRODUTO`) | Só no fluxo antigo. No novo, as 12 a substituem. Sem `EXTRA` e sem Vídeo de Prova na retirada (como hoje). | (extra) |
| D5 | Quem decide e como | **O Gestor**, por item: um toque "Todos para o Estoque Bom" (ou Problema, com motivo) e "Ajustar por item", observação geral até 500. Espelha "pacote + ajuste por unidade". Problema exige motivo de `MOTIVOS_PROBLEMA_RETIRADA` (os da devolução, sem "Ausente"). | literal (Gestor decide); forma = (extra, espelho) |
| D6 | "Guardei" | **Um por retirada**, com **uma foto** `GUARDADO` (o mesmo tipo da E34, por retirada), em `AGUARDANDO_GUARDAR`. Passou do dia da decisão (fuso de São Paulo): cartão **vermelho** para Operador e Gestor e alerta "Decidida e não guardada no dia" (mesma regra `guardaVencida`, sem coluna nova). Não bloqueia guardar depois. | literal (Guardei com foto no mesmo dia); vermelho + alerta = espelho da R11-b |
| D7 | Estados | `situacao_retirada_full` ganha `AGUARDANDO_ANALISE` ("Aguardando análise do Gestor") e `AGUARDANDO_GUARDAR` ("Aguardando guardar"): `ABERTA → AGUARDANDO_ANALISE → AGUARDANDO_GUARDAR → CONFERIDA`. "Conferida" passa a significar "guardada". | (extra, espelho dos status da E34) |
| D8 | "Problema" na retirada | O que a E30 já faz, só que decidido pelo Gestor e efetivado no "Guardei": o item vai para a lista **"Estoque Problema das retiradas"** (`/fluxo/retiradas-full/problema`), **não** entra em lote, NF nem na planilha "Volta ao armazém". O Bom entra na planilha **no "Guardei"** (`entrou_na_planilha_em`), como na devolução. Nenhum alerta novo para o Problema. O Gestor continua trocando o destino na Conferida (Corrigir, E30). | (extra, já decidido na E30) |
| D9 | Pedir correção | O Gestor pode **devolver a retirada ao Operador** com motivo e as fotos recusadas (`AGUARDANDO_ANALISE → ABERTA`), como o `pedirCorrecao` da E34 (R9-1). Sem isso, foto ruim trava a retirada. | (extra, espelho) |
| D10 | Edição depois do envio | **Só fotos** (refazer qualquer uma das 12 de um item e a da etiqueta) em `AGUARDANDO_ANALISE` e `AGUARDANDO_GUARDAR`, por qualquer Operador da empresa, com `dados_versao` e "Revisar" do Gestor (`editada_apos_decisao_em`), como a E34. **Itens e quantidades congelam no envio**: para mudar, o Gestor pede correção ou reabre. | (extra; mais simples que a devolução, que edita dados) |
| D11 | Onde o Gestor vê | `/fluxo/analise`: as retiradas entram nas mesmas listas ("Para decidir", "Revisar", "Aguardando guardar"), com o selo **"Retirada do Full"**; o painel da retirada escolhida (`?codigo=RF-…`) mostra a etiqueta, as 12 fotos de cada item, a decisão. O atalho "Para decidir (N)" da planilha soma as retiradas. `/fluxo/historico` ganha as retiradas decididas. No detalhe `/fluxo/retiradas-full/[codigo]`: análise, linha do tempo, chat e Corrigir. | (extra, espelho) |
| D12 | Onde o Operador vê | Bancada: a retirada **Aberta** continua no bloco "Retirada do Full aberta" (com o motivo da correção, se houver); a enviada entra em **"Aguardando o Gestor"** e a decidida em **"Para guardar"**, com o selo "Retirada do Full" e o código RF (o pedido da E29 era não confundir: o selo e o código separam à vista). A contagem da aba da empresa soma "Para guardar" das retiradas. | (extra, espelho) |
| D13 | Chat | Uma conversa por retirada, mesmas regras da E34 (§5, R7): Operador e Gestor escrevem, Fiscal só lê, foto opcional, "visto" por lado, resolver/reabrir, caixa `/fluxo/mensagens` com devoluções e retiradas juntas (selo "Retirada do Full"). Tabelas novas `conversas_retirada` e `mensagens_retirada` (não mexe nas tabelas vivas do chat). | literal (chat) |
| D14 | Histórico | Eventos novos com o prefixo `retirada_full_` (regra da melhoria 3), linha do tempo da retirada com as visões Operador/Gestor (mesma lista branca), e a retirada no Histórico do Gestor com Data da decisão, Decisão, Decidiu, Guardou, Tempo até decidir. | literal (histórico) |
| D15 | Retiradas que já existem | Coluna `retiradas_full.fluxo_versao`: as existentes ficam **1** e terminam no fluxo antigo (Aberta: o Operador decide e conclui como hoje; Conferida: só leitura). Nada é migrado à força. | (extra, espelho do `fluxo_versao` da E34) |
| D16 | Chave | **Chave nova e separada `FLUXO_DAS_RETIRADAS`** (só o texto "2" liga), lida como a `FLUXO_DAS_NOVAS`. Sem a linha: as retiradas novas nascem no fluxo antigo. Publica desligada, liga depois da bateria e do teste do usuário, sem nova imagem. Não reaproveita `FLUXO_DAS_NOVAS` porque ela já está em 2 na VPS: ligaria a E35 no deploy, sem teste, e a volta da retirada desligaria também a devolução. | (extra) |
| D17 | Permissões | Nenhuma ação nova. `operar_devolucoes` (Operador, Gestor) bipa, fotografa, envia, guarda; `analisar_devolucoes` (Gestor) decide, pede correção, confirma; `conversar_devolucoes` escreve no chat; `resolver_conversa` (Gestor); `acompanhar`/`ver_listas` leem. **E36:** `mostraOperacao(perfil)` esconde do Gestor bipar, fotografar e "Guardei" (ele vê só leitura, análise, chat e Corrigir). **Fiscal:** só leitura em tudo (análise, linha do tempo, chat). | espelho |
| D18 | Escopo por empresa | Toda lista/contagem nova recebe `Escopo` (`retiradaNoEscopo`); toda ação por id usa `exigirAcessoRetirada` **dentro da trava** (fecha a lacuna de hoje: `retiradas.ts` está "A_MIGRAR" no manifesto e o upload da retirada não confere a empresa). Fora do acesso: "Retirada não encontrada." idêntico ao inexistente. | (extra, correção da E34) |
| D19 | Retirada só com etiquetas amarelas | Sem item bipado e com pelo menos uma "Dar chegada nesta devolução" (E27): nada a analisar nem a guardar; o Operador **conclui direto** ("Concluir retirada"), nos dois fluxos, como hoje. | (extra, mantém a E27) |
| D20 | Retenção das fotos | As fotos das retiradas do fluxo novo entram no mesmo prazo de guarda das devoluções (`configuracoes.meses_retencao_midia`, R11-c da E34) e na estimativa de espaço. Hoje as da retirada ficam fora ("fica para depois, se o volume pedir"): com 12 por item, o volume pede. | (extra; pergunta 4) |

## Regras obrigatórias (valem sobre o texto das seções; em conflito, vencem)

### R1. Migração única `0027_retirada_processo` e numeração
- O journal termina em `0026_chat` (idx 26). A E35 usa **uma** migração, a **0027** (o número que a E34 reservou para "ajustes" e não usou). A **0028 continua reservada** à `empresa_obrigatoria` (NOT NULL), que fica em `scripts/e34/` fora do journal e precisa ser sempre a última (R1 da E34): o teste `src/db/journal.test.ts` (último idx `< 28`) continua verde sem mudança. Se uma frente precisar de coluna, pede ao integrador, que a põe na própria 0027 **antes do merge no `main`** (nunca uma 0028).
- `ALTER TYPE "situacao_retirada_full" ADD VALUE IF NOT EXISTS …` na mesma migração: o drizzle migra tudo numa transação; o valor novo **não é usado** na migração. CHECKs comparam `"situacao"::text`; **predicado de índice nunca usa cast de enum** (não é IMMUTABLE; R1 da E34).
- `when` da 0027 estritamente maior que o da 0026 (`1796307267080`).

### R2. `fluxo_versao` da retirada e a chave
- `ADD COLUMN "fluxo_versao" smallint not null default 1` e, na mesma migração, `ALTER COLUMN … SET DEFAULT 2` (as existentes ficam 1, as novas nascem 2 pelo banco), CHECK `in (1,2)`. **O código grava sempre o valor explícito** de `FLUXO_DAS_RETIRADAS` em `criarRetirada`.
- `FLUXO_DAS_RETIRADAS` em `src/modules/retiradas/dominio.ts`, com `lerFluxoDasRetiradas(valor)` puro e testado ("2" liga; ausente, vazio ou outro valor = 1). Só o servidor lê.
- Retirada v1 reaberta continua v1. Os dois caminhos coexistem: v1 = `concluirRetirada` + `decidirDestinoItem` + `dividirItem` (com destino); v2 = `enviarRetiradaParaAnalise`, `decidirAnaliseRetirada`, `guardarRetirada`, `separarItem`. Cada função recusa o fluxo que não é o dela com mensagem clara ("Esta retirada segue o fluxo antigo: decida o destino e conclua." / "Esta retirada segue o fluxo novo: envie para o Gestor analisar.").
- Fábricas: `criarRetiradaTeste` (existente) grava `fluxoVersao: 1` explícito; `criarRetiradaV2` (nova) nasce no 2 para testar as frentes sem depender da chave.

### R3. Fotos
- Lista fechada por fluxo da retirada (`tiposAceitosRetiradaPorFluxo(fluxo)` em `midia/dominio.ts`): v1 = `FOTO_1_ETIQUETA` (sem item), `FOTO_3_PRODUTO` (com item); v2 = `FOTO_1_ETIQUETA` (sem item), as 12 (`FOTOS_DO_PACOTE_V2`, **com** `item_retirada_id`), `GUARDADO` (sem item). `CHAT` só pelo autorizador do chat. Deny por padrão; vídeo e `EXTRA` recusados.
- Quando aceita (v2): `FOTO_1_ETIQUETA` e as 12 em `ABERTA`, `AGUARDANDO_ANALISE`, `AGUARDANDO_GUARDAR` (as duas últimas = edição, D10); `GUARDADO` só em `AGUARDANDO_GUARDAR`. Item tem que ser da retirada (`WHERE id = $ AND retirada_id = $`).
- Mesma esteira: tus `/api/midia`, 15 MB, JPEG/PNG/WebP com tamanho conhecido, processamento com carimbo (código RF) e SHA-256, `idCliente` idempotente, refazer = apaga a anterior da mesma vaga (retirada, tipo, item) e grava `evidencia_refeita` com os dois hashes. Fila do aparelho (`filaEnvios`, `retirada: true`, `itemId` = id da linha).
- O índice `evidencias_retirada_tipo_uq` (`retirada_id`, `tipo`) é refeito com `… and not "origem_chat"` (várias fotos de chat por retirada). `evidencias_item_retirada_tipo_uq` já garante uma foto por tipo e item.
- **Exigidas no envio:** a etiqueta da retirada e, em cada item, as 12 (sem o Defeito se o item está "Sem defeito"); nenhuma `FALHOU`; **todas `PRONTA`** (senão "Aguarde: N fotos ainda estão sendo processadas"). **Na decisão:** as mesmas prontas; o evento grava o `sha256Final` de cada foto vista, por item (R4 da E34).

### R4. Concorrência e versões
- Toda escrita da retirada roda numa transação que **trava a retirada** (`FOR UPDATE`; não há job do ML na retirada, então a trava é curta) e, dentro dela, revalida `situacao`, `fluxo_versao`, a apagada (`retiradaVisivel`) e a **empresa** (`exigirAcessoRetirada`). Ordem de travas: retirada → item → (chat: só `conversas_retirada`, sem travar a retirada).
- `dados_versao` sobe a cada envio e a cada foto refeita depois do envio (`aoMudarRetirada`). `decisao_versao` sobe a cada decisão. `decidirAnaliseRetirada` recusa `dadosVersao` velha ("O Operador refez fotos desta retirada. Revise e decida de novo."); `guardarRetirada` recusa `decisaoVersao`/`dadosVersao` velhas e `editada_apos_decisao_em` não nulo ("Aguarde o Gestor confirmar a edição."), com as mensagens da E34.
- `enviarRetiradaParaAnalise` e `guardarRetirada` são **idempotentes** (repetir no estado de chegada com as mesmas versões devolve sucesso).

### R5. Escopo e vazamento
- Funções novas de lista/contagem/fila entram em `FUNCOES_ESCOPADAS` (`empresas/escopo.manifesto.ts`); a Frente 0 já as registra com os esqueletos (as frentes não editam o manifesto). `src/modules/retiradas/retiradas.ts` sai de `A_MIGRAR` (Frente A).
- `vazamento.int.test.ts` ganha: retirada v2 em cada estado em duas empresas espelhadas; fila de análise, fila da Bancada, Histórico, caixa do chat e contagens disjuntas; ação por id com `retiradaId`/`itemId`/`evidenciaId` de outra empresa = "não encontrada".

### R6. Chat da retirada
Valem as regras R7 da E34 (limites sob `pg_advisory_xact_lock(hashtext('chat:'||usuario_id))`, **o limite de 20 por minuto conta as mensagens das duas tabelas**, polling `GET` com `LIMIT 100`, 404 idêntico, texto sem controle/bidi, proibido logar texto, token, cookie e query). `conversas_retirada` e `mensagens_retirada` com FK composta `(retirada_id, empresa_id) → retiradas_full (id, empresa_id) on update cascade`: "Mudar de empresa" da retirada propaga sozinho. O chat nunca trava a retirada.

### R7. Histórico
`eventos_historico` (imutável, gatilho `eventos_historico_imutavel`), entidade `retirada_full`, prefixo `retirada_full_`. Rótulos em `historico/rotulos/retiradas.ts`. Os eventos de foto continuam `evidencia_*` na entidade `retirada_full`; `conversa_resolvida`/`conversa_reaberta` também, com a entidade da retirada.

### R8. Consumidores do estado (lista por dono)
Os dois valores novos da situação entram em: `ROTULO_SITUACAO_RETIRADA` e `planilha/dominio.ts` (rótulos `RF_AGUARDANDO_ANALISE` "Retirada aguardando o Gestor", `RF_AGUARDANDO_GUARDAR` "Retirada para guardar", grupo "Em andamento"; F0); `CartaoRetirada` e a página da retirada (tom do selo: `atencao` nos dois; A); `retiradas/consultas.ts` `listarRetiradas` (filtro de situação), `listarProblemasDeRetiradas` (regra abaixo), `historico-gestor.ts`, `retiradas/correcoes.ts` (reabrir dos estados novos) e `acabamento/alertas*` (B); `bancada/fila.ts` (A). Sem mudança, mas com teste: `volta-armazem/consulta.ts` (só `CONFERIDA` + `BOM`: o item v2 entra só no "Guardei"), `apagadas/*`, `fluxo/recebimento/acoes.ts` (código RF digitado mostra a situação pelo rótulo).
- **Estoque Problema das retiradas:** passa a listar o item `PROBLEMA` quando a retirada é v1 (Aberta ou Conferida, como hoje) **ou** v2 já guardada (`CONFERIDA`). A decisão ainda não guardada não aparece (como a devolução, que só chega ao Estoque Problema no "Guardei").

### R9. Telas
Celular primeiro (390×844, sem rolagem lateral, cartões, uma coluna, rodapé preso, alvos de 44 px, botões de captura de 56 px, erro em `role="alert"` com foco, contraste 4,5:1, só tokens do `@theme`). e2e nos dois projetos. Texto das telas em pt-BR, sem marca de terceiros.

### R10. Deploy
Ver §10. Pré-condição **bloqueante** para voltar a imagem: `select count(*) from retiradas_full where situacao::text in ('AGUARDANDO_ANALISE','AGUARDANDO_GUARDAR')` = 0.

## 0. Achados do código que moldam o desenho

1. **A retirada já usa a tabela `evidencias`** (`retirada_id`, `item_retirada_id`, CHECK `evidencias_dono`), o mesmo tus, a mesma fila do aparelho, o mesmo carimbo e os mesmos links de 10 min. As 12 por item cabem **sem tabela nova**: basta aceitar os tipos novos com `item_retirada_id` (o índice `evidencias_item_retirada_tipo_uq` já dá uma por tipo e item).
2. **A retirada já tem destino por item** (`itens_retirada_full.destino`, `motivo`, `observacao`, CHECK `itens_retirada_full_destino_motivo`, que aceita nulo/nulo) e "dividir/juntar" (E30). A E35 **muda quem escreve** o destino (o Gestor) e **quando** (antes do "Guardei"); não cria tabela de decisão.
3. **O upload da retirada não confere a empresa** (`autorizarEnvioRetirada` em `midia/recepcao.ts` só olha a situação) e as ações de `retiradas.ts` também não (manifesto: `A_MIGRAR`). A E35 fecha isso (D18).
4. **O chat é preso à devolução por chave primária** (`conversas.devolucao_id` PK, FKs compostas com `devolucoes`). Generalizar as tabelas vivas exigiria trocar a PK de uma tabela em produção e todos os `ON CONFLICT`. Escolhido: **tabelas novas** para a retirada e um **núcleo comum** no módulo do chat (§7).
5. **O "Para decidir (N)" da planilha e a página `/fluxo/analise` leem `contagemParaDecidir`/`filaDeAnalise`**, que são da devolução (fluxo vivo). A E35 **não mexe nas consultas da devolução**: cria as da retirada e junta na página por uma função pura (`juntarFilasDeAnalise`).
6. **O Histórico do Gestor já lista retiradas Conferidas** (`historico-gestor.ts`, `UNION ALL`), com "decidiu" = quem recebeu. Na v2 passa a ser quem analisou (`analisada_por`).
7. **A retirada não tem a trava de conferente** (`conferente_id`): qualquer Operador da empresa continua a Aberta. A E35 mantém assim (sem "trava" nova); a concorrência é pela trava da linha (R4).
8. **A planilha "Volta ao armazém" só lê a retirada `CONFERIDA`** com item `BOM`: no fluxo novo, "Conferida" só acontece no "Guardei", então a ponte com a melhoria 4 funciona sem mudança.

## 1. O que muda e o que permanece

### 1.1 Permanece
- Criar a retirada (Recebimento: "É retirada do Full", atalho "Retirada do Full", empresa do formulário), mesma etiqueta reaproveitada, bipar produto (EAN do cadastro ou "sem cadastro" com descrição), −/+, Remover, etiqueta amarela (E27), apagar/restaurar (E29), mudar de empresa (E34), trocar destino na Conferida (E30), planilha "Volta ao armazém", lista "Estoque Problema das retiradas". Fora das etapas, da Busca Avançada, da NF, do ML e dos lotes.
- O fluxo antigo inteiro, para as retiradas `fluxo_versao = 1`.

### 1.2 Muda (só no fluxo 2)

| Hoje (v1) | E35 (v2) |
|---|---|
| Operador escolhe Bom/Problema por item e conclui | Operador bipa e fotografa; **Gestor decide** por item; Operador **guarda** |
| `ABERTA → CONFERIDA` | `ABERTA → AGUARDANDO_ANALISE → AGUARDANDO_GUARDAR → CONFERIDA` |
| Foto da etiqueta obrigatória; uma foto opcional por item | Foto da etiqueta obrigatória no envio; **12 fotos por item** (Defeito dispensável); foto `GUARDADO` no "Guardei" |
| Dividir = nova linha **Problema** | Separar = nova linha **sem destino** (o Gestor decide cada uma) |
| Sem conversa | Chat por retirada |
| Histórico em lista simples na página | Linha do tempo (visões Operador/Gestor) e Histórico do Gestor |
| Bancada: só "Retirada do Full aberta" | + "Aguardando o Gestor" e "Para guardar" (vermelho se passou do dia) |

## 2. Fluxo de estados (v2)

```
ABERTA ──Operador: itens + etiqueta + 12 fotos por item──▶ "Enviar para o Gestor analisar"
  ▲  ▲                                                          │
  │  └──── Gestor: "Pedir correção" (motivo + fotos recusadas) ─┤
  │                                                             ▼
  │                                                   AGUARDANDO_ANALISE ◀── Operador refaz foto (dados_versao+1; o cartão diz "editada")
  │                                     Gestor: decide por item (Bom / Problema + motivo) e observação
  │                                                             ▼
  │                                                   AGUARDANDO_GUARDAR ◀── Gestor muda a decisão (decisao_versao+1)
  │                                    (Operador refaz foto: editada_apos_decisao_em → "Revisar" do Gestor; "Guardei" bloqueado
  │                                     até "Manter a decisão" ou nova decisão)
  │                                                             │ Operador: foto GUARDADO + "Guardei" (vermelho depois do dia)
  │                                                             ▼
  │                                                         CONFERIDA (concluida_em, guardada_em; Bom → planilha; Problema → lista)
  └── Gestor, Corrigir › Reabrir: de AGUARDANDO_ANALISE, AGUARDANDO_GUARDAR ou CONFERIDA → ABERTA
       (zera envio, análise, guarda e destinos; mantém as versões crescentes e a 1ª data da planilha, E29)
Retirada sem item e com chegadas da etiqueta amarela: ABERTA → CONFERIDA direto ("Concluir retirada"), nos dois fluxos (D19).
```

Transições (tabela `REGRAS_TRANSICAO_RETIRADA` em `src/modules/retiradas/transicoes.ts`, com `exigirTransicaoRetirada`):

| de → para | atores | condição |
|---|---|---|
| `ABERTA → AGUARDANDO_ANALISE` | OPERADOR, GESTOR | v2 |
| `AGUARDANDO_ANALISE → AGUARDANDO_GUARDAR` | GESTOR | v2 |
| `AGUARDANDO_ANALISE → ABERTA` | GESTOR | pedir correção |
| `AGUARDANDO_GUARDAR → CONFERIDA` | OPERADOR, GESTOR | "Guardei" |
| `ABERTA → CONFERIDA` | OPERADOR, GESTOR | v1; ou v2 sem item e com chegadas da etiqueta amarela |
| `AGUARDANDO_ANALISE`, `AGUARDANDO_GUARDAR`, `CONFERIDA` → `ABERTA` | GESTOR | reabrir (Corrigir) |

Mudar a decisão em `AGUARDANDO_GUARDAR` não muda de estado. Não há "cancelar" retirada (o Gestor apaga, E29).

## 3. Fotos

### 3.1 Por item (as 12)
`FOTOS_DO_PACOTE_V2` na ordem e nos grupos de `GRUPOS_FOTOS_V2` (Produto 8, Etiqueta 3, Código de barras 1), rótulos de `ROTULO_EVIDENCIA`. Ajuda da retirada (extra): "Etiqueta: a etiqueta do Full colada no produto (1 a 3 fotos)"; "Código: o código de barras do produto". "Sem defeito" por item grava `itens_retirada_full.sem_defeito = true` (coluna nova, para o estado sobreviver a recarregar e o Gestor ver; na devolução ele vai só no evento) e dispensa `PROD_DEFEITO` daquele item. Uma foto do Defeito tirada depois desmarca o "Sem defeito".

### 3.2 Por retirada
`FOTO_1_ETIQUETA` (o saco do armazém, como hoje, D3) e `GUARDADO` (o comprovante do "Guardei", D6; não é edição: não sobe `dados_versao`).

### 3.3 Separar e juntar (v2)
- `separarItem(retiradaId, itemId, { quantidade })`: só em `ABERTA`; de 1 a quantidade−1 (a `validarDivisao` existente); a linha nova nasce sem destino, sem motivo e **sem fotos** (precisa das suas 12); evento `retirada_full_item_dividido` com `novaLinha.destino = null`.
- `juntarItem` na v2: só em `ABERTA`; para cada um dos 12 tipos e para a `FOTO_3_PRODUTO` antiga, a foto da linha que fica vence; a que falta é **movida** da linha que sai; as repetidas da que sai são apagadas (linha e arquivo, depois da transação, como hoje); `sem_defeito` = `ficando AND saindo`. Destino continua nulo.

### 3.4 Volume (para a pergunta 4)
Alvo de ~1,5 MB por foto depois da compressão do aparelho: até ~18 MB por item; uma retirada de 20 itens ≈ 360 MB no pior caso, num VPS compartilhado e sem backup automático ligado (pendência da E34). Por isso D20 (retenção) e a estimativa de espaço em Configurações passam a contar as retiradas.

## 4. Modelo de dados: migração `0027_retirada_processo.sql` (Frente 0)

Tudo aditivo; a imagem anterior tolera (colunas extras ignoradas; valores de enum novos só aparecem quando a chave estiver ligada).

1. Enum: `ALTER TYPE "situacao_retirada_full" ADD VALUE IF NOT EXISTS 'AGUARDANDO_ANALISE'`; idem `'AGUARDANDO_GUARDAR'` (no fim: `SITUACOES_RETIRADA` ganha os dois **no fim** do array, na mesma ordem).
2. `retiradas_full`:

| coluna | tipo | uso |
|---|---|---|
| `fluxo_versao` | smallint not null default 1 → `SET DEFAULT 2` | R2; CHECK `retiradas_full_fluxo_versao` `in (1,2)` |
| `enviada_analise_em`, `enviada_analise_por` | timestamptz null, uuid null FK `usuarios` set null | último envio |
| `dados_versao`, `decisao_versao` | integer not null default 0 | R4; CHECK `>= 0` |
| `analisada_em`, `analisada_por` | timestamptz null, uuid null FK | última decisão |
| `analise_observacao` | text null | CHECK `char_length <= 500` |
| `editada_apos_decisao_em` | timestamptz null | "Revisar" |
| `guardada_em`, `guardada_por` | timestamptz null, uuid null FK | "Guardei" |
| `correcao_pedida_motivo`, `correcao_pedida_em` | text null (CHECK ≤ 500), timestamptz null | D9 |

   CHECKs (comparando como texto): `retiradas_full_fluxo_estados_v2` `"situacao"::text not in ('AGUARDANDO_ANALISE','AGUARDANDO_GUARDAR') or "fluxo_versao" = 2`; `retiradas_full_guardar_decidida` `"situacao"::text <> 'AGUARDANDO_GUARDAR' or "analisada_em" is not null`; `retiradas_full_analise_enviada` `"situacao"::text not in (…) or "enviada_analise_em" is not null`. O CHECK `retiradas_full_concluida` existente fica. `unique (id, empresa_id)` (`retiradas_full_id_empresa_uq`, alvo da FK composta do chat). Índices das FKs novas (`enviada_analise_por`, `analisada_por`, `guardada_por`) e `retiradas_full_empresa_situacao_idx` já existe.
3. `itens_retirada_full.sem_defeito boolean not null default false` (§3.1).
4. Evidências: `DROP INDEX evidencias_retirada_tipo_uq` e recriar `on (retirada_id, tipo) where "retirada_id" is not null and "item_retirada_id" is null and not "origem_chat"`.
5. Chat da retirada (§7): `conversas_retirada` e `mensagens_retirada`, com as mesmas colunas, CHECKs e índices de `conversas`/`mensagens_devolucao` (troque `devolucao_id` por `retirada_id`, FK `retiradas_full` on delete cascade, FK composta `(retirada_id, empresa_id) → retiradas_full (id, empresa_id) on update cascade`; nomes `conversas_retirada_*`, `mensagens_retirada_*`; `evidencia_id unique` FK `evidencias` set null; `tinha_foto`).
6. Nada de dados: as retiradas existentes ficam `fluxo_versao = 1` pelo default da coluna; nenhum backfill.

Schema Drizzle (`src/db/schema/retiradas.ts`, `chat.ts`, `evidencias.ts`) e snapshot `0027_snapshot.json` pela Frente 0 (`npm run db:gerar` e revisão à mão do SQL: o drizzle-kit não escreve o `ADD VALUE` nem o `SET DEFAULT` em dois passos do jeito da R2).

## 5. Análise do Gestor (Frente B)

- **Fila:** `filaDeAnaliseRetiradas(db, escopo)` devolve `paraDecidir` (`AGUARDANDO_ANALISE`, sem edição pendente; mais antiga enviada primeiro), `revisar` (`AGUARDANDO_GUARDAR` com `editada_apos_decisao_em`) e `aguardandoGuardar` (vencidas primeiro). A página `/fluxo/analise` junta com a fila da devolução por `juntarFilasDeAnalise(dev, ret)` (pura): urgentes do ML primeiro, depois por data de envio; cada cartão RF com o selo "Retirada do Full", "N itens", "editada" e "vencida". `contagemParaDecidir` (mesma assinatura) passa a somar as retiradas, o que acende o atalho da planilha e as abas por empresa.
- **Painel** (`?codigo=RF-…`, componente `SecaoAnaliseRetirada`, também no detalhe da retirada): foto da etiqueta; para cada item, produto/SKU ou descrição, EAN, quantidade, observação do Operador, "Sem defeito", a galeria das 12 (`GaleriaAnalise` reaproveitada, uma por item, ampliável); a decisão: "Todos para o Estoque Bom", "Todos para o Estoque Problema" (motivo), "Ajustar por item" recolhido, observação; "Pedir correção" (motivo 3 a 500 e as fotos recusadas, por item); no "Revisar", "Manter a decisão". Formulário novo `FormularioDecisaoRetirada` (não generaliza o `FormularioDecisao` vivo da devolução). Fiscal vê sem botões.
- **Serviços:** `decidirAnaliseRetirada`, `confirmarDecisaoRetiradaAposEdicao`, `pedirCorrecaoRetirada` (§11.3): exigem `analisar_devolucoes`, travam a retirada, conferem a empresa dentro da trava, revalidam fluxo/situação/versões e as fotos prontas, gravam destino/motivo por item (respeitando o CHECK do item), `decisao_versao+1`, `analisada_em/por`, `analise_observacao`, zeram `editada_apos_decisao_em`; pedir correção apaga as fotos recusadas (linha e arquivo depois da transação, evento `evidencia_removida`), volta a `ABERTA`, grava `correcao_pedida_*` (zerados no reenvio).
- **Alertas** (`acabamento/alertas*`): "Análise parada há mais de 8 horas" e "Decidida e não guardada no dia" passam a listar também os códigos RF (`retiradasComAnaliseParada`, `retiradasDecididasNaoGuardadas`, SQL do fuso igual ao da devolução).
- **Corrigir (Gestor):** `reabrirRetirada` aceita os estados novos (v2): zera `enviada_analise_*`, `analisada_*`, `analise_observacao`, `editada_apos_decisao_em`, `guardada_*`, `concluida_em`, `correcao_pedida_*` e os destinos/motivos dos itens; mantém `entrou_na_planilha_em` (regra da E29) e as versões crescentes; evento `retirada_reaberta` (o que já existe, E29) com o retrato dos campos zerados. `trocarDestinoItemRetirada` (Conferida) não muda.

## 6. "Guardei" (Frente A)

`guardarRetirada(db, { retiradaId, dadosVersao, decisaoVersao }, usuario)`: `operar_devolucoes`, trava, empresa, v2, `AGUARDANDO_GUARDAR`; recusa edição pendente e versões velhas (R4); exige `GUARDADO` em `RECEBIDA|PROCESSANDO|PRONTA` (nunca `FALHOU`); todo item com destino. Então, numa transação: itens `BOM` ganham `entrou_na_planilha_em = coalesce(atual, agora)`, os outros `null` (o mesmo de `concluirRetirada`, extraído para `finalizarRetirada(tx, …)` e usado pelos dois caminhos); `situacao = 'CONFERIDA'`, `concluida_em = agora`, `guardada_em/por`; evento `retirada_full_guardada` (`{ decisaoVersao, itensBom, itensProblema, unidadesBom, unidadesProblema, evidenciaId, sha256Final }`). Idempotente. Nada vai ao ML.

Tela (Operador, `AGUARDANDO_GUARDAR`): a decisão por item em cartões (Estoque Bom em verde, Estoque Problema com motivo), a observação do Gestor, a vaga "Foto do produto guardado" (56 px, câmera traseira) e o botão preso "Guardei no estoque"; cartão e cabeçalho vermelhos com "Guarde hoje: decidida em dd/mm" quando `guardaVencida(analisada_em, agora)`.

## 7. Chat (Frente C)

- **Tabelas:** §4 item 5. Nada muda em `conversas`/`mensagens_devolucao`.
- **Módulo:** o serviço do chat ganha um tipo `DonoConversa = { tipo: 'devolucao'; id: string } | { tipo: 'retirada'; id: string }` e um núcleo comum (`chat/nucleo.ts`) com um **adaptador por dono** (tabelas e colunas do Drizzle de cada lado, constantes no código, nunca vindas do usuário; acesso por `exigirAcessoDevolucao` ou `exigirAcessoRetirada`). As funções exportadas de hoje (`enviarMensagem`, `listarMensagens`, `marcarVisto`, `resolverConversa` com `devolucaoId`) **mantêm a assinatura** e viram embrulhos do núcleo; as da retirada são `enviarMensagemRetirada`, `listarMensagensRetirada`, `marcarVistoRetirada`, `resolverConversaRetirada`. Os testes de integração do chat da devolução (`mensagens.int.test.ts`, `caixa.int.test.ts`, `fotos.int.test.ts`) são a rede de regressão e rodam sem mudança. Se o núcleo comum ficar arriscado, a alternativa aceita é `chat/retirada.ts` reaproveitando `chat/dominio.ts` e os auxiliares, **desde que** o limite por usuário some as duas tabelas e o 404 seja idêntico.
- **Rota:** `GET /api/conversas/[codigo]/mensagens` aceita `RF-…` (`normalizarCodigoConversa` passa a aceitar `DEV-` e `RF-`); mesmas regras de acesso, limite e cabeçalhos.
- **Foto:** `autorizarEnvioChat` aceita `retiradaId` (tipo `CHAT`, `origem_chat = true`, até 30 por retirada, retirada visível e do acesso, autor = quem envia); a limpeza de fotos órfãs do chat cobre as duas tabelas.
- **Tela:** `ConversaRetirada` (`{ retiradaId; codigo; podeResolver }`) usa o mesmo componente interno de `ConversaDevolucao`. Caixa `/fluxo/mensagens`: as abas Abertas/Respondidas/Todas juntam as duas origens (SQL `UNION ALL` parametrizado e escopado), com o selo "Retirada do Full" e o link para `/fluxo/retiradas-full/RF-…`. `contagemAbertas` e `contagemNaoVistasDoOperador` somam as duas. A página `/fluxo/mensagens/[codigo]` aceita RF.
- **Eventos:** `conversa_resolvida`/`conversa_reaberta` na entidade `retirada_full`.

## 8. Histórico (Frente B)

### 8.1 Eventos novos (entidade `retirada_full`)

| ação | quando | de → para | dados |
|---|---|---|---|
| `retirada_full_enviada_para_analise` | Operador envia | `ABERTA → AGUARDANDO_ANALISE` | `{ itens, unidades, fotos, semDefeito: itemId[], dadosVersao }` |
| `retirada_full_analise_decidida` | 1.ª decisão | `AGUARDANDO_ANALISE → AGUARDANDO_GUARDAR` | `{ geral, porItem, observacao, dadosVersao, decisaoVersao, fotos: { [itemId]: { [tipo]: sha256 } }, etiqueta: sha256 }` |
| `retirada_full_analise_decisao_alterada` | muda a decisão | (mesmo) | `{ antes, depois, observacao, decisaoVersao }` |
| `retirada_full_analise_decisao_confirmada` | "Manter a decisão" | (mesmo) | `{ dadosVersao }` |
| `retirada_full_editada_pelo_operador` | foto refeita depois do envio | (mesmo) | `{ campos: ['foto:PROD_FRENTE:item <id>', 'foto:FOTO_1_ETIQUETA'], aposDecisao, dadosVersao }` |
| `retirada_full_correcao_pedida` | Gestor devolve | `AGUARDANDO_ANALISE → ABERTA` | `{ motivo, fotosRecusadas, dadosVersao }` |
| `retirada_full_guardada` | "Guardei" | `AGUARDANDO_GUARDAR → CONFERIDA` | §6 |
| `retirada_reaberta` (já existe, E29; mesma chave) | Corrigir › Reabrir | `… → ABERTA` | retrato dos campos zerados (agora também dos estados novos) |
| `retirada_full_item_dividido` | separar (v2) | — | como hoje, `novaLinha.destino = null` |

No v2 não se grava `retirada_full_concluida` nem `retirada_full_destino_decidido` (o `retirada_full_guardada` e o `…analise_decidida` os substituem). Rótulos em `rotulos/retiradas.ts` (F0); detalhe legível em `retiradas/historico.ts` (B).

### 8.2 Linha do tempo e Histórico do Gestor
- `linhaDoTempoRetirada(db, usuario, retiradaId, visao)` (como `linhaDoTempo`): eventos da entidade `retirada_full` da retirada, com nome e perfil de quem fez. **Visão OPERADOR** (o Operador nunca recebe outra): só se participou (`recebida_por`, `enviada_analise_por`, `guardada_por` ou autor de evento) e só a lista branca `ACOES_RETIRADA_VISIVEIS_AO_OPERADOR` (tudo da retirada menos apagar/restaurar e mudar de empresa; o Gestor vê tudo). O componente `LinhaDoTempo` é reaproveitado e substitui a lista simples de eventos da página da retirada.
- `historicoDoGestor` (mesma assinatura): o ramo `RETIRADA` passa a trazer as v2 com `analisada_em` não nulo (em qualquer situação) e as `CONFERIDA` (v1); `decidida_em = coalesce(analisada_em, concluida_em)`; `decidiu = coalesce(analisada_por, recebida_por)`; `guardou = coalesce(guardada_por, recebida_por)`; tempo = de `coalesce(enviada_analise_em, recebida_em)` até a decisão. `quemDecidiu` soma os `analisada_por` das retiradas.

## 9. Telas, Bancada, escopo, permissões, offline

### 9.1 Operador (celular primeiro; Frente A)
- **Retirada Aberta (v2):** aviso do topo como hoje; "Foto da etiqueta" (vaga 56 px); bipar; lista de itens em **cartões**: produto ou descrição, EAN, quantidade (−/+), "Fotos n de 12" (verde completo, âmbar faltando), "Fotografar" (44 px), "Separar unidades", "Remover" (segundo toque). "Fotografar" abre o **painel do item** (tela cheia no celular, uma coluna; rodapé preso "Voltar aos itens") com a `GradeFotos12` (4 colunas em 390 px) e o "Sem defeito". Sem destino na tela. Rodapé preso: **"Enviar para o Gestor analisar"**, desabilitado com a lista do que falta ("Etiqueta da retirada", "Item 2 (SKU 123): faltam 3 fotos") e, sem sinal, "N fotos ainda na fila (sem sinal)". Motivo da correção do Gestor em destaque, com as vagas recusadas abertas.
- **Aguardando o Gestor:** só leitura dos itens e das fotos; refazer foto (D10) avisa "O Gestor verá a foto nova"; chat.
- **Para guardar:** §6. **Conferida:** só leitura, decisão por item, linha do tempo, chat.
- **Bancada:** D12. `listarFilaBancada` passa a devolver em `aguardandoGestor` e `paraGuardar` cartões de retirada (tipo `CartaoRetiradaFila` com `tipo: 'RETIRADA'`, código RF, "N itens", resumo da decisão Bom/Problema/Mista, `decisaoVersao`, `editada`, `vencida`), na mesma ordenação (vencidas primeiro). `retiradas` (Abertas) ganha `correcaoPedida`. `contagemDaBancada` soma as retiradas `AGUARDANDO_GUARDAR`.
- **Fila do aparelho:** mesma `useFilaEnvios`; "Remover" e "Juntar" descartam antes as fotos do item ainda na fila; "Enviar" espera a fila vazia; as recusadas de vez saem do aparelho ao enviar.

### 9.2 Gestor e Fiscal
- Página da retirada: para quem não opera (E36), cabeçalho, situação, `SecaoAnaliseRetirada` (com botões só para `analisar_devolucoes`), `SecaoLinhaDoTempoRetirada`, `ConversaRetirada` (Fiscal só lê) e Corrigir. O link "Retiradas do Full" e a lista `/fluxo/retiradas-full` mostram as situações novas (filtro de situação ganha as duas).
- `/fluxo/analise`, `/fluxo/historico`, `/fluxo/mensagens`, alertas: §5, §7, §8.

### 9.3 Escopo e permissões
D17, D18, R5. Toda Server Action nova chama `exigirPermissao`/`pode` antes de ler o corpo e passa o id ao serviço, que confere a empresa na trava. Ação de criar (retirada) continua recebendo `empresaId` do formulário (campo oculto), nunca do cookie.

## 10. Retrocompatibilidade, chave e deploy

- **Antes da chave:** a imagem nova com a 0027 roda **igual à de hoje** para as retiradas (todas nascem v1). As devoluções não mudam em nada.
- **Deploy (padrão da E34, roteiro passo a passo para colar):** backup `pg_dump -Fc` (chmod 600) com web e worker antigos parados; `dc() { env -u IMAGEM_TAG docker compose --env-file .env.producao -f docker-compose.prod.yml "$@"; }` (armadilha do `IMAGEM_TAG` na sessão web, andamento) e conferir com `dc config --images`; réplica 1 durante a migração; subir; conferir 28 migrações, `/api/saude`, logs; `select fluxo_versao, situacao, count(*) from retiradas_full group by 1,2` (todas 1).
- **Ligar (resposta 3 do usuário, 04/12: "Já ligada"):** na própria publicação: cópia do `.env.producao` antes da mudança (como na Parte 9 da E34), `FLUXO_DAS_RETIRADAS=2` no `.env.producao` antes do `dc up -d web worker`, e a conferência pós-deploy inclui `printenv FLUXO_DAS_RETIRADAS` = 2 no web e no worker. Pré-condição: `npm run test:e2e:v2r` verde na integração. (Texto original: ligar depois, sem nova imagem, depois da bateria com a chave e do teste do usuário.) Volta: tirar a linha e `dc up -d web worker` (as v2 já criadas seguem v2; continuam funcionando, porque o código dos dois fluxos está na imagem).
- **Voltar a imagem:** só com `count(*)` de retiradas em `AGUARDANDO_*` = 0 (bloqueante; drenar antes: o Gestor decide e o Operador guarda). Retirada v2 `ABERTA` na imagem antiga: a tela antiga a trata como v1 (decide e conclui), aceitável. A 0027 não precisa ser desfeita (aditiva).
- **A 0028 (empresa NOT NULL, E34.1)** continua a última e fora do journal; quando for aplicada, cobre `retiradas_full.empresa_id` como já está escrita; as tabelas novas do chat já nascem `NOT NULL`.

## 11. Contratos dos módulos (assinaturas)

Convenções da E34: `db: Db | DbOuTx`, `usuario: UsuarioSessao`, `agora: Date = new Date()`, erros de negócio estendem `ErroRetirada`/`ErroDevolucao` com mensagem pronta em português; toda escrita numa transação com a ordem de travas da R4.

### 11.1 Frente 0 (puros, vocabulário, esqueletos)
```ts
// modules/retiradas/dominio.ts (sem imports "@/": o drizzle-kit lê)
export const SITUACOES_RETIRADA = ['ABERTA', 'CONFERIDA', 'AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR'] as const;
export const FLUXO_RETIRADA_ANTIGO = 1; export const FLUXO_RETIRADA_E35 = 2;
export type FluxoRetirada = 1 | 2;
export function lerFluxoDasRetiradas(valor: string | undefined): FluxoRetirada;
export const FLUXO_DAS_RETIRADAS: FluxoRetirada;
// modules/retiradas/transicoes.ts
export const REGRAS_TRANSICAO_RETIRADA: readonly { de: SituacaoRetirada; para: SituacaoRetirada; atores: readonly Perfil[] }[];
export function exigirTransicaoRetirada(p: { de: SituacaoRetirada; para: SituacaoRetirada; ator: Perfil }, mensagem: string): void;
// modules/retiradas/regras-v2.ts (puro; roda também no celular)
export function fotosExigidasDoItem(p: { semDefeito: boolean }): FotoDoPacoteV2[];
export function pendenciasDoEnvioRetirada(e: { fotoEtiqueta: boolean; itens: { id: string; rotulo: string; semDefeito: boolean; fotos: { tipo: TipoEvidencia }[] }[]; chegadasEtiquetaAmarela: number }): string[];
export function contagemFotosDoItem(fotos: { tipo: TipoEvidencia }[]): number;          // "n de 12"
export type DecisaoItemRetirada = { itemId: string; destino: DestinoItem; motivo: MotivoItem | null };
export type EntradaDecisaoRetirada = { retiradaId: string; dadosVersao: number; geral: { destino: DestinoItem; motivo: MotivoItem | null } | null; porItem: DecisaoItemRetirada[]; observacao: string | null };
export function validarDecisaoRetirada(e: EntradaDecisaoRetirada, itens: { id: string }[]): { erros: string[] };  // Problema exige motivo de MOTIVOS_PROBLEMA_RETIRADA; todo item decidido; sem repetido; observação ≤ 500
export function destinosFinaisRetirada(e: EntradaDecisaoRetirada, itens: { id: string }[]): Map<string, { destino: DestinoItem; motivo: MotivoItem | null }>;
// modules/midia/dominio.ts
export function tiposAceitosRetiradaPorFluxo(fluxo: number): { semItem: readonly TipoEvidencia[]; comItem: readonly TipoEvidencia[] };
```
Também da F0: o despachante em `midia/recepcao.ts` (retirada → `autorizarEnvioRetiradaV1` (o de hoje, agora com `exigirAcessoRetirada`) ou `autorizarEnvioRetiradaV2` por `fluxo_versao`; `CHAT` com `retiradaId` → `autorizarEnvioChat`; depois do registro, `aoMudarRetirada` para as fotos da retirada v2 que não são `GUARDADO`/`CHAT`) e **congela** o arquivo; esqueletos (lançam `ErroEnvio(501)` ou devolvem vazio) de `retiradas/fotos.ts#autorizarEnvioRetiradaV2` e `retiradas/dados-versao.ts#aoMudarRetirada` (donos: A), `SecaoAnaliseRetirada`, `SecaoLinhaDoTempoRetirada` (B) e `ConversaRetirada` (C) com as props finais; rótulos dos eventos (§8.1) e das situações; manifesto com os nomes das funções novas.

### 11.2 Frente A (Operador)
```ts
// modules/retiradas/retiradas.ts (existente, migrado para o escopo)
criarRetirada(db, etiqueta, usuario, empresaId, agora?)            // grava fluxo_versao = FLUXO_DAS_RETIRADAS e exige acesso à empresa
separarItem(db, retiradaId, itemId, p: { quantidade: unknown }, usuario, agora?): Promise<{ novoItemId: string }>   // v2
marcarSemDefeito(db, p: { retiradaId: string; itemId: string; semDefeito: boolean }, usuario): Promise<void>        // v2, ABERTA
concluirRetirada(...)  // v1; v2 só sem item e com chegadas da etiqueta amarela (D19)
// modules/retiradas/enviar-analise.ts
enviarRetiradaParaAnalise(db: Db, retiradaId: string, usuario, agora?): Promise<{ dadosVersao: number }>
// modules/retiradas/guardar.ts
guardarRetirada(db: Db, p: { retiradaId: string; dadosVersao: number; decisaoVersao: number }, usuario, agora?): Promise<{ situacao: 'CONFERIDA' }>
finalizarRetirada(tx: DbOuTx, p: { retiradaId: string; usuario: UsuarioSessao; agora: Date; de: SituacaoRetirada; evento: { acao: string; dados: Record<string, unknown> }; extras?: Partial<typeof retiradasFull.$inferInsert> }): Promise<void>
// modules/retiradas/fotos.ts e dados-versao.ts
autorizarEnvioRetiradaV2(db: DbOuTx, meta: MetadadosEnvio, tamanho: number | undefined, usuario): Promise<void>
aoMudarRetirada(tx: DbOuTx, retiradaId: string, usuario, o: { campo: string; agora?: Date }): Promise<void>
// modules/bancada/fila.ts
listarFilaBancada(db, escopo, agora?)   // aguardandoGestor e paraGuardar: (CartaoFila | CartaoRetiradaFila)[]; retiradas: + correcaoPedida
contagemDaBancada(db, usuario, empresas) // soma retiradas AGUARDANDO_GUARDAR
```
Server Actions em `fluxo/retiradas-full/[codigo]/acoes.ts`: `enviarParaAnaliseAcao`, `guardarAcao`, `separarAcao`, `semDefeitoAcao` (as de hoje ficam). Tela `TelaRetiradaV2` (+ `ItemRetiradaV2`, `PainelFotosItem`) reaproveitando `GradeFotos12`, `estadoSlot`, `useFilaEnvios`, `comprimirFoto`. A página escolhe a tela pelo `fluxo_versao` e pela situação.

### 11.3 Frente B (Gestor, histórico, Corrigir)
```ts
// modules/analise/retiradas.ts
decidirAnaliseRetirada(db: Db, e: EntradaDecisaoRetirada, usuario, agora?): Promise<{ decisaoVersao: number; alterada: boolean }>
confirmarDecisaoRetiradaAposEdicao(db: Db, p: { retiradaId: string; dadosVersao: number }, usuario, agora?): Promise<void>
pedirCorrecaoRetirada(db: Db, p: { retiradaId: string; motivo: string; fotosRecusadas: { itemId: string | null; tipo: TipoEvidencia }[] }, usuario, agora?): Promise<void>
// modules/analise/consultas-retiradas.ts
filaDeAnaliseRetiradas(db: DbOuTx, escopo: Escopo, agora?): Promise<{ paraDecidir: CartaoAnaliseRetirada[]; revisar: CartaoAnaliseRetirada[]; aguardandoGuardar: CartaoAnaliseRetirada[] }>
detalheDaAnaliseRetirada(db: DbOuTx, usuario, retiradaId: string): Promise<DetalheAnaliseRetirada>   // etiqueta e 12 por item com links assinados, versões, observações
juntarFilasDeAnalise(dev: FilaAnalise, ret: FilaAnaliseRetiradas): FilaAnaliseUnificada               // puro
contagemParaDecidir(db, escopo): Promise<number>                                                     // existente: + retiradas
// modules/historico
linhaDoTempoRetirada(db: DbOuTx, usuario, retiradaId: string, visao: VisaoLinhaDoTempo): Promise<ItemLinhaDoTempo[]>
historicoDoGestor / quemDecidiu                                                                       // ramo da retirada (§8.2)
// modules/acabamento/alertas-devolucoes.ts
retiradasComAnaliseParada(db, escopo, agora): Promise<string[]>; retiradasDecididasNaoGuardadas(db, escopo, agora): Promise<string[]>
// modules/retiradas/correcoes.ts e consultas.ts
reabrirRetirada (estados novos, v2); listarProblemasDeRetiradas (R8); listarRetiradas (filtro das situações novas)
```
Server Actions em `fluxo/analise/acoes-retirada.ts`: `decidirRetiradaAcao`, `confirmarDecisaoRetiradaAcao`, `pedirCorrecaoRetiradaAcao`.

### 11.4 Frente C (chat)
```ts
// modules/chat
export type DonoConversa = { tipo: 'devolucao'; id: string } | { tipo: 'retirada'; id: string };
enviarMensagemRetirada(db: Db, p: { retiradaId: string; texto: string | null; evidenciaId: string | null }, usuario, agora?): Promise<{ mensagemId: string; situacao: SituacaoConversa }>
listarMensagensRetirada(db: DbOuTx, usuario, retiradaId: string, depois?: Date): Promise<ConversaTela>
marcarVistoRetirada(db: Db, usuario, retiradaId: string, agora?): Promise<void>
resolverConversaRetirada(db: Db, p: { retiradaId: string; ultimaMensagemEm: Date | null }, usuario, agora?): Promise<void>
caixaDeEntrada(db, escopo, f)          // linhas ganham tipo: 'DEVOLUCAO' | 'RETIRADA'
contagemAbertas / contagemNaoVistasDoOperador (somam as duas origens)
autorizarEnvioChat(db, meta, tamanho, usuario)   // aceita retiradaId
```
Server Actions em `modules/chat/acoes.ts` (`…RetiradaAcao`); componente `ConversaRetirada`.

## 12. Frentes de execução

```
(usuário) cria os bancos de teste (superusuário)
        │
   Frente 0 ─ fundação, SEQUENCIAL (migração 0027, schema, vocabulário, transições, regras puras, despachante, esqueletos, fábricas)
        │  merge em e35-base (bateria verde)
        ├────── A (Operador: tela v2, fotos por item, enviar, Guardei, Bancada)
        ├────── B (Gestor: análise, histórico, alertas, Corrigir, listas)      } PARALELAS, cada uma no seu worktree e banco
        └────── C (chat da retirada)
        │  integração SEQUENCIAL: C → B → A, bateria completa a cada merge; jornada e2e ponta a ponta
   e35-integracao → revisão independente → main → deploy desligado → bateria com a chave → teste do usuário → liga a chave
```

Dependências entre paralelas só por **esqueleto e fábrica**: B testa a decisão com `criarRetiradaV2({ situacao: 'AGUARDANDO_ANALISE', fotos: 'todas' })`; A testa o "Guardei" com `criarRetiradaV2({ situacao: 'AGUARDANDO_GUARDAR', decisao: … })`; A importa `SecaoAnaliseRetirada`, `SecaoLinhaDoTempoRetirada` e `ConversaRetirada` (esqueletos) na página. Arquivo que uma frente precise e não seja dela: pedir ao integrador.

### 12.1 Frente 0: fundação (sequencial)
- **Escopo:** migração 0027 e snapshot; schema (`retiradas.ts`, `chat.ts`, `evidencias.ts`); `retiradas/{dominio,transicoes,regras-v2}.ts`; `midia/dominio.ts` (`tiposAceitosRetiradaPorFluxo`) e `midia/recepcao.ts` (despachante, congelado); `historico/rotulos/retiradas.ts`; `planilha/dominio.ts` (rótulos e grupo dos `RF_*` novos); esqueletos (§11.1); `tests/helpers/{fabricas-retiradas,fabricas}.ts` (`criarRetiradaTeste` com `fluxoVersao: 1`; `criarRetiradaV2` com itens, fotos `PRONTA` falsas por item e etiqueta, decisão, `analisadaEm`, `GUARDADO`); `empresas/escopo.manifesto.ts`; `src/db/migracao-e35.int.test.ts`; `scripts/e2e-fluxo-v2.mjs` aceita `--retiradas` (passa `FLUXO_DAS_RETIRADAS=2`) e `package.json` ganha `test:e2e:v2r`. O que o compilador apontar pelos `Record<SituacaoRetirada, …>` fora disso: só o mínimo para compilar.
- **Arquivos:** `drizzle/0027_retirada_processo.sql`, `drizzle/meta/{_journal.json,0027_snapshot.json}`, `src/db/schema/{retiradas,chat,evidencias}.ts`, `src/db/migracao-e35.int.test.ts`, `src/modules/retiradas/{dominio,dominio.test,transicoes,transicoes.test,regras-v2,regras-v2.test}.ts`, `src/modules/retiradas/{fotos,dados-versao}.ts` (esqueletos), `src/modules/midia/{dominio,dominio.test,recepcao,recepcao.test}.ts`, `src/modules/historico/rotulos/retiradas.ts`, `src/modules/planilha/dominio.ts` (+ teste), `src/modules/empresas/escopo.manifesto.ts`, `src/app/(app)/fluxo/retiradas-full/[codigo]/secoes/{SecaoAnaliseRetirada,SecaoLinhaDoTempoRetirada}.tsx` (esqueletos), `src/components/chat/ConversaRetirada.tsx` (esqueleto), `tests/helpers/**`, `scripts/e2e-fluxo-v2.mjs`, `package.json` (só o script).
- **Banco/porta:** `devolucoes_test_e35`, `PORTA_E2E=3150`; worktree `C:/Users/JEFFERSON LIMA/devolucoes-wt/e35`, branch `e35-retirada-processo` → `e35-base`.
- **TDD:** unidade: `lerFluxoDasRetiradas` ("2", " 2 ", ausente, "1", "x"); toda transição da tabela e a recusa de todo par fora dela e de ator errado; `pendenciasDoEnvioRetirada` (sem etiqueta; item com 11; "Sem defeito" dispensa o Defeito; dois itens, rótulo de cada falta; sem item e com chegadas amarelas = nenhuma pendência de foto); `validarDecisaoRetirada`/`destinosFinaisRetirada` (geral, ajuste vence geral, Problema sem motivo, motivo `AUSENTE` recusado, item de fora, repetido, observação 501); `tiposAceitosRetiradaPorFluxo` (v1, v2, outro = vazio); rótulos de todas as ações novas; grupos da planilha com 100% das situações; `journal.test.ts` verde sem mudança. Integração: `migracao-e35.int.test.ts` (aplica do zero e sobre dados das fábricas: retirada existente = 1, nova pelo banco = 2; CHECKs recusam `AGUARDANDO_GUARDAR` sem `analisada_em` e v1 em estado novo; várias `CHAT` por retirada e uma etiqueta só; FK composta do chat e `on update cascade` ao mudar a empresa; `sem_defeito` default); despachante: tipo v2 em retirada v1 recusado (409), `FOTO_3_PRODUTO` em v2 recusado, retirada de outra empresa = 404 (v1 e v2), chat com `retiradaId` cai no autorizador do chat; os e2e antigos de retirada verdes. Bateria completa verde (typecheck, lint, unidade, integração, e2e padrão e `test:e2e:v2`).

### 12.2 Frente A: Operador (celular primeiro)
- **Escopo:** §6, §9.1, §11.2; D1, D3, D10, D12, D18, D19; tirar `retiradas.ts` do `A_MIGRAR`.
- **Arquivos:** `src/modules/retiradas/{retiradas,retiradas.int.test,enviar-analise,guardar,fotos,dados-versao,processo-v2.int.test,destino.int.test}.ts`, `src/modules/bancada/**`, `src/app/(app)/bancada/**`, `src/app/(app)/fluxo/retiradas-full/[codigo]/{page.tsx,TelaRetirada*.tsx,TelaRetiradaV2*.tsx,ItemRetirada*.tsx,PainelFotosItem*.tsx,EtiquetaAmarela*.tsx,acoes.ts,acoes.test.ts}`, `src/app/(app)/fluxo/retiradas-full/nova/**`, `src/components/retiradas/**`, `tests/e2e/{retirada-v2-operador,retirada-full,retirada-destino,bancada}.spec.ts`. `GradeFotos12` e a fila de mídia são **reaproveitadas sem edição** (são do fluxo vivo); se faltar uma prop, só opcional e com o teste da devolução verde.
- **Banco/porta:** `devolucoes_test_e35a`, 3151; worktree `.../e35a`, branch `e35-a-operador`.
- **TDD:** integração: `enviarRetiradaParaAnalise` (feliz; sem etiqueta; item com 11; foto `PROCESSANDO` = "Aguarde"; `FALHOU` não conta; "Sem defeito"; idempotente; v1 recusada; outra empresa = não encontrada; corrida enviar × bipar com `Promise.allSettled`); `guardarRetirada` (feliz: `CONFERIDA`, `entrou_na_planilha_em` só no Bom, aparece na "Volta ao armazém" e o Problema na lista; sem `GUARDADO`; `GUARDADO` `FALHOU`; `decisaoVersao` velha; `dadosVersao` velha; editada pendente; idempotente; corrida guardar × decidir); `autorizarEnvioRetiradaV2` (as 12 com item em `ABERTA`; sem item recusado; item de outra retirada; `GUARDADO` fora de `AGUARDANDO_GUARDAR`; refazer em `AGUARDANDO_ANALISE` sobe `dados_versao` e grava `retirada_full_editada_pelo_operador`; em `AGUARDANDO_GUARDAR` marca `editada_apos_decisao_em`; `GUARDADO` não é edição; Fiscal 403); `separarItem`/`juntarItem` v2 (fotos por tipo movidas e apagadas, `sem_defeito`); `criarRetirada` grava a chave (com `vi.mock` 1 e 2); D19; `listarFilaBancada` (cartões RF nas duas seções, vencida primeiro, só da empresa) e `contagemDaBancada`. Unidade: componentes (`TelaRetiradaV2` mostra "Fotos n de 12", desabilita "Enviar" com a lista, "N fotos ainda na fila"; cartão vermelho). E2e **celular e computador**: (1) Operador abre retirada pela "Retirada do Full" (servidor com a chave), bipa 2 produtos, fotografa etiqueta e 12+12 (câmera falsa), bloqueio com 11, "Sem defeito", envia; (2) com a fábrica decidida: vê a decisão por item, tira a foto `GUARDADO`, "Guardei", `CONFERIDA`, item Bom na planilha; (3) cartão vermelho com `analisada_em` de ontem; (4) refazer foto depois do envio; (5) Bancada com as seções e os selos; (6) Gestor (E36) não vê bipar/fotografar/Guardei; (7) regressão v1: retirada v1 decide e conclui como hoje (specs `retirada-full`/`retirada-destino` verdes nos dois modos).

### 12.3 Frente B: Gestor, histórico, alertas, Corrigir
- **Escopo:** §5, §8, §9.2, §11.3; D5, D6 (alerta), D8, D9, D11, D14, D20.
- **Arquivos:** `src/modules/analise/{retiradas,consultas-retiradas,juntar-filas}.ts` (+ testes) e `analise/consultas.ts` (só `contagemParaDecidir`), `src/modules/historico/{linha-do-tempo-retirada,historico-gestor,visoes,complementos}.ts` (+ testes), `src/modules/retiradas/{consultas,correcoes,historico}.ts` (+ testes), `src/modules/acabamento/{alertas,alertas-devolucoes,alertas-regras,retencao,espaco-midia}.ts`, `src/modules/midia/limpeza.ts` (D20), `src/components/analise/**` (componentes novos; os da devolução sem mudança de comportamento), `src/app/(app)/fluxo/analise/**` (página e `acoes-retirada.ts`), `src/app/(app)/fluxo/historico/**`, `src/app/(app)/fluxo/retiradas-full/{page.tsx,problema/**}`, `src/app/(app)/fluxo/retiradas-full/[codigo]/{CorrigirRetirada*.tsx,acoes-corrigir.test.ts,secoes/**}`, `tests/e2e/{retirada-analise,historico,analise}.spec.ts`.
- **Banco/porta:** `devolucoes_test_e35b`, 3152; worktree `.../e35b`, branch `e35-b-gestor`.
- **TDD:** integração: `decidirAnaliseRetirada` (todos Bom; todos Problema com motivo; mista por ajuste; mudar a decisão em `AGUARDANDO_GUARDAR` sobe `decisao_versao` e grava `…alterada`; `dadosVersao` velha recusada; foto não `PRONTA` recusada; hashes por item no evento; item de outra retirada; Operador e Fiscal recusados; outra empresa = não encontrada; v1 recusada; corrida decidir × refazer foto); `confirmarDecisaoRetiradaAposEdicao`; `pedirCorrecaoRetirada` (volta a `ABERTA`, apaga só as recusadas, motivo 2 e 501 recusados, reenvio zera o motivo); `filaDeAnaliseRetiradas`/`contagemParaDecidir` (só da empresa, editada em "Revisar", vencida); `juntarFilasDeAnalise` (puro: urgente do ML primeiro); `linhaDoTempoRetirada` (visão do Operador só se participou e só a lista branca; Gestor tudo); `historicoDoGestor` (v1 e v2, filtros por decisão e por quem decidiu, escopo); alertas com RF; `reabrirRetirada` dos três estados (campos zerados, destinos soltos, 1.ª data da planilha mantida, evento com retrato); `listarProblemasDeRetiradas` (v2 só depois do "Guardei"); retenção conta e apaga as fotos das retiradas (D20). E2e computador e celular: Gestor abre `/fluxo/analise`, vê a RF em "Para decidir" com o selo, abre o painel com as 12 de cada item, decide "Todos Estoque Bom" e ajusta um item para Problema; muda a decisão; pede correção; "Manter a decisão" depois de foto refeita; Histórico com a RF; Fiscal vê sem botões; atalho "Para decidir (N)" da planilha soma a RF; axe nas telas novas.

### 12.4 Frente C: chat da retirada
- **Escopo:** §7, §11.4; D13.
- **Arquivos:** `src/modules/chat/**`, `src/components/chat/**`, `src/app/(app)/fluxo/mensagens/**`, `src/app/api/conversas/**`, `tests/e2e/chat-retirada.spec.ts` (e `chat.spec.ts` verde sem mudança).
- **Banco/porta:** `devolucoes_test_e35c`, 3153; worktree `.../e35c`, branch `e35-c-chat`.
- **TDD:** integração: as 4 transições da situação na retirada; resolver/reabrir com evento na entidade `retirada_full`; empresa A não vê a conversa da retirada de B; Operador de fora = 404 idêntico ao inexistente e ao apagado; foto `CHAT` de outro autor recusada; 31.ª foto recusada; **limite de 20 por minuto somando devolução e retirada**; `<script>` vira texto; caixa com as duas origens, por aba e por empresa, paginada; contagens somadas; mudar a empresa da retirada leva a conversa junto (cascade); todos os testes do chat da devolução verdes sem edição. E2e celular e computador: Operador escreve na retirada com foto; Gestor responde pela caixa (selo "Retirada do Full"), resolve; "visto"; Fiscal lê sem caixa de texto.

### 12.5 Integração (`e35-integracao`)
Worktree `.../e35i`, banco `devolucoes_test_e35i`, porta 3159. Merge C → B → A, com a bateria completa a cada merge. E2e novo **`jornada-retirada-v2.spec.ts`** (os dois projetos, tudo pela tela, servidor com a chave): Operador cria, bipa, fotografa, envia → Gestor decide em `/fluxo/analise` → Operador guarda com foto → planilha "Volta ao armazém" com o Bom, lista do Problema com o outro → Histórico e linha do tempo completos → chat dos dois lados. Bateria final nos **três modos**: `npm run test:e2e` (tudo antigo), `npm run test:e2e:v2` (= a produção no dia do deploy: devoluções v2, retiradas v1) e `npm run test:e2e:v2r` (devoluções e retiradas v2), mais `typecheck`, `lint`, `test`, `test:int`, `build:scripts`, `test:e2e:bitbrain`. Revisão independente (servidor e telas, com céticos) antes do `main`, como na E34.

### 12.6 Sobreposição: nenhuma
`midia/recepcao.ts`, schema, journal, rótulos, `planilha/dominio.ts` e o manifesto são da F0 e ficam congelados. `retiradas/*` é dividido por arquivo (A: `retiradas`, `enviar-analise`, `guardar`, `fotos`, `dados-versao`; B: `consultas`, `correcoes`, `historico`). A página `[codigo]/page.tsx` e `acoes.ts` são da A; `secoes/**` e `CorrigirRetirada` são da B; a ação de reabrir continua em `acoes.ts` com a mesma assinatura (B muda só o serviço). `analise/consultas.ts`: só a B, só `contagemParaDecidir`.

### 12.7 Esforço aproximado (agentes, com revisão por tarefa)

| Frente | Tamanho | Estimativa |
|---|---|---|
| 0 | M | 4 a 6 h |
| A | G (a maior: tela nova no celular, fotos por item, fila) | 8 a 12 h |
| B | M/G | 6 a 9 h |
| C | M | 4 a 6 h |
| Integração, bateria nos três modos, revisão | M | 4 a 6 h |

## 13. Bancos de teste e portas

| Frente | Branch | Worktree | `DATABASE_URL_TEST` | `PORTA_E2E` |
|---|---|---|---|---|
| 0 | `e35-retirada-processo` → `e35-base` | `C:/Users/JEFFERSON LIMA/devolucoes-wt/e35` | `devolucoes_test_e35` | 3150 |
| A | `e35-a-operador` | `.../e35a` | `devolucoes_test_e35a` | 3151 |
| B | `e35-b-gestor` | `.../e35b` | `devolucoes_test_e35b` | 3152 |
| C | `e35-c-chat` | `.../e35c` | `devolucoes_test_e35c` | 3153 |
| Integração | `e35-integracao` | `.../e35i` | `devolucoes_test_e35i` | 3159 |

A regra de nomes de `tests/helpers/db.ts` (`^devolucoes_test(_(f\d+|e\d+[a-z]?))?$`) **já aceita** `e35`, `e35a`…`e35c` e `e35i`: nada a mudar. Os bancos precisam ser criados por quem tem superusuário (o papel `devolucoes` não tem `CREATEDB`; Postgres local na porta 5433): `createdb -U postgres -p 5433 -O devolucoes devolucoes_test_e35` (e `e35a`, `e35b`, `e35c`, `e35i`). Conferir que as portas estão livres antes (3100 a 3109 e 3134 a 3140 já foram usadas por outros worktrees). Uma frente nunca roda e2e e `test:int` ao mesmo tempo no mesmo worktree. O `playwright.config.ts` com tempo maior do webServer, se preciso, **só local**, sem commit.

## 14. Plano de testes (resumo)
TDD, padrão do projeto: unidade `*.test.ts`, integração `*.int.test.ts` no banco da frente, e2e nos projetos `computador` e `celular`. Listas por frente na §12. Transversais: teste de vazamento (R5) e de arquitetura do escopo verdes com as funções novas; retirada v1 em produção (Aberta e Conferida) continua funcionando nos três modos; a devolução não muda (os specs `jornada-v2`, `operador-v2`, `analise`, `chat`, `historico` verdes sem edição de comportamento).

## 15. Perguntas ao usuário (com o padrão adotado se não houver resposta)

**Respostas do usuário (04/12):**
1. **Item = cada produto bipado (a linha).** Padrão confirmado.
2. **As 12 fotos são as mesmas da devolução v2** (mesma `GradeFotos12`). Padrão confirmado.
3. **Ligar: "Já ligada".** A E35 entra **ligada no deploy**. A chave separada `FLUXO_DAS_RETIRADAS` continua existindo (é o botão de volta) e o código continua lendo "sem a linha = fluxo antigo" (R2 e D16 sem mudança no código). Muda o roteiro do deploy: **`FLUXO_DAS_RETIRADAS=2` entra no `.env.producao` na publicação** (§10). A bateria `npm run test:e2e:v2r` verde vira pré-condição da publicação.
4. **Retenção:** as fotos das retiradas seguem o mesmo prazo de guarda das devoluções. Padrão confirmado.

Texto original das perguntas, para referência:

1. **"Item" = cada produto bipado (a linha, com a quantidade), não cada peça.** Uma retirada com 5 unidades do mesmo produto tira 12 fotos uma vez; se uma peça estiver avariada, o Operador separa essa peça e tira as 12 dela. **Padrão: assim.**
2. **As 12 fotos do item são as mesmas da devolução** (8 do produto, 3 de etiqueta, 1 do código de barras). Na retirada a "etiqueta" é a do Full colada no produto, e quase sempre há só uma. **Padrão: manter as 12 iguais** (o pedido foi "12 por item"). Alternativa, se pesar no dia a dia: 10 por item (só 1 de etiqueta), um ajuste pequeno.
3. **Quando ligar.** **Padrão: publicar desligado** (chave nova `FLUXO_DAS_RETIRADAS`, separada da das devoluções), rodar a bateria com a chave, o usuário testar no celular e só então ligar, sem nova publicação, como na E34. As retiradas que já estiverem abertas terminam no jeito antigo.
4. **Espaço em disco (extra).** Com 12 fotos por item, uma retirada de 20 itens pode chegar a ~360 MB, no VPS compartilhado e ainda sem backup automático. **Padrão: as fotos das retiradas passam a seguir o mesmo prazo de guarda das devoluções** (Configurações, hoje 12 meses) e entram na estimativa de espaço. Lembrete: o backup automático continua desligado (pendência da E34).

## 16. Fica de fora da E35
Vídeo de Prova e fotos "Extra" na retirada; "Guardei" por item; editar itens ou quantidades depois do envio (só por correção do Gestor); dossiê PDF da retirada; lotes/NF do Estoque Problema da retirada (continua só lista, decisão da E30); reconhecer sozinho a etiqueta do Full pelo ML; migrar retiradas v1 para v2; remover o caminho v1; selo de chat não lido na Bancada (pendência da E34, vale para os dois); push/e-mail do chat.

## 17. Frente 0 entregue (04/12): o que as frentes A, B e C recebem

Branch `e35-retirada-processo` (vira `e35-base`). Tudo abaixo está **congelado**: mudar assinatura, arquivo da F0 ou a 0027 = pedir ao integrador.

### 17.1 Interfaces congeladas
- `retiradas/dominio.ts`: `SITUACOES_RETIRADA` (os dois novos no fim), `ROTULO_SITUACAO_RETIRADA` ("Aguardando análise do Gestor", "Aguardando guardar"), `FLUXO_RETIRADA_ANTIGO`/`FLUXO_RETIRADA_E35`, `FluxoRetirada`, `lerFluxoDasRetiradas`, `FLUXO_DAS_RETIRADAS`.
- `retiradas/transicoes.ts`: `REGRAS_TRANSICAO_RETIRADA`, `podeTransitarRetirada(p)`, `exigirTransicaoRetirada(p, mensagem)` (lança `ErroRetirada(mensagem)`). A tabela não olha o fluxo: o serviço confere `fluxo_versao`.
- `retiradas/regras-v2.ts`: `fotosExigidasDoItem`, `contagemFotosDoItem`, `pendenciasDoEnvioRetirada`, `ItemParaEnvio`, `DecisaoItemRetirada`, `EntradaDecisaoRetirada`, `validarDecisaoRetirada`, `destinosFinaisRetirada`. Textos das pendências: "Etiqueta da retirada", "Bipe pelo menos 1 produto", "`<rótulo>`: falta 1 foto" / "faltam N fotos", com " (a do Defeito pode ser dispensada com "Sem defeito")" quando o Defeito está entre as que faltam (o rótulo do item é do chamador, ex. "Item 2 (SKU 123)"). Mensagens da decisão: "Escolha Estoque Bom ou Estoque Problema.", "Escolha o motivo do Estoque Problema.", "Estoque Bom não leva motivo.", "Item não encontrado nesta retirada.", "Item repetido na decisão.", "Decida o estoque de todos os itens.", "A observação tem no máximo 500 caracteres.", "Esta retirada não tem itens para decidir.".
- `midia/dominio.ts`: `tiposAceitosRetiradaPorFluxo(fluxo)` → `{ semItem, comItem }`.
- `midia/recepcao.ts` (**congelado**), o despachante. Ordem: `CHAT` vai primeiro ao `autorizarEnvioChat` (como antes; a C faz ele aceitar `retiradaId`); perfil `operar_devolucoes` (403); com `retiradaId`: retirada visível → `exigirAcessoRetirada` (fora = 404 "Retirada não encontrada.", igual à inexistente) → lista fechada do fluxo (409 "Este tipo de foto não vale para esta retirada."). **v2:** as 12 exigem `itemId` (400), etiqueta e `GUARDADO` não aceitam item (400), depois `autorizarEnvioRetiradaV2`. **v1:** as 12 e o `GUARDADO` = 409; o resto exatamente como antes (mesmas mensagens; vídeo e Foto 2 = 400). Depois do registro, dentro da transação que travou a retirada, na v2 e fora de `GUARDADO`/`CHAT`: `aoMudarRetirada(tx, retiradaId, usuario, { campo, agora })`, com `campo` = `foto:FOTO_1_ETIQUETA` ou `foto:<TIPO>:item <itemId>` (o formato do evento `retirada_full_editada_pelo_operador`). Refazer a mesma vaga (retirada, tipo, item) apaga a anterior, como antes.
- Esqueletos (assinaturas do §11; o comentário de cada um diz o que já chega conferido):
  - A: `retiradas/fotos.ts#autorizarEnvioRetiradaV2` (hoje 501, deny); `retiradas/dados-versao.ts#aoMudarRetirada` (hoje não faz nada).
  - B: `analise/consultas-retiradas.ts` (`CartaoAnaliseRetirada`, `FilaAnaliseRetiradas`, `filaDeAnaliseRetiradas` vazia; a B pode **acrescentar** campos ao cartão, `id` fica); `acabamento/alertas-devolucoes.ts#retiradasComAnaliseParada` e `#retiradasDecididasNaoGuardadas` (vazias). **Refinamento do §11.3:** as duas devolvem **ids** de retirada (como as da devolução), não códigos. `[codigo]/secoes/SecaoAnaliseRetirada.tsx` e `SecaoLinhaDoTempoRetirada.tsx` (`{ retiradaId; codigo }`, async, hoje `null`).
  - C: `components/chat/ConversaRetirada.tsx` (`{ retiradaId; codigo; podeResolver }`, client, hoje `null`).
- Rótulos (`historico/rotulos/retiradas.ts`): os sete do §8.1. `retirada_reaberta` continua em `rotulos/correcoes.ts`.
- Planilha (`planilha/dominio.ts`): `RF_AGUARDANDO_ANALISE` "Retirada aguardando o Gestor" e `RF_AGUARDANDO_GUARDAR` "Retirada para guardar", grupo "Em andamento", tom `destaque` (o dos status equivalentes da devolução).
- Schema e 0027: `retiradasFull` (+ `fluxoVersao`, `enviadaAnaliseEm/Por`, `dadosVersao`, `decisaoVersao`, `analisadaEm/Por`, `analiseObservacao`, `editadaAposDecisaoEm`, `guardadaEm/Por`, `correcaoPedidaMotivo/Em`, `unique (id, empresa_id)`, CHECKs da §4), `itensRetiradaFull.semDefeito`, `conversasRetirada` e `mensagensRetirada` (exportadas por `@/db/schema`), índice `evidencias_retirada_tipo_uq` com `and not "origem_chat"`. SQL revisado à mão: `ADD VALUE IF NOT EXISTS`, `fluxo_versao` com default 1 e depois `SET DEFAULT 2`, e o `UNIQUE (id, empresa_id)` **antes** das FKs compostas do chat (o drizzle-kit o pôs no fim, o que falharia).

### 17.2 Fábricas (`tests/helpers/fabricas-retiradas.ts`)
- `criarRetiradaTeste(db, usuario, { itens, concluidaEm?, etiqueta?, empresaId? })`: agora grava `fluxoVersao: 1` explícito.
- `criarRetiradaV2(db, usuario, opcoes?)` → `{ id, codigo, itens: string[], fotos: { etiqueta, porItem: { [itemId]: { [tipo]: evidenciaId } }, guardado } }`. Opções: `situacao` (`ABERTA` padrão, `AGUARDANDO_ANALISE`, `AGUARDANDO_GUARDAR`, `CONFERIDA`); `itens` (padrão: 2 sem cadastro, quantidades 1 e 2; `semDefeito` por item); `empresaId`; `etiqueta`; `fotos` (`'todas'` = etiqueta + 12 por item, sem o Defeito no item "Sem defeito"; `'nenhuma'`; padrão `'nenhuma'` na ABERTA e `'todas'` nos outros); `situacaoFotos` (padrão PRONTA, hash final distinto por foto); `decisao` (`'BOM'`/`'PROBLEMA'` para todos, ou lista por item `{ destino, motivo? }`; Problema sem motivo = AVARIADO; o `destino` dado em `itens` vence); `operador`; `gestor` (`analisadaPor`; sem ele fica nulo); `enviadaAnaliseEm`; `analisadaEm` (ontem = guarda vencida); `guardado` (foto GUARDADO; padrão só na CONFERIDA). Envio = `dadosVersao: 1`; decisão = `decisaoVersao: 1`; CONFERIDA com `guardadaEm/Por`, `concluidaEm` e `entrouNaPlanilhaEm` só no Bom. Não grava eventos.
- `fotoRetiradaTeste(db, { retiradaId, itemId?, tipo, situacao?, usuarioId? })`: uma evidência falsa (para "item com 11", foto `PROCESSANDO`, `FALHOU`…).

### 17.3 Donos de arquivo: o que mudou em relação à §12.6
- `retiradas/retiradas.ts` (A): a F0 mudou **uma linha** em `criarRetirada` (`fluxoVersao: FLUXO_DAS_RETIRADAS` no insert). Sem ela, o default 2 do banco faria toda retirada nova nascer v2 já no deploy, sem a chave. O teste com `vi.mock` 1 e 2 continua sendo da A.
- `acabamento/alertas-devolucoes.ts` (B): a F0 acrescentou os dois esqueletos de alerta (para o manifesto).
- `analise/consultas-retiradas.ts` (B): criado pela F0 como esqueleto.
- `empresas/escopo.manifesto.ts` (F0): registradas `filaDeAnaliseRetiradas`, `retiradasComAnaliseParada`, `retiradasDecididasNaoGuardadas` (B); `listarFilaBancada` passou a incluir `f.retiradas` (A); a linha da `caixaDeEntrada` (C) lê `retiradaId ?? devolucaoId`: **a linha de retirada da caixa da Frente C tem de trazer `retiradaId: string`**. `midia/recepcao.ts` saiu de `A_MIGRAR` (o despachante usa `exigirAcessoRetirada`); `retiradas/retiradas.ts` continua lá para a A tirar.
- `empresas/vazamento.int.test.ts` (F0): retiradas v2 nos quatro estados, espelhadas em A e B, enviadas e decididas ontem (entram nos alertas); toda função do manifesto tem de dar A e B disjuntos e nenhum id da outra empresa.
- Testes novos da F0: `src/db/migracao-e35.int.test.ts`, `src/modules/midia/recepcao-retirada.int.test.ts` (o despachante, com `autorizarEnvioRetiradaV2` e `aoMudarRetirada` trocados por espiões: continua valendo depois da A).

### 17.4 Para lembrar
- `npm run test:e2e:v2r` = `FLUXO_DAS_NOVAS=2` e `FLUXO_DAS_RETIRADAS=2` (a produção depois do deploy da E35). `test:e2e:v2` continua só com as devoluções.
- Com a 0027, **retirada de outra empresa** passou a dar 404 também no upload v1 (D18): teste que manda foto de retirada com Operador sem vínculo à empresa precisa vincular (`criarUsuarioDaEmpresa`).
- Teste do fluxo 1 da retirada que cria a retirada pelo código de produção (`criarRetirada`) precisa fixar a chave em 1, senão quebra com `FLUXO_DAS_RETIRADAS=2`: `vi.mock('@/modules/retiradas/dominio', ...)` com `FLUXO_DAS_RETIRADAS: 1` (como em `retiradas.int.test.ts`), ou `update ... set fluxo_versao = 1` logo depois de criar (como em `midia/tus.int.test.ts`). O mesmo padrão da a2ee9f8 para `FLUXO_DAS_NOVAS`.
- Estado da bateria no fim da Frente 0: unitários 1591/1591 (padrão e com as duas chaves em 2); integração 1119/1119 no padrão e com as duas chaves em 2; e2e `retirada-full` e `retirada-destino` 16/16 no padrão e em `test:e2e:v2`. `test:e2e:v2r` ainda não vale: as fotos v2 da retirada são esqueleto (501) até a Frente A.
