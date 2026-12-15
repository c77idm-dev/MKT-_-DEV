# Retirada do Full no Recebimento (design curto)

Aprovado pelo usuário em 16/11/2026. É a melhoria 3 das 5 tiradas dos vídeos do adm (transcrição, vídeo 1: "essa etiqueta aqui é uma retira do Full").

## Por quê
Uma "retirada do Full" é **mercadoria da empresa voltando do armazém do Mercado Livre para o estoque**. Não é devolução de cliente. Esses pacotes chegam na bancada misturados com as devoluções. Hoje, quando o operador bipa a etiqueta, o sistema não acha o rastreio e oferece "Registrar pacote não identificado", o que criaria uma devolução falsa (etapas, NF, alertas).

O usuário quer as três coisas: **avisar** o operador que não é devolução, **registrar** a chegada e **conferir** os itens.

## O que muda
1. **Entrada no Recebimento** (`src/app/(app)/fluxo/recebimento/`):
   - Quando o código lido não é de nenhuma devolução, o cartão "Rastreio não encontrado" ganha um segundo botão: **"É retirada do Full (não é devolução)"**. O botão "Registrar pacote não identificado" continua.
   - Um atalho fixo na tela do Recebimento, **"Retirada do Full"**, abre uma retirada nova pedindo o código da etiqueta (câmera ou digitação).
2. **Tela da retirada** (`/fluxo/retiradas-full/[codigo]`, código `RF-000001`):
   - Aviso no topo: **"Isto não é devolução. Confira os itens e guarde no estoque."**
   - **Foto da etiqueta**, obrigatória para concluir, pela mesma captura, compressão e fila offline das fotos da conferência.
   - **Bipar produto:** o leitor de código de barras que já existe lê o EAN. Se o EAN está no cadastro, soma 1 ao produto. Se não está, pede uma descrição curta e soma num item "sem cadastro".
   - Cada item tem − e +, e "Remover" com segundo toque.
   - **Foto opcional** por item (zero ou uma).
   - **"Concluir retirada"** fica no rodapé fixo e exige a foto da etiqueta e pelo menos 1 item. Concluída, a retirada fica **Conferida** e só leitura.
3. **Lista "Retiradas do Full"** (`/fluxo/retiradas-full`): cartões com código RF, data, código da etiqueta, situação (Aberta ou Conferida), total de itens e quem recebeu. Tem link a partir do Recebimento.
4. **Separada das devoluções:** não entra nas 5 etapas, na Busca Avançada, na NF, no ML, nos lotes nem nos alertas.
5. **Ponte com a melhoria 4:** os itens de uma retirada **Conferida** são entrada de estoque, e a lista da melhoria 4 (o que lançar no ERP) vai lê-los. Esta melhoria só deixa os dados prontos (produto, quantidade, data de conclusão).

## Modelo de dados (novo; migração `melhoria3_retirada_full`)
- `retiradas_full`: `id uuid`, `codigo` (sequência RF), `codigo_etiqueta` texto, `situacao` (`ABERTA` | `CONFERIDA`), `recebida_por` → usuários, `recebida_em`, `concluida_em`, `criado_em`.
- `itens_retirada_full`: `id`, `retirada_id`, `produto_id` (pode ser nulo), `ean_lido`, `descricao` (obrigatória quando não há produto), `quantidade` int > 0.
- Evidências: reaproveitar a tabela de evidências com uma referência à retirada, ou uma tabela própria simples. **Decisão de quem implementa**, desde que use o mesmo armazenamento, os mesmos links de 10 minutos e a mesma fila offline.
- Histórico: eventos com o prefixo `retirada_full_` (criada, item incluído, concluída), em `src/modules/historico/rotulos/` (arquivo novo `retiradas.ts`, exportado como os outros).

## Permissões (spec §6.9)
- Operador e Gestor (`operar_devolucoes`): criam, conferem e concluem.
- Todos (`ver_listas`): veem a lista e o detalhe.
- Fiscal: só vê.

