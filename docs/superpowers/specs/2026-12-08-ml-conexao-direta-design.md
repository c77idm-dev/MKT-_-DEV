# Conexão direta com o Mercado Livre, conta por conta (extra)

Data: 08/12/2026. Situação: desenho para aprovação do usuário. Nada construído.

## 1. O que o usuário pediu e por quê

"Quero conexão direta com o ML, sem o Bitbrain. Depois que conseguirmos conectar direto no ML, aí largamos a conexão com o Bitbrain."

Hoje a produção roda com `ML_CONECTOR=bitbrain`: as 5 contas do ML são lidas pela rota do Bitbrain, com o app do Bitbrain. O sistema passa a ter o seu próprio app no ML e cada conta é autorizada direto nele. O Bitbrain continua funcionando até a última conta migrar; a retirada dele é outro trabalho, depois.

## 2. Objetivos, o que fica de fora e o que seria fracasso

Objetivos:

- Cada conta do ML pode ser ligada direto ao ML, uma de cada vez, sem parar as outras.
- A conta ligada direto lê tudo o que lê hoje (reclamações, devoluções, vendas, envios, anúncios, nota fiscal, pedido da etiqueta amarela) sem passar pelo Bitbrain.
- Voltar uma conta ao Bitbrain é um toque do Gestor, sem publicar nada.
- A conta ligada direto pode, quando o Gestor ligar o envio, mandar ao ML pelo sistema a resposta "OK" (sozinha, ao concluir) e a contestação (quando o Gestor toca em "Revisar e enviar"). Hoje, no Bitbrain, as duas são dadas à mão no site do ML.
- A conta ligada direto recebe os avisos do ML (reclamação nova ou alterada) na hora, sem esperar a varredura de 15 minutos.

Fora deste trabalho:

- Tirar o Bitbrain do código, do banco e do servidor (etapa seguinte, só com as 5 contas diretas e estáveis).
- Trocar o nome `conta_bitbrain` / `contas_bitbrain` no banco e no código.
- Cadastrar conta do ML que não está na lista do Bitbrain (fica para a etapa de retirada).
- As Retiradas do Full pela API do ML (a cota própria pode ajudar; é outra investigação).

Seria fracasso, mesmo funcionando:

- Uma devolução mudar de empresa, duplicar ou perder a ligação com a reclamação por causa da troca.
- Uma resposta ir ao ML sem o Gestor ter ligado o envio automático daquela conta.
- O Gestor autorizar a conta errada do ML e as devoluções de uma loja caírem em outra empresa.
- Token ou dado pessoal do comprador aparecer em log, tela ou histórico.

## 3. Como é hoje (o que o código faz)

- `ML_CONECTOR` escolhe um modo para o servidor inteiro: `api` (direto), `bitbrain` ou `falso` (`src/modules/mercado-livre/config.ts`).
- Modo `api`: OAuth com PKCE opcional, tokens cifrados em `contas_marketplace`, renovação a cada 5 h, avisos em `/api/ml/notificacoes`. Aceita **uma** conta: `conectarConta` recusa outro vendedor (`contas.ts:69-74`), e três consultas usam `limit 1` (`contas.ts:43-60`, `fabrica-conector.ts:27-31`, `notificacoes.ts:32-36`). `desconectarConta` apaga todas as contas do canal. `tokenValido` e `renovarContasAVencer` já servem para várias contas.
- Modo `bitbrain`: a lista de contas vem do Bitbrain e fica em `contas_bitbrain` (chave `empresa`, por exemplo `megadino-2`; tem `seller_id`). Essa chave está em `empresas.conta_bitbrain`, `reclamacoes_ml.conta` e `vendas_ml.conta`. A varredura vai conta por conta e enfileira `{claimId, conta}`.
- As rotas do ML ficam no `ConectorML`, igual nos dois modos; só o transporte muda (`ClienteML`: direto ou pelo Bitbrain). O Bitbrain só faz GET: `post` e `postArquivo` lançam `ErroRespostaManual`.
- Onde o código se divide pelo modo global: fábrica do conector (`fabrica-conector.ts:88`), tarefas (`tarefas.ts:33,108,133`), vendas pendentes (`vendas-pendentes.ts:128`), resposta "OK" (`resultado.ts:370`), contestação (`contestacoes.ts:313,449`), respostas à mão (`respostas-manuais.ts:20`), alertas (`acabamento/alertas.ts:41,48,57`), telas (`configuracoes/mercado-livre`, `contestacoes`, `contestacoes/[id]`).
- No modo `bitbrain` o aviso do ML é gravado mas não vira tarefa, porque `contas_marketplace` está vazia.
- O envio automático ("OK" e contestação com anexos) existe e tem testes com o ML falso. **Nunca rodou contra o ML de verdade**: a produção sempre usou o Bitbrain.

