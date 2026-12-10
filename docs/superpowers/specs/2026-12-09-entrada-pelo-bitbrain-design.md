# Entrar nas Devoluções pelo Bitbrain (extra)

Data: 09/12/2026. Situação: desenho para aprovação do usuário. Nada construído.

## 1. O que o usuário pediu e por quê

O administrador quer o sistema de Devoluções como parte do Bitbrain. O sistema já é grande demais para ser refeito dentro dele. Então ele fica como está (código e banco próprios) e passa a viver "numa camada do Bitbrain":

- aparece no seletor do Bitbrain (clicar no nome "Bitbrain", onde ficam as outras opções de e-commerce);
- clicou em "Devoluções", entra direto, já logado;
- para acessar, a pessoa precisa ter conta no Bitbrain;
- o endereço fica no domínio do Bitbrain, "como um braço do Bitbrain".

## 2. Objetivos, o que fica de fora e o que seria fracasso

Objetivos:

- Quem está logado no Bitbrain entra nas Devoluções com um clique, sem segunda senha.
- O endereço das Devoluções passa a ser um subdomínio do Bitbrain.
- Papel (Gestor, Operador, Fiscal) e empresas de cada pessoa continuam definidos nas Devoluções, pelo Gestor.
- Quando o administrador decidir, uma chave liga "só entra com conta do Bitbrain".
- Conta desligada no Bitbrain perde o acesso às Devoluções em até 1 hora.

Fora deste trabalho:

- Refazer as Devoluções dentro do Bitbrain, juntar bancos ou juntar código.
- Mostrar telas das Devoluções dentro de uma página do Bitbrain (embutido).
- O Bitbrain definir papéis ou empresas das Devoluções.
- A sessão do Bitbrain derrubar a das Devoluções (a conferência de hora em hora já cobre a conta desligada). O contrário, sair das Devoluções derrubar a do Bitbrain, passou a valer para quem entrou pelo Bitbrain (seção 5.7, decisão de 10/12/2026).
- A leitura do ML: segue o trabalho da conexão direta, que é outro.

Seria fracasso, mesmo funcionando:

- Alguém entrar nas Devoluções com um passe copiado, repetido ou forjado.
- Uma conta do Bitbrain que o Gestor nunca liberou ganhar acesso sozinha.
- O Bitbrain fora do ar parar o recebimento de pacotes no galpão.
- O Operador do galpão ficar sem conseguir entrar no dia da troca.
- O cookie de sessão das Devoluções ficar visível para o Bitbrain, ou o do Bitbrain para as Devoluções.

## 3. Como é hoje

- As Devoluções têm login próprio (e-mail e senha), e os perfis Gestor, Operador e Fiscal, com vínculo de empresas por usuário. O e-mail é único e gravado em minúsculas (`src/db/schema/auth.ts`, `src/modules/auth/usuarios.ts`); a senha é obrigatória no cadastro.
- A sessão fica no banco (tabela `sessoes`, token em hash, 12 horas: `src/modules/auth/sessoes.ts`). Dá para encerrar uma sessão apagando a linha, e todas as de um usuário. O cookie `sessao` é `sameSite: 'lax'`, `secure` em produção e sem domínio pai.
- Não há middleware: cada página chama `exigirUsuario`, que redireciona para `/login` (`src/modules/auth/servidor.ts`). As rotas de API conferem a sessão por conta própria.
- O login de hoje não grava evento no histórico.
- Endereço de produção: `https://devolucoes.179-199-128-100.sslip.io` (carrega o IP da VPS).
- O Bitbrain já fala com as Devoluções num sentido: as Devoluções chamam a rota do Bitbrain com `BITBRAIN_URL` e `BITBRAIN_TOKEN`. Não existe nada no sentido de login.
- O código do Bitbrain é de outra equipe/sessão; o que for do lado de lá vira pedido (seção 6).

## 4. Caminhos considerados