## Restrições
- Celular primeiro: 390×844, sem rolagem lateral, cartões, uma coluna, botão principal no rodapé fixo, alvos de 44 px ou mais, botões de captura de 56 px, erro em `role="alert"` com foco.
- Nada de dados de comprador (não há comprador). Nenhuma dependência nova.
- Testes: unidade (somar e subtrair itens, EAN sem cadastro, regras de concluir), integração (criar a partir de um código não encontrado; bipar um EAN do cadastro e um sem cadastro; concluir sem foto ou sem item é recusado; a retirada não aparece nas listas de devoluções; permissões) e e2e nos projetos `computador` e `celular` (do "Rastreio não encontrado" até "Conferida", com a câmera falsa).

## Abordagens consideradas
- **Registro próprio, fora das devoluções (escolhida):** não suja as etapas, a NF nem os alertas.
- **Devolução com uma marca "Full":** cada tela e cada regra teria de saber pular essa marca, um risco alto de vazar para a NF e para o ML.
- **Só um aviso, sem registro:** perde a conferência e a ponte com o ERP, e o usuário pediu os três.

## Depois, com a conta do ML ligada (fora desta melhoria)
- Tentar reconhecer sozinho que a etiqueta é de retirada do Full e trazer os itens esperados para conferir contra o que chegou.

## Notas da implementação
- **Evidências:** a tabela `evidencias` foi reaproveitada.
  - `devolucao_id` passou a aceitar nulo, e entraram `retirada_id` e `item_retirada_id`.
  - A regra `evidencias_dono` (`num_nonnulls(devolucao_id, retirada_id) = 1`) exige exatamente um dono.
  - Por isso a foto da retirada usa o mesmo tus, a mesma fila offline do celular, o mesmo processamento (carimbo com o código RF e SHA-256), o mesmo armazenamento e os mesmos links de 10 minutos.
  - O histórico das fotos vai para a entidade `retirada_full`, com as chaves `evidencia_*` que já existiam.
- **Tipos das fotos:**
  - a foto da etiqueta é `FOTO_1_ETIQUETA`, sem item;
  - a foto opcional do item é `FOTO_3_PRODUTO`, com `item_retirada_id`;
  - na retirada, qualquer outro tipo, vídeo inclusive, é recusado.
  - **(extra, 11/12) Vídeo de Prova na Retirada do Full do processo novo (`fluxo_versao = 2`), pedido do usuário:** a retirada pode trazer devoluções de clientes, então cada item ganhou o seu Vídeo de Prova (`VIDEO_PROVA` com `item_retirada_id`, um por item pelo índice `evidencias_item_retirada_tipo_uq`). O fluxo 1 não muda: lá o vídeo continua recusado, com a mesma resposta de antes.
    - Aceito só com item, nas mesmas situações das 12 fotos do item (Aberta, Aguardando análise e Aguardando guardar; refazer depois do envio é edição, como as fotos). Mesmos limites e mensagens da devolução: arquivo `video/*`, até 300 MB ("Vídeo grande demais (máximo 300 MB). Grave em 1080p, com até 2 minutos."), conversão pelo ffmpeg (`midia.transcodificar`) e apagado pelo prazo de guarda junto com as outras mídias da retirada. O resto continua recusado (deny por padrão).
    - Obrigatoriedade pela configuração "Vídeo de Prova obrigatório" (Configurações › Conferência e mídias). "Sempre": o Operador só envia para o Gestor analisar quando todo item tem o vídeo (a tela lista "Item n (...): falta o Vídeo de Prova" e o servidor recusa o envio sem ele). "Só quando alguma unidade for Estoque Problema ou ausente": aplica a mesma regra da devolução (`videoExigido`), mas na retirada o Operador não marca unidade ausente nem problema (quem decide o estoque é o Gestor, depois do envio), então nesse modo o vídeo da retirada é opcional. Como na devolução, o vídeo precisa ter subido e não ter falhado; não precisa estar convertido para enviar.
    - O Operador grava (ou escolhe o arquivo) no quadro "Vídeo de Prova" do painel das fotos de cada item ("Obrigatório nesta retirada." ou "Opcional nesta retirada."); o cartão do item diz "Vídeo de Prova: enviado", "falta" ou "opcional". O Gestor e o Fiscal veem o vídeo de cada item na análise da retirada; o Operador o vê no só leitura da retirada conferida.