## 4. Caminhos considerados

1. **Conta por conta (escolhido pelo usuário em 08/12).** A chave da conta não muda. A conta com autorização direta usa o ML direto; as outras seguem no Bitbrain. Volta por conta. Custo: o código convive com os dois transportes por um tempo.
2. **Virada única.** O modo `api` passa a aceitar várias contas e o servidor troca de modo de uma vez. Menos código de convivência, mas uma falha atinge as 5 contas e a volta é do servidor inteiro. Além disso, no modo `api` a `conta` das reclamações é nula e as devoluções novas cairiam no balde "A classificar".
3. **Refazer o cadastro de contas antes.** Tira o nome "bitbrain" do banco primeiro. Mais limpo, mas migra todas as tabelas antes de qualquer ganho e aumenta o risco da troca. A limpeza fica para a etapa de retirada.

## 5. Desenho

### 5.1 Regra central: o transporte é da conta, não do servidor

- `ML_CONECTOR=bitbrain` continua na produção e passa a significar "a lista de contas vem do Bitbrain". Nenhum valor novo de `ML_CONECTOR`.
- Uma conta é **direta** quando existe uma linha em `contas_marketplace` (canal ML) com a chave dela na coluna nova `conta` (a mesma chave de `contas_bitbrain.empresa`, única). Sem linha, a conta usa o Bitbrain. A ligação é pela chave, não pelo `seller_id`: o `seller_id` de `contas_bitbrain` é regravado a cada "Atualizar contas" e não tem índice único. Se o Bitbrain trocar o `seller_id` de uma conta já direta, a conexão direta não muda (os tokens são do vendedor gravado em `contas_marketplace`).
- Uma função só responde "qual o transporte desta conta" e outra "qual o transporte desta devolução" (pela `conta` da reclamação). Todo ponto da seção 3 que hoje pergunta o modo global, e que trata de uma conta ou de uma devolução, passa a perguntar a essas funções. Teste de arquitetura: fora de `config.ts`, da fábrica e dessas funções, ninguém compara `modo` com `'bitbrain'` para decidir comportamento por conta.
- **Sem volta automática ao Bitbrain** (decisão do desenho): conta direta com o token recusado fica em RECONECTAR, para de sincronizar e gera alerta. Não cai sozinha no Bitbrain, porque isso trocaria em silêncio a forma de responder ao ML. O Gestor reconecta ou toca em "Voltar ao Bitbrain".
- O botão de conectar direto só aparece quando o servidor tem `ML_CLIENT_ID`, `ML_CLIENT_SECRET`, `ML_REDIRECT_URI` e `CHAVE_CRIPTOGRAFIA`. Sem eles, publicar este trabalho não muda nada na produção.
- Os modos `api` e `falso` (servidor inteiro, uma conta) continuam como estão; o trabalho não os remove.

### 5.2 Conectar e desconectar

- O Gestor toca em "Conectar direto no ML" **na linha da conta**. O estado do OAuth (cookie cifrado, 10 minutos, preso ao Gestor) passa a guardar também a conta pedida.
- No retorno, o vendedor que o ML devolveu é comparado com o `seller_id` da conta pedida. Diferente: nada é gravado e a tela diz "Você entrou no Mercado Livre com outra conta (vendedor N). Para ligar a MEGADINO 2, saia do Mercado Livre neste navegador, entre com a conta dela e tente de novo." Vendedor que não está em nenhuma conta da lista: mesma recusa.
- Duas contas da lista com o mesmo `seller_id`: o botão de conectar é recusado nas duas, com "Duas contas da lista têm o mesmo vendedor do ML (N). Fale com o suporte antes de ligar direto." Antes da conta piloto, conferir na VPS que os 5 `seller_id` são diferentes.
- A conta desmarcada em "recebe devoluções" pode ser conectada, mas continua sem varredura e sem tarefa de aviso, como hoje; a linha mostra "Não recebe devoluções".
- Igual: os tokens são gravados cifrados com a chave da conta, a conta vira direta, sai um evento no histórico (quem, quando, conta) e uma varredura é pedida para ela.
- `conectarConta` deixa de recusar um segundo vendedor **no modo bitbrain**. No modo `api` a regra de uma conta continua.
- "Voltar ao Bitbrain" apaga só a linha daquela conta em `contas_marketplace` (segundo toque para confirmar), com evento no histórico. `desconectarConta` passa a receber a conta; no modo `api` segue apagando a única.
- `ultima_sincronizacao_em` da conta continua em `contas_bitbrain`, nos dois transportes, para a troca não refazer 30 dias de varredura nem deixar buraco.