1. **Passe assinado (escolhido).** O Bitbrain gera um passe curto e assinado e manda o navegador às Devoluções, que confere e abre a própria sessão. Cada lado faz uma peça pequena; os sistemas continuam separados; a sessão das Devoluções não depende do Bitbrain a cada clique.
2. **Dividir o cookie de sessão do Bitbrain** (cookie no domínio pai, lido pelo subdomínio). Menos passos na entrada, mas amarra as Devoluções ao formato da sessão do Bitbrain, exige consultar o Bitbrain a cada página e expõe o cookie de um sistema ao outro. Vai contra "o cookie de um não fica visível para o outro".
3. **Devoluções numa subpasta do domínio do Bitbrain** (`/devolucoes`). Exige reconstruir as Devoluções para viver em subpasta (links, rotas, uploads, avisos do ML) e o servidor do Bitbrain repassar o tráfego. Dias de trabalho e o mesmo problema de cookie do caminho 2.
4. **Refazer dentro do Bitbrain.** Descartado pelo usuário: grande demais.

## 5. Desenho

### 5.1 Endereço

- Subdomínio do Bitbrain, por exemplo `devolucoes.<domínio do Bitbrain>`, apontando para a VPS das Devoluções (registro de DNS do lado do Bitbrain).
- Na VPS: certificado e nginx para o nome novo; `APP_URL` e `ML_REDIRECT_URI` trocados no `.env.producao`.
- O endereço antigo (`sslip.io`) continua respondendo e redireciona para o novo, para não quebrar atalho salvo no celular do Operador.
- No app do ML: as duas URLs (retorno e notificações) passam para o endereço novo. As contas já autorizadas não precisam autorizar de novo. Se o subdomínio sair antes de ligar as contas direto, o ajuste é feito uma vez só.
- O cookie de sessão das Devoluções vale só para o subdomínio das Devoluções (sem atributo de domínio pai).

### 5.2 A entrada

**A tela (aprovada pelo usuário em 09/12, terceira versão do protótipo `prototipo-entrada-bitbrain.html`):**

- A tela de login do Bitbrain fica igual à de hoje. Única novidade: o emblema das Devoluções, menor, saindo de trás do emblema do Bitbrain, à direita. Ao passar o mouse ou focar, ele sai mais um pouco e mostra "Devoluções".
- Tocar nele troca os dois emblemas de lugar (Devoluções na frente, Bitbrain atrás) e a mesma tela vira o login das Devoluções: título "DEVOLUÇÕES", linha "parte do bitbrain", "Entre com a sua conta do bitbrain", botão "Entrar nas Devoluções". Mesmos campos, mesmo visual escuro, cor de destaque das Devoluções.
- Tocar no emblema do Bitbrain, agora atrás, volta à tela do Bitbrain.
- Usuário e senha são sempre os do Bitbrain. A tela é do Bitbrain nos dois modos; o que muda é para onde a pessoa vai depois de entrar.
- Cor das Devoluções no ecossistema, aprovada pelo usuário em 09/12 ("gostei desse tom de caixa, vamos deixar nessa cor o sistema por enquanto"): destaque `#c97a2e`, tom claro `#f0b775`. Vale para o emblema e para o login no modo Devoluções. O desenho do emblema (caixa) e o lado são provisórios.
- Situação: desenho aprovado pelo usuário em 09/12. O pedido ao Bitbrain vai para outra sessão do Claude (arquivo `pedido-bitbrain-entrada-devolucoes.md`).

**O caminho:**

1. A pessoa entra pela tela do Bitbrain no modo Devoluções (emblema), ou, já logada no Bitbrain, toca em "Devoluções" no seletor que abre ao clicar no nome "Bitbrain". Os dois apontam para a mesma rota do Bitbrain.
2. Essa rota, com a pessoa logada, gera o passe e redireciona o navegador para `https://devolucoes.<domínio>/entrar?passe=<passe>`.
3. `/entrar` confere o passe. Válido: encerra a sessão que o navegador já tiver (aparelho dividido no galpão: a pessoa que chega pelo Bitbrain não herda a sessão de outra), abre a sessão das Devoluções do jeito que o login de hoje abre, marcada como "aberta pelo Bitbrain", e redireciona para a tela inicial do perfil (Bancada para o Operador, Fluxo para o Gestor), numa URL limpa, sem o passe.
4. Inválido, vencido ou repetido: tela "Não foi possível entrar. Volte ao Bitbrain e toque em Devoluções de novo.", com o link para o Bitbrain. Nenhum detalhe do motivo na tela; o motivo vai para o log, sem o passe.