- **A mesma etiqueta:** se ela já tem uma retirada Aberta, abrir de novo devolve essa. Toque duplo, ou o botão do Recebimento e o atalho usados juntos, não criam duas.
- **EAN:** é procurado no cadastro sem os zeros à esquerda, como na conferência. O mesmo EAN "sem cadastro" soma no item que já existe, sem pedir a descrição de novo.
- **Limites:**
  - a quantidade de cada item vai de 1 a 9999: o "−" para em 1, e para tirar o item usa-se "Remover";
  - a descrição curta tem de 1 a 120 caracteres.
- **Fila do aparelho:**
  - "Remover" descarta antes as fotos do item que ainda estão na fila;
  - "Concluir retirada" espera as fotos dos itens que ainda estão subindo;
  - as fotos que o servidor recusou de vez saem do aparelho ao concluir.
- **(extra)** Link discreto "Retiradas do Full" no Fluxo, para quem não passa pelo Recebimento (o Fiscal).
- **Prazo de guarda:** as fotos das retiradas não entram no prazo de guarda (midia.retencao, por devolução); fica para depois, se o volume pedir.

## A empresa da retirada nova (extra, 11/12)
Pedido do Nathan: a RF-000013 foi aberta na IDMSHOP, mas era da GENERAL. As sacolas do Full vêm com um código escrito à mão pelo armazém (MEGADINO = ISTIJO, GENERAL = IDMS, IDMSHOP = JK, BIOCICLO = POBE; HOW sem código) e o Operador leu "IDMS" como IDMSHOP. Antes, a retirada nascia na empresa ativa do seletor do topo.
- **A empresa vem da tela, nunca do topo.** Depois da etiqueta (atalho "Retirada do Full" e "É retirada do Full" da Bancada), "De qual empresa é esta sacola?". `criarRetiradaAcao` recusa o formulário sem `empresaId` ("Escolha a empresa da retirada antes de abrir.") e confere o acesso como antes (`empresaParaCriar`, `criarRetirada`). Quem tem uma empresa só já a vê escolhida ("Empresa: X" e "Abrir retirada na X").
- **"Tem etiqueta amarela":** o ID do pedido da etiqueta amarela (16 dígitos começando com 2000; câmera, leitor ou digitado). O número do QR é o do triage (13 dígitos começando com 1000) e qualquer outro texto não vai ao servidor: "Esse é o número do triage (o do QR). Digite o ID do pedido, o número que começa com 2000." O servidor lê `GET /orders/{pedido}` na conta do ML de cada empresa que a pessoa acessa e que recebe registro (ativa, fora do balde), 3 contas ao mesmo tempo, 8 s por conta (`empresa-pelo-pedido.ts`). Só a conta dona responde 200 (as outras, 403 `order_not_belongs_to_caller`/`not_owned_order`). Uma dona: ela (mesmo que outra conta não tenha respondido). Nenhuma, com todas respondendo: "Este pedido não é de nenhuma empresa que você acessa…". Sem dona e alguma conta sem resposta (fora do ar, 429, prazo): "Não deu para consultar o Mercado Livre agora…". Em todos esses casos a tela oferece o código da sacola. O número da etiqueta da sacola não serve (`/shipments/{n}` dá 404 nas contas, produção 11/12).
- **"Sem etiqueta amarela":** "Qual código está escrito na sacola?", um botão por empresa com código e "Sem código escrito" (a única empresa sem código, ou a lista delas). Sem nenhum código cadastrado, a lista simples das empresas.
- **Código da sacola:** coluna `empresas.codigo_sacola` (migração `empresas_codigo_sacola`): opcional, letras e números em maiúsculas, até 12 (CHECK), único entre as empresas quando preenchido (índice parcial). O Gestor preenche em Configurações › Empresas; a migração não preenche nada.
- **Dentro da retirada:** quando o pedido da etiqueta amarela não é da conta da empresa da retirada, o pedido é procurado nas outras empresas que a pessoa acessa; achada a dona: "O pedido N é da empresa GENERAL, não da IDMSHOP. Peça ao Gestor para mudar a empresa desta retirada (Corrigir › Mudar de empresa)." O Gestor ganha o botão que abre o Corrigir no "Mudar de empresa". Sem dona no acesso, a mensagem de antes.
- **Onde a empresa aparece:** no topo da retirada e nos cartões da lista, "Empresa: GENERAL · sacola IDMS".