### 5.3 Leitura

- A fábrica (`criarConectorML`), no modo bitbrain, resolve a conta como hoje (contexto ou devolução) e monta o cliente direto (`criarClienteML` com `tokenValido` daquela linha) quando a conta é direta; senão o cliente do Bitbrain. Quem chama não muda: varredura, sincronização da reclamação, vendas pendentes, nota fiscal, etiqueta amarela.
- As tarefas continuam com `{claimId, conta}` e a `conta` continua gravada nas reclamações e nas vendas. Nada cai no balde.
- A varredura inclui a conta direta mesmo com `disponivel = false` (esse campo diz só se o Bitbrain ainda lista a conta). Conta direta em RECONECTAR é pulada, sem derrubar as outras.
- A renovação de token (`ml.renovar-token`) passa a rodar no modo bitbrain quando há conta direta.
- O ML direto entrega dados do comprador que o Bitbrain cortava. O sistema continua gravando só os campos de hoje; a resposta crua não vai para log, erro nem histórico. Teste cobrindo isso.

### 5.4 Avisos do ML

- `/api/ml/notificacoes` acha a conta pelo `user_id` do aviso contra o `seller_id` de `contas_marketplace` e enfileira `{claimId, conta}` só se a conta estiver marcada em "recebe devoluções". Aviso de vendedor sem conta direta, ou de conta desmarcada: gravado, sem tarefa (como hoje).
- O filtro por `application_id` continua.

### 5.5 Respostas ao ML ("OK" e contestação)

- Coluna nova em `contas_marketplace`: envio automático, **desligado por padrão** (decisão do desenho, extra). Motivo: o envio nunca rodou contra o ML de verdade, e ligar a leitura direta não deve mudar sozinho o que vai para o ML.
- Conta direta com o envio desligado: tudo como hoje no Bitbrain ("OK" pendente, "Marcar como respondida", contestação respondida à mão no ML).
- Conta direta com o envio ligado: "OK" e contestação vão pelo conector, como o modo `api` já faz. O Gestor liga e desliga na linha da conta, com evento no histórico.
- "OK": o que já estava pendente para responder à mão (`resposta_pendente = 'OK'`) quando o envio é ligado continua à mão (o Gestor pode já ter respondido no ML). Só o "OK" das conferências concluídas depois vai sozinho.
- Contestação: nunca vai sem o toque do Gestor. Na conta com o envio ligado, a contestação que espera o Gestor mostra os dois caminhos: "Revisar e enviar" (o sistema manda) e "Marcar como respondida" (o Gestor já respondeu no ML). Por isso não há corte por data e a coluna é um booleano; ligar, desligar e ligar de novo não muda nada do que já foi respondido.
- Envio que não sai (o ML recusa, a conta está em RECONECTAR, ou a conta voltou ao Bitbrain com envio na fila): vira pendência à mão, igual ao Bitbrain ("OK" pendente ou contestação com "Marcar como respondida"), com o erro do ML na tela e no histórico, e entra no alerta "respostas para dar no ML". A tarefa não fica tentando para sempre e a resposta com prazo não some.
- "Marcar como respondida" passa a valer em toda conta do modo bitbrain, direta ou não.
- As telas de contestação e os alertas "respostas para dar no ML" passam a decidir pela conta da devolução, não pelo modo.

### 5.6 Tela (Configurações › Mercado Livre)

Cada conta da lista ganha a conexão e os botões. Celular primeiro:

```
MEGADINO 2                         [recebe devoluções ✓]
Vendedor 123456789
Conexão: Bitbrain
Última sincronização: há 4 min
[ Conectar direto no ML ]

BIOCICLO                           [recebe devoluções ✓]
Vendedor 987654321
Conexão: Direta no ML · conectada em 09/12 por Nathan
Última sincronização: há 2 min
Respostas ao ML: à mão            [ Ligar envio automático ]
[ Voltar ao Bitbrain ]

COMO                               [recebe devoluções ✓]
Conexão: Direta no ML · PRECISA RECONECTAR
[ Reconectar ]   [ Voltar ao Bitbrain ]
```