### 5.3 O passe

- Formato: JWT assinado com HMAC-SHA256 (HS256), com um segredo só para isso, de pelo menos 32 bytes aleatórios, guardado dos dois lados (`BITBRAIN_PASSE_SEGREDO` nas Devoluções). Não é o `BITBRAIN_TOKEN` de hoje.
- Campos:
  - `iss`: `bitbrain`
  - `aud`: `devolucoes`
  - `sub`: id do usuário no Bitbrain (texto, estável)
  - `email`: e-mail do usuário no Bitbrain
  - `nome`: nome para mostrar
  - `iat` e `exp`: validade de no máximo 60 segundos
  - `jti`: identificador único do passe
- As Devoluções recusam: assinatura errada, algoritmo diferente de HS256, `iss` ou `aud` diferentes, `exp` vencido, `iat` no futuro além de 30 segundos de folga de relógio, validade maior que 60 segundos, campo faltando.
- Uso único: o `jti` é gravado numa tabela nova na mesma transação que abre a sessão; `jti` repetido é recusado. Uma tarefa apaga os vencidos.
- O passe não vai para log, histórico nem erro de tela. A resposta de `/entrar` leva `Referrer-Policy: no-referrer` e `Cache-Control: no-store`. No nginx, a linha de log de `/entrar` não grava a query.

### 5.4 Quem é a pessoa nas Devoluções

- Primeiro acesso: o e-mail do passe é posto em minúsculas e procura-se o usuário ativo das Devoluções com esse e-mail (único no banco). Achou: grava o `sub` do Bitbrain nesse usuário (coluna nova) e entra.
- Se esse `sub` já estiver gravado em outro usuário, ou o usuário achado pelo e-mail já tiver outro `sub`: recusa com a tela de "sem acesso" e registra no log. O Gestor resolve na tela de Usuários (botão "Desligar do Bitbrain", que limpa o `sub`).
- Acessos seguintes: procura pelo `sub` gravado. Se a pessoa trocar de e-mail no Bitbrain, continua sendo ela.
- Não achou: tela "Sua conta do Bitbrain ainda não tem acesso às Devoluções. Peça a um Gestor para cadastrar o e-mail <e-mail>." Ninguém é criado sozinho. O Gestor cadastra o usuário como hoje (com o e-mail), escolhe perfil e empresas, e a pessoa entra pelo Bitbrain.
- Usuário inativo nas Devoluções: mesma tela de "sem acesso".
- O cadastro de usuário não muda: continua com e-mail e senha obrigatória. Na fase 2 a senha só serve na entrada de emergência.
- Cada entrada pelo Bitbrain gera evento no histórico (quem, quando), ligado ao usuário. É novo: o login com senha de hoje não grava evento e continua sem gravar.

### 5.5 Conta desligada no Bitbrain

- O Bitbrain oferece uma consulta "este usuário está ativo?" (seção 6), chamada pelas Devoluções com o `BITBRAIN_TOKEN` que já existe.
- Uma tarefa do worker, a cada 60 minutos, pergunta ao Bitbrain por cada usuário que tem sessão aberta pelo Bitbrain. "Inativo": todas as sessões desse usuário abertas pelo Bitbrain são apagadas; no próximo clique ele cai na tela de entrada. A conferência não roda dentro das requisições (uploads e arquivos não esperam o Bitbrain).
- O Bitbrain não respondeu, ou a consulta ainda não existe do lado de lá: a sessão continua até o prazo normal de 12 horas, e aí a pessoa entra de novo pelo Bitbrain (que exige a conta ativa). Uma queda do Bitbrain não derruba quem está trabalhando, e o pior caso de uma conta desligada é 12 horas, não para sempre.
- A sessão não é renovada pela conferência: vale o teto de 12 horas de hoje.
- A sessão aberta com senha (fase 1, e a entrada de emergência) não é conferida no Bitbrain.
- `BITBRAIN_URL` e `BITBRAIN_TOKEN` já existem na produção. Passam a ser usados também por esta consulta, e continuam necessários mesmo depois que a leitura do ML sair do Bitbrain. Sem eles, a entrada funciona e a conferência de 60 minutos fica desligada.

