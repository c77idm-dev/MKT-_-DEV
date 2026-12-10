# Pedido ao Bitbrain: Devoluções como parte do Bitbrain (entrada sem segunda senha)

De: sessão do sistema de Gestão de Devoluções. Para: sessão que cuida do código do Bitbrain. Data: 09/12/2026.

## O que o dono do produto decidiu

O Bitbrain vai virar um ecossistema: outros sistemas da empresa ficam "dentro" dele. O primeiro é o sistema de Devoluções. Ele **não** será refeito dentro do Bitbrain: continua com código, banco e servidor próprios. O que muda:

- a pessoa entra nas Devoluções com a conta do Bitbrain, sem segunda senha;
- as Devoluções aparecem na tela de login do Bitbrain e no seletor do nome "Bitbrain";
- o endereço das Devoluções passa a ser um subdomínio do Bitbrain.

O desenho da tela foi aprovado pelo dono do produto num protótipo clicável, que vai junto com este pedido: `prototipo-entrada-bitbrain.html` (abra no navegador; nada é enviado).

## O que já existe entre os dois sistemas

As Devoluções já chamam o Bitbrain, só para leitura do Mercado Livre: `GET <BITBRAIN_URL>/integracao/devolucoes/empresas` e `…/integracao/devolucoes/ml`, com o `DEVOLUCOES_TOKEN`. Este pedido é novo e não mexe nessas rotas.

## O que pedimos (5 itens)

### 1. DNS

Um registro A `devolucoes.<domínio do Bitbrain>` apontando para `179.199.128.100` (a VPS das Devoluções). O certificado é emitido do nosso lado.

### 2. Emblema das Devoluções na tela de login do Bitbrain

A tela de login fica **igual à de hoje**. Uma novidade só:

- O emblema das Devoluções, menor, aparece saindo de trás do emblema do Bitbrain, à direita. Com o mouse em cima ou com foco, ele sai mais um pouco e mostra o nome "Devoluções".
- Tocar nele troca os dois emblemas de lugar (Devoluções na frente, Bitbrain atrás) e a mesma tela vira o login das Devoluções:
  - título `DEVOLUÇÕES`;
  - linha pequena `parte do bitbrain`;
  - subtítulo `Entre com a sua conta do bitbrain`;
  - botão `Entrar nas Devoluções`;
  - texto do "Manter conectado": troca "Ao fechar o bitbrain" por "Ao fechar as devoluções".
- Tocar no emblema do Bitbrain, agora atrás, volta à tela normal.
- Usuário e senha são os do Bitbrain nos dois modos. Mesmos campos, mesmas regras de login de hoje.
- Cor das Devoluções (aprovada): destaque `#c97a2e`, tom claro `#f0b775`. No modo Devoluções, o botão, o foco dos campos e o link "Esqueceu a senha?" usam essa cor. O emblema é uma caixa (desenho provisório; pode ser redesenhado mantendo a ideia).
- Acessível por teclado; funciona no celular (o funcionário do galpão usa celular); respeita "reduzir movimento".
- O modo Devoluções também abre por endereço, por exemplo `/login?sistema=devolucoes` (o caminho é de vocês; nos digam qual). As Devoluções mandam para esse endereço quem chega sem sessão.
- Entrando no modo Devoluções, a pessoa vai direto para a rota do item 4, sem passar pelo painel.

### 3. Item "Devoluções" no seletor

No seletor que abre ao clicar no nome "Bitbrain" (onde ficam as outras opções), um item "Devoluções" para quem já está logado. Aparece para quem tem a permissão de ver Devoluções. Aponta para a rota do item 4.

### 4. Rota que gera o passe

`GET /devolucoes/entrar` (o caminho pode ser outro; nos digam qual).

- Exige a pessoa logada no Bitbrain e com permissão de ver Devoluções. Sem login: manda ao login no modo Devoluções e volta para cá.
- Logada: gera um JWT assinado com **HS256** e responde `302` para `https://devolucoes.<domínio>/entrar?passe=<JWT>`.
- Segredo: 32 bytes aleatórios ou mais, só para isso. **Não** usar o `DEVOLUCOES_TOKEN`. O dono do produto leva o segredo de um servidor ao outro; não escrever em chat, commit nem log.
- Campos do JWT:
  - `iss`: `"bitbrain"`
  - `aud`: `"devolucoes"`
  - `sub`: id do usuário no Bitbrain, em texto, que nunca muda (mesmo se ele trocar de e-mail)
  - `email`: e-mail do usuário
  - `nome`: nome para mostrar
  - `iat`: agora
  - `exp`: no máximo 60 segundos depois do `iat`
  - `jti`: único por passe (por exemplo UUID)
- Um passe novo a cada clique. O passe não vai para log.
- Se a rota receber `?destino=/caminho`, repassar igual: `…/entrar?passe=<JWT>&destino=/caminho`.

Do nosso lado: conferimos assinatura, `iss`, `aud`, validade e uso único do `jti`; achamos o usuário das Devoluções pelo e-mail na primeira vez e pelo `sub` depois; papel e empresas continuam definidos nas Devoluções. Conta do Bitbrain cujo e-mail não está cadastrado nas Devoluções vê "sem acesso"; ninguém é criado sozinho.

### 5. Consulta "usuário ativo?"

`GET <BITBRAIN_URL>/integracao/devolucoes/usuario?id=<sub>`, com o mesmo `DEVOLUCOES_TOKEN` das rotas atuais.

- `200 {"ativo": true}` ou `200 {"ativo": false}`.
- `false` inclui: usuário que não existe mais, desativado, ou que perdeu a permissão de ver Devoluções.
- Chamamos no máximo uma vez por hora para cada pessoa com sessão aberta nas Devoluções. Serve para cortar o acesso de quem foi desligado no Bitbrain.
- Se a rota de integração tiver lista de caminhos permitidos, este caminho precisa entrar nela.

## Perguntas para vocês

1. Qual é o domínio do Bitbrain, e quais os caminhos finais dos itens 2 (modo por endereço) e 4?
2. O id do usuário é estável? Qual o formato?
3. Existe (ou dá para criar) um perfil que só enxerga o item Devoluções? É para o funcionário do galpão, que não deve ver vendas.
4. Uma pessoa do Bitbrain pode estar em mais de uma organização? Se sim, o passe precisa dizer de qual.
5. A sessão do Bitbrain tem prazo (a tela fala em 5 h sem uso). Algum cuidado ao redirecionar para fora logo depois do login?

## Ordem e o que não precisa esperar

- Do nosso lado, construímos e testamos com um Bitbrain falso que gera o passe; não dependemos de vocês para começar.
- Precisamos das respostas 1 e 2 para fechar a configuração, e dos itens 1, 4 e 5 no ar para ligar em produção. Os itens 2 e 3 são a parte visível; podem vir depois de 4 funcionar.
- Na resposta, mandem os caminhos escolhidos e um passe de exemplo (com segredo de teste) para conferirmos o formato.