Abaixo da lista, um bloco "App do sistema no Mercado Livre" com a URL de retorno e a URL de avisos para copiar, e a lista do que falta no servidor quando faltar.

### 5.7 Alertas

- "Conta do ML precisa reconectar" conta as diretas em RECONECTAR e diz qual.
- "Conta do Bitbrain indisponível" ignora a conta direta.
- "Sincronização atrasada" segue por conta.

### 5.8 Banco

- Migração `0029`, só acrescenta em `contas_marketplace`: a coluna do envio automático (não nula, padrão falso) e a coluna `conta` (texto, nula no modo `api`, única quando preenchida, com referência a `contas_bitbrain.empresa`). O índice único `(canal, seller_id)` já existe.
- Nenhuma mudança em `reclamacoes_ml`, `vendas_ml`, `empresas`, `contas_bitbrain`.
- Volta de imagem: a imagem antiga, no modo bitbrain, ignora `contas_marketplace`; as contas voltam todas ao Bitbrain sem ajuste no banco.

## 6. O que o usuário faz (passo a passo comigo, um passo por vez)

1. Criar o app no ML (DevCenter): URL de retorno `https://<domínio>/api/ml/retorno`, URL de avisos `https://<domínio>/api/ml/notificacoes`, permissões de leitura e escrita com acesso offline, tópico de reclamações. O domínio é o da VPS de hoje; se o domínio mudar depois, troca-se a URL no app e no servidor, sem autorizar de novo.
2. Na VPS: pôr `ML_CLIENT_ID`, `ML_CLIENT_SECRET`, `ML_REDIRECT_URI` e conferir a `CHAVE_CRIPTOGRAFIA` no `.env.producao`; recriar web e worker.
3. Conta piloto (a de menor movimento): conectar, conferir uma varredura, uma devolução aberta pela tela, um aviso chegando. Deixar um dia.
4. Ligar o envio automático na piloto e acompanhar o primeiro "OK" e a primeira contestação de verdade.
5. Repetir nas outras 4 contas.
6. Com as 5 diretas e estáveis: abrir o trabalho de retirada do Bitbrain.

## 7. Testes

- Unidade e integração para: transporte por conta; conectar com conta certa, errada e desconhecida; segunda conta direta; voltar ao Bitbrain; varredura mista (uma conta direta, uma pelo Bitbrain, uma em RECONECTAR); aviso do ML enfileirando com a conta; renovação de token no modo bitbrain; envio automático desligado e ligado; pendentes antigos continuam à mão; alertas; dado pessoal fora de log.
- e2e no modo Bitbrain falso com uma conta direta falsa: a tela das contas (computador e celular), conectar, voltar, ligar o envio.
- A bateria de hoje (modo `api`, modo bitbrain, falso) continua verde sem mudança de comportamento.

## 8. Decisões do desenho (não vieram do usuário; ele confere ao aprovar)

- Sem volta automática ao Bitbrain quando o token cai (5.1).
- Envio automático por conta, desligado por padrão (5.5).
- Pendentes antigos continuam à mão quando o envio é ligado (5.5).
- A conta piloto é a de menor movimento (6).
- Envio que falha vira pendência à mão, com alerta (5.5).
- A contestação sempre espera o toque do Gestor; com o envio ligado ele escolhe entre o sistema mandar e marcar como respondida (5.5).
- A conta direta respeita o "recebe devoluções" (5.2, 5.4).
- A ligação da conta direta é pela chave da conta, não pelo vendedor; vendedor repetido na lista bloqueia a conexão (5.1, 5.2).
- `ML_CONECTOR` não ganha valor novo; a conta direta depende só das variáveis `ML_*` estarem no servidor (5.1).

## 9. Fica com quem constrói

- Nomes das funções, da coluna e dos eventos do histórico.
- Como o ML falso atende a conta direta nos testes do modo Bitbrain falso (só com `PERMITIR_FALSOS=1`).
- Ordem das frentes e divisão em equipes.
- Confirmar na documentação atual do ML: nomes das permissões e do tópico de avisos, e se a URL de retorno aceita o domínio de hoje.