### 5.6 Duas fases

- **Fase 1: as duas entradas convivem.** A entrada pelo Bitbrain funciona e o login com senha das Devoluções continua. A tela de login das Devoluções ganha o emblema do Bitbrain saindo de trás do emblema das Devoluções (espelho da tela do Bitbrain); tocar nele leva ao login do Bitbrain no modo Devoluções. Nada muda para o Operador.
- **Fase 2: só pelo Bitbrain (feita, extra; decisão do usuário em 10/12/2026: "a única entrada e saída é pelo bitbrain").** Com `LOGIN_SO_PELO_BITBRAIN=1` no servidor, a tela de login das Devoluções deixa de existir. A chave só vale com a entrada ligada (segredo) e um `BITBRAIN_ENTRADA_URL` válido (`soPeloBitbrain` em `config-bitbrain.ts`); ligada com a configuração pela metade, vale como desligada (ninguém fica trancado). Com ela valendo:
  - Quem chega sem sessão vai para a entrada no Bitbrain (`urlDeEntradaNoBitbrain`), que leva ao login dele e volta com o passe. Um ponto só decide o destino, `destinoSemSessao`, usado por `exigirUsuario`, pela página inicial e pelo retorno do OAuth do ML (`/api/ml/retorno`). Sem a chave, `destinoSemSessao` é `/login`. As rotas de API continuam respondendo "não autorizado".
  - `/login` redireciona para o mesmo destino (com sessão, continua indo à página inicial do perfil). A ação `entrar` (senha) recusa com o erro genérico de credenciais, para ninguém entrar por requisição montada à mão.
  - "Sair", de qualquer sessão (senha ou Bitbrain), leva ao `/logout` do Bitbrain. `/entrar/falhou` e `/entrar/sem-acesso` só oferecem "Voltar ao Bitbrain".
  - Antes de ligar: cada usuário ativo precisa ter conta no Bitbrain com o mesmo e-mail daqui (a primeira entrada liga pelo e-mail, mesmo com a chave ligada). A tela de Usuários (com a entrada ligada) mostra o selo "Ainda não entrou pelo Bitbrain" em cada um e um aviso no topo com a contagem. A chave aceita `0` e `1` (ausente ou vazio = `0`); outro valor recusa na subida.
  - Publicado desligado; o usuário liga na VPS, sem imagem nova (roteiro: `docs/operacao/entrada-bitbrain.md`, passo 7).
- **Entrada de emergência (fase 2, feita).** `/entrada-de-emergencia`, sem link em lugar nenhum e com `robots: noindex`; sem a chave, `notFound()`. E-mail e senha, só para Gestor, para o caso de o Bitbrain estar fora do ar. Ação própria (`src/app/entrada-de-emergencia/acoes.ts`): mesmo limite por IP e mesmo `autenticar` do login; Operador ou Fiscal com a senha certa recebem o mesmo erro genérico (e contam como falha do IP), sem sessão. Sucesso: sessão de origem `senha` (não é conferida no Bitbrain, seção 5.5), evento `usuario_entrou_emergencia` ("Entrou pela entrada de emergência") ligado ao Gestor, e vai à página inicial. O evento vira o alerta "Entrada de emergência usada nas últimas 24 horas" (id `entrada_emergencia`, só Gestor, tom de atenção, link para Usuários, quantidade = eventos das últimas 24 h, detalhe com nome e data/hora de até 5 usos e "e mais N", sem IP nem e-mail), no mecanismo de `alertas-regras.ts`.
- **Operador na fase 2.** Precisa de conta no Bitbrain. Se ele não deve ver vendas, o Bitbrain precisa de um perfil que só mostra o item Devoluções. Decisão do administrador, na hora da fase 2.

### 5.7 Dentro das Devoluções

- O menu ganha "Voltar ao Bitbrain" (link para o Bitbrain).
- "Sair" encerra a sessão das Devoluções e, para quem entrou pelo Bitbrain (sessão com origem `bitbrain`, com a entrada ligada), leva ao `/logout` do Bitbrain, que encerra a sessão de lá e volta ao login dele. Decisão do usuário em 10/12/2026 ("ele está dentro do bitbrain"), no lugar do aviso de aparelho dividido da fase 1. O endereço vem só da configuração do servidor (origem de `BITBRAIN_ENTRADA_URL` + `/logout`); a CSP ganha a origem do Bitbrain em `form-action`. Sessão de senha, sem cookie ou entrada desligada: `/login`, como sempre.
- `/entrar` aceita um destino opcional só se for caminho interno (começa com `/`, sem `//` e sem domínio); fora disso, ignora.