## Motivo do cliente no item (extra, 14/12)
Pedido do usuário: no fluxo 2 da Retirada do Full, o Operador vê o que o cliente reclamou, como no quadro "Motivo do cliente" da conferência da devolução. O fluxo antigo (1) não muda.
- **Pedido da etiqueta amarela no item (opcional):** cada item da retirada Aberta tem "Tem etiqueta amarela? Informar o pedido" (câmera, leitor ou digitado; "#" e espaços saem). Só o ID do pedido (16 dígitos começando com 2000); o número do triage (o do QR) é recusado com a mesma mensagem da etiqueta amarela da retirada (`empresa-da-sacola.ts`). Grava em `itens_retirada_full.pedido_ml` (nulo ou `^2000[0-9]{12}$`, CHECK). Dá para trocar e tirar enquanto o item é editável (retirada Aberta). Cada mudança vai ao histórico ("Pedido da etiqueta amarela do item": "pedido N", "pedido trocado de A para B", "pedido tirado (era A)"). Juntar linhas guarda o pedido de uma delas (o da que fica vence); a linha nova do separar nasce sem pedido.
- **O Gestor, em qualquer situação (extra, 14/12, depois do deploy):** a RF-000013 já estava em Aguardando guardar e o campo do Operador não aparecia. Em "Corrigir (Gestor)", "Pedido da etiqueta amarela dos itens" deixa o Gestor (`administrar`) informar, trocar ou tirar o pedido de cada item na Aberta, Aguardando análise, Aguardando guardar e Conferida (`pedido-gestor.ts`, como o "Mudar de empresa"), sem motivo: o histórico guarda o antes, o depois, a situação e quem mudou. Mesma validação e mesmo escopo; só o fluxo 2; a apagada é recusada; a decisão, as fotos e o `dados_versao` não mudam. O Operador continua só na Aberta. Sem reclamação achada, adianta a busca das antigas como a tela do Operador. Antes do primeiro envio, o Gestor e o Fiscal veem os itens (com o quadro) no lugar da análise, que ainda não existe.
- **O quadro:** com o pedido, o item mostra o mesmo `QuadroMotivoCliente` da conferência (o motivo da reclamação, o "Motivo do cliente" anotado na devolução ligada quando diz outra coisa, e "O que o cliente disse"). Também na análise do Gestor, por item, e na retirada só leitura. Sem reclamação: "Reclamação ainda não encontrada para este pedido."; enquanto a busca das antigas não terminou para a conta da empresa: "Reclamação ainda não encontrada. A busca das reclamações antigas no Mercado Livre ainda está terminando: abra a retirada de novo mais tarde."
- **A reclamação pelo pedido:** `reclamacoes_ml.pedido_id` (o `resource_id` da reclamação quando `resource` = "order"; índice). A sincronização grava o pedido de toda reclamação que lê; a leitura sem o campo dá nulo e nunca apaga o que já se sabia. Vale a reclamação mais recente (`atualizada_no_ml_em`, depois `sincronizada_em`).
- **Só da empresa da retirada:** a reclamação da conta do ML da empresa (`empresas.conta_bitbrain`) ou, a reclamação sem conta (modo api, linhas antigas), quando a devolução ligada a ela é da mesma empresa. A leitura vem depois de `exigirAcessoRetirada` (manifesto do escopo).
- **As reclamações antigas (~2.445, gravadas antes da coluna):** a rota do Bitbrain não busca reclamação por pedido, então cada uma é relida (`GET /post-purchase/v1/claims/{id}`) pela tarefa `ml.pedidos-reclamacoes` (emenda E37): uma por conta, até 540 por tarefa, uma leitura por segundo (60 por minuto), no máximo 9 min, as mais recentes primeiro. `reclamacoes_ml.pedido_lido_em` marca a lida (com ou sem pedido): nada é lido duas vezes e a tarefa pode parar e voltar. 404/403 e resposta fora do formato contam como lida sem pedido; 429, 5xx e rede param o lote e a tarefa tenta de novo. Quem pede: a varredura (a cada 15 min, só para a conta que ainda tem reclamação sem leitura) e a tela, quando o pedido informado não acha a reclamação e a busca ainda não terminou (só adianta a vez; a tela nunca espera o ML). Tempo estimado: ~41 min de leituras, cerca de 1 hora no total depois do deploy.
- **A mediação do ML, o chat do pós-venda e o motivo inteiro (extra, 14/12, depois do deploy):** na RF-000013 (Wahl, pedido 2000019276477104, reclamação 5605034619, em mediação) o quadro dizia só "Chegou bem" e nenhuma mensagem: as 8 mensagens da reclamação eram da mediação do ML e da loja (a primeira da mediação repete a queixa: a máquina do kit não funciona), e o comprador só falou no chat da compra. Emenda E38:
  - **Mensagens da reclamação com quem escreveu:** cada mensagem guardada tem o papel, `comprador` (`complainant`/`buyer`) ou `mediador` (`mediator`); a da loja (`respondent`) nunca é guardada. Ficam as 10 mais recentes e sempre a primeira da mediação. O quadro rotula cada uma "Cliente" ou "Mediação do ML"; o título do grupo é "O que o cliente disse (N mensagens)" ou, com a mediação, "O que o cliente e a mediação do ML disseram (N mensagens)". A linha gravada antes do papel conta como do comprador.
  - **(15/12, pedido do usuário) No quadro, da mediação só o trecho do motivo:** fica só a 1ª mensagem da mediação, cortada logo depois do "Número da reclamação: …" (é ela que repete a queixa do comprador); as outras mensagens da mediação (soluções, prazos, conversa com a loja) não aparecem. Sem o "Número da reclamação" no texto, a 1ª fica inteira. As do comprador não mudam. O negrito do ML (`**assim**`) aparece em negrito, sem os asteriscos. Só na tela: o que está gravado não muda.
  - **Chat do pós-venda:** o que o comprador escreveu no chat da compra (`/messages/packs/{pack_id}/sellers/{seller}?tag=post_sale&mark_as_read=false`, caminho 16, pedido novo ao Bitbrain: `docs/integracao/bitbrain-rota-devolucoes.md`) aparece no mesmo quadro, em grupo separado "Chat do pós-venda (N mensagens)" (recolhido quando há mensagens da reclamação, para o quadro não empurrar a conferência para fora da primeira tela). Só o comprador, no máximo 10, 2000 caracteres cada. `mark_as_read=false` é obrigatório (o atendimento não perde o aviso). Lido na sincronização (reclamação com devolução) e na leitura na hora. Enquanto a rota responder 403, nada aparece e nada é registrado como erro.
  - **Releitura das mensagens:** a tarefa `ml.pedidos-reclamacoes` também relê as mensagens das reclamações com `reclamacoes_ml.mensagens_lidas_em` nulo (nunca lidas, porque a sincronização veio antes de o Bitbrain liberar o caminho 15, ou lidas na forma antiga, só do comprador): mesmo ritmo, mesma ordem, pode parar e voltar. Lidas: grava e marca. 404 e formato: marca sem mexer no que estava gravado. 403 do caminho: as mensagens da conta ficam para a próxima rodada (os pedidos seguem). 429, 5xx e rede: a tarefa tenta de novo. Tempo estimado: ~2.445 leituras, ~41 min de chamadas, cerca de 1 h a 1 h 15 no total depois do deploy.
  - **Leitura na hora:** quando o Operador ou o Gestor salva o pedido do item e a reclamação achada ainda não teve as mensagens lidas na forma nova ou o chat lido, o sistema lê só essa reclamação ali mesmo, com no máximo ~8 s de espera. Falhou ou passou do prazo: salva igual e a releitura lê depois.
  - **O motivo inteiro:** o texto do motivo junta o detalhe, a descrição e o nome (quando o nome não é código) do `GET /post-purchase/v1/claims/reasons/{id}`, sem repetir o que um já diz, separados por " — ". O cache de motivos é esvaziado (migração 0038) e cada código é pedido de novo, uma vez, pela sincronização ou pela releitura.
- **Limite conhecido:** no modo bitbrain, a reclamação antiga sem conta (anterior ao Bitbrain) não é relida; ela só ganha o pedido se a sincronização a ler de novo.