### 5.8 Configuração

- `BITBRAIN_PASSE_SEGREDO`: o segredo do passe. Sem ele, `/entrar` responde "entrada pelo Bitbrain desligada" e o botão não aparece: publicar este trabalho sem a variável não muda nada.
- `BITBRAIN_ENTRADA_URL`: o endereço do Bitbrain que gera o passe (para o botão e para os redirecionamentos).
- `LOGIN_SO_PELO_BITBRAIN`: a chave da fase 2.

### 5.9 Banco

- Migração que só acrescenta: em `usuarios`, a coluna do `sub` do Bitbrain (única quando preenchida) e a data da última entrada pelo Bitbrain; em `sessoes`, a marca "aberta pelo Bitbrain"; e a tabela dos `jti` usados. `senha_hash` continua obrigatório.

### 5.10 Ordem de construção e VPS

- O domínio do Bitbrain e o caminho da rota do passe ainda não são conhecidos. Tudo é construído e testado com variáveis e com um Bitbrain falso; o subdomínio (DNS, certificado, nginx, `APP_URL`, URLs do app do ML) é a última etapa, quando o Bitbrain responder.
- A VPS é dividida com outros sistemas: valem as regras da VPS de `docs/superpowers/andamento.md`, e o passo a passo é feito com o usuário, um comando por vez.
- No nginx das Devoluções (`docker/nginx/devolucoes.conf`): um `location = /entrar` com os mesmos cabeçalhos de proxy do `location /` e um formato de log sem a query; e um segundo bloco `server` para o endereço antigo redirecionar ao novo. Só o arquivo das Devoluções muda; o log dos outros sites não é tocado.

## 6. Pedido ao Bitbrain (para a equipe/sessão de lá)

> **Devoluções no seletor do Bitbrain, com entrada sem senha**
>
> O sistema de Devoluções continua separado (código, banco e servidor próprios). Precisamos de quatro coisas do lado do Bitbrain.
>
> **1. DNS.** Um registro `devolucoes.<domínio do Bitbrain>` apontando para o IP `179.199.128.100` (registro A). O certificado é emitido do nosso lado.
>
> **2a. Emblema das Devoluções na tela de login do Bitbrain.** A tela de login fica como é hoje, com uma novidade: o emblema das Devoluções, menor, saindo de trás do emblema do Bitbrain. Tocar nele troca os dois de lugar e a tela vira o login das Devoluções (título "DEVOLUÇÕES", "parte do bitbrain", "Entre com a sua conta do bitbrain", botão "Entrar nas Devoluções"); tocar no emblema do Bitbrain volta. Usuário e senha são os do Bitbrain nos dois modos. Entrando no modo Devoluções, a pessoa vai direto para a rota do item 3, sem passar pelo painel. O modo também abre por endereço (por exemplo `/login?sistema=devolucoes`), para as Devoluções mandarem para lá quem chega sem sessão. Protótipo clicável aprovado pelo dono do produto: `prototipo-entrada-bitbrain.html` (vai junto com este pedido).
>
> **2b. Item "Devoluções" no seletor** (o que abre ao clicar no nome "Bitbrain", junto das outras opções), para quem já está logado. Aparece para quem tiver a permissão de ver Devoluções. Aponta para a rota do item 3.
>
> **3. Rota que gera o passe.** `GET /devolucoes/entrar` (o caminho pode ser outro; nos digam qual). Exige a pessoa logada no Bitbrain; sem login, manda ao login do Bitbrain e volta. Logada: gera um JWT HS256 e responde com redirecionamento 302 para `https://devolucoes.<domínio>/entrar?passe=<JWT>`.
> - Segredo: 32 bytes aleatórios ou mais, só para isso, combinado fora de canal aberto. Não usar o `DEVOLUCOES_TOKEN`.
> - Campos: `iss: "bitbrain"`, `aud: "devolucoes"`, `sub` (id do usuário no Bitbrain, texto, que nunca muda), `email`, `nome`, `iat`, `exp` (no máximo 60 segundos depois do `iat`), `jti` (único por passe, por exemplo UUID).
> - Um passe novo a cada clique. Não guardar o passe em log.
> - Se a rota receber `?destino=/caminho`, repassar igual: `…/entrar?passe=<JWT>&destino=/caminho`.
>
> **4. Consulta "usuário ativo?".** `GET <BITBRAIN_URL>/integracao/devolucoes/usuario?id=<sub>`, com o mesmo `DEVOLUCOES_TOKEN` das rotas atuais. Resposta `200 {"ativo": true}` ou `200 {"ativo": false}` (inclui usuário que não existe mais ou que perdeu a permissão de ver Devoluções). Chamamos no máximo uma vez por hora por pessoa logada.
>
> **Perguntas para vocês:**
> - Qual é o domínio do Bitbrain e o caminho final da rota do item 3?
> - O id do usuário é estável (não muda se ele trocar de e-mail)?
> - Dá para ter um perfil que só enxerga o item Devoluções (para o funcionário do galpão)?
> - Uma pessoa do Bitbrain pode estar em mais de uma organização? Se sim, o passe precisa dizer de qual.

## 7. Testes

- Unidade: validação do passe (assinatura, algoritmo, `iss`, `aud`, vencido, `iat` no futuro, validade maior que 60 s, campo faltando, texto que não é JWT); destino interno e externo.
- Integração: primeira entrada por e-mail grava o `sub`; segunda entrada pelo `sub` com e-mail trocado; e-mail desconhecido; usuário inativo; e-mail duplicado; `jti` repetido (inclusive duas entradas ao mesmo tempo com o mesmo passe: só uma abre sessão); reconferência (ativo, inativo, Bitbrain fora do ar, 24 horas sem confirmação); sem `BITBRAIN_PASSE_SEGREDO` nada muda; fase 2 manda ao Bitbrain; entrada de emergência só para Gestor, com evento e alerta.
- e2e (com um Bitbrain falso que gera passe): entrar pelo botão, cair na tela do perfil, "sem acesso", passe repetido, fase 2, celular e computador.
- A bateria de hoje continua verde com a variável ausente.

## 8. Decisões do desenho (não vieram do usuário; ele confere ao aprovar)

- Papel e empresas continuam nas Devoluções; o Bitbrain só diz quem é a pessoa.
- A ligação é pelo e-mail na primeira vez e pelo id do Bitbrain depois. Ninguém é criado sozinho.
- Duas fases: primeiro convivem as duas entradas; a chave "só pelo Bitbrain" vem depois.
- Entrada de emergência com senha, só para Gestor, na fase 2.
- Conta desligada no Bitbrain perde o acesso em até 1 hora (tarefa do worker); com o Bitbrain fora do ar, a sessão vai até as 12 horas normais.
- Todo usuário continua com senha no cadastro; na fase 2 ela só vale na entrada de emergência, e só para Gestor.
- Quem chega pelo Bitbrain com outra sessão aberta no navegador encerra a sessão anterior.
- Conflito de id do Bitbrain entre dois usuários: recusa, e o Gestor desliga o vínculo na tela de Usuários.
- Subdomínio, não subpasta. Endereço antigo redireciona.
- Passe HS256 com segredo próprio, 60 segundos, uso único, pela URL.
- O login das Devoluções no modo emblema usa o visual escuro do Bitbrain, como no protótipo aprovado; dentro, as Devoluções continuam com o tema claro de hoje.
- O emblema fica na tela de entrada; para quem já está dentro do Bitbrain, o caminho é o item do seletor.
- Ordem: depois de publicar a conexão direta com o ML.

## 9. Fica com quem constrói

- Nomes de funções, colunas, tabela, eventos e variáveis internas; biblioteca do JWT (ou implementação com `node:crypto`).
- Onde encaixar a reconferência de 60 minutos no mecanismo de sessão que existe.
- O Bitbrain falso dos testes.
- Texto final das telas, no estilo das telas de login de hoje, celular primeiro.
