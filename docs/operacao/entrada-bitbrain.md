# Entrada pelo Bitbrain, na VPS (extra)

Roteiro para a VPS, **um passo por vez**: cole o comando, devolva a saída e só siga quando estiver certo. A VPS é dividida com outros sistemas: **só mexa em `/opt/devolucoes`**, nos dois arquivos de nginx das Devoluções (passo 2) e nos serviços do compose deste projeto. Nada no nginx global, nada de outros sites.

**Este é o roteiro que publica a imagem.** A imagem deste ramo já traz junto a conexão direta com o ML (migração `0029`) e a entrada pelo Bitbrain (migração `0030`): os dois trabalhos são publicados **juntos, numa imagem só**, por aqui. O roteiro `docs/operacao/conexao-direta-ml.md` (conectar as contas do ML) vem **depois** deste.

Quem está logado no Bitbrain passa a entrar nas Devoluções sem segunda senha: o Bitbrain assina um passe de 60 segundos, que vale uma vez, e as Devoluções abrem a sessão. **Ninguém é criado sozinho**: o e-mail da conta do Bitbrain precisa já existir em **Configurações › Usuários** das Devoluções (papel e empresas continuam sendo daqui). O login com senha continua funcionando igual. Sem a variável `BITBRAIN_PASSE_SEGREDO`, nada muda: a rota recusa, o emblema e o link não aparecem.

**Regra do chat:** nenhum comando daqui imprime segredo. O segredo do passe **nunca vai para o chat**: ele é digitado direto no `nano` da VPS. Se algum dia um valor de senha, chave ou segredo aparecer na tela, **não cole no chat**: avise e a gente troca o valor.

**Regra dos valores que eu te passo:** onde o comando tem uma linha como `HASH_NOVO=COLE_AQUI` ou `LINHA=COLE_AQUI`, eu te mando a linha já com o valor no lugar de `COLE_AQUI`. Se você colar com `COLE_AQUI` escrito, nada de ruim acontece: o comando que vem logo depois confere o valor e, se ele não servir, **não grava nada** e avisa.

## Ordem para ligar (resumo)
1. Imagem deste ramo publicada, com cópias de segurança e conferências do banco antes (passo 1).
2. `location = /entrar` nos **dois** arquivos de nginx (passo 2).
3. `BITBRAIN_ENTRADA_URL` e `BITBRAIN_PASSE_SEGREDO` no `.env.producao` e `dc up -d web worker` (passo 3). **Depois da subida: 31 migrações.**
4. O mesmo segredo no `.env` do Bitbrain, como `DEVOLUCOES_PASSE_SEGREDO` (feito pelo lado do Bitbrain, passo 4). Enquanto não estiver lá, o emblema e a rota do lado deles ficam desligados.
5. Teste: logado no Bitbrain, abrir `https://app.bitbrain.com.br/devolucoes/entrar` (passo 5).
6. Volta (passo 6).
7. Opcional, depois: ligar o "só pelo Bitbrain" (passo 7, só uma variável).
8. Depois: `docs/operacao/conexao-direta-ml.md`.

## 0. Antes de tudo (a armadilha da VPS)
Em `/opt/devolucoes`, defina a função do compose. Ela tira do caminho a variável `IMAGEM_TAG` que o terminal web exporta (variável do shell vale mais que o `--env-file` e baixaria a imagem antiga):

```sh
cd /opt/devolucoes
dc() { env -u IMAGEM_TAG docker compose --env-file .env.producao -f docker-compose.prod.yml "$@"; }
```

- Nos `dc exec -T`, ponha `</dev/null` no fim (o `-T` engole as linhas coladas depois dele). Todos os comandos abaixo já vêm assim.
- Antes de subir, confira a imagem: `dc config --images` (só `--images`, sem mostrar segredo).
- A função `dc` some se o terminal fechar: se isso acontecer, cole as duas linhas de novo. As variáveis do shell (`DATA`, `DATA_BB`, `DATA_DEV`, `HASH_NOVO`…) também somem: onde um passo depende delas, ele diz como achar o valor de novo.
- **Nunca** use `restart` no nginx: só `nginx -t && systemctl reload nginx`.

Os dois endereços das Devoluções respondem: `https://devolucoes.bitbrain.com.br` (certificado até 09/03/2027, feito pela equipe do Bitbrain, apontando para o contêiner em `127.0.0.1:3020`) e o antigo `devolucoes.179-199-128-100.sslip.io`. **Este roteiro não mexe em DNS, certificado nem `server_name`**: só confere. Confira agora:

```sh
curl -s https://devolucoes.bitbrain.com.br/api/saude
```

```sh
curl -s https://devolucoes.179-199-128-100.sslip.io/api/saude
```

Esperado nos dois: `{"status":"ok","banco":"ok","fila":"ok"}`. Se algum não responder, **pare** e me avise.

## 1. Imagem deste ramo
Sem a imagem nova, `/entrar` não existe. Antes de começar na VPS, confirme comigo (no computador, não na VPS):
- o ramo `entrada-bitbrain` foi juntado no `main`;
- o CI "Imagem de produção" desse commit terminou **verde** no GitHub;
- você anotou o **hash completo** (40 caracteres) do commit do merge: é a imagem nova.

Só siga se os três estiverem certos.

### 1.1 Cópias de segurança (a volta depende delas)
O `.env.producao` de hoje, com o `IMAGEM_TAG` de hoje dentro, e um dump do banco:

```sh
mkdir -p ~/backups-devolucoes && chmod 700 ~/backups-devolucoes
cp -p .env.producao ~/backups-devolucoes/env.producao.antes-entrada-bitbrain && chmod 600 ~/backups-devolucoes/env.producao.antes-entrada-bitbrain
grep '^IMAGEM_TAG=' .env.producao
```

A última linha mostra a imagem **de hoje** (não é segredo). **Anote e devolva a saída**: a volta usa esse valor. Pelo andamento, a imagem no ar é `e90a913bccc56938d6fed26f9adb532b63f9d368`; se vier outra, me avise antes de seguir (pode ser que o ML direto já tenha sido publicado).

Agora o dump do banco:

```sh
DATA=$(date +%Y%m%d-%H%M); dc exec -T postgres pg_dump -U devolucoes -d devolucoes -Fc > ~/backups-devolucoes/banco-antes-entrada-bitbrain_$DATA.dump </dev/null; ls -lh ~/backups-devolucoes/banco-antes-entrada-bitbrain_$DATA.dump
```

Esperado: um arquivo de alguns MB. Se ficar com poucos KB ou o comando der erro, **pare**.

Confira o conteúdo:

```sh
dc exec -T postgres pg_restore --list < ~/backups-devolucoes/banco-antes-entrada-bitbrain_$DATA.dump | head -5
```

Esperado: algumas linhas de cabeçalho e itens. Se vier erro, **pare**.

Conte as migrações de hoje:

```sh
dc exec -T postgres psql -U devolucoes -d devolucoes -Atc "select count(*) from drizzle.__drizzle_migrations" </dev/null
```

Esperado: **`29`** (o ML direto e a entrada ainda não foram publicados) ou **`30`** (o ML direto já foi publicado antes). Anote o número e devolva a saída. Qualquer outro número: **pare** e me avise. **Depois da subida do passo 3 o número tem de ser `31`** nos dois casos (a `0029` e a `0030` só acrescentam coluna e tabela).

### 1.2 Conferências do banco (as do roteiro do ML, passo 3; só leem)
**1.2.1** Os 5 `seller_id` precisam ser diferentes. A ligação da conta direta é pela conta do Bitbrain, e um vendedor repetido na lista bloqueia a conexão. Esta consulta deve voltar **vazia**:

```sh
dc exec -T postgres psql -U devolucoes -d devolucoes -c "select seller_id, count(*) from contas_bitbrain group by 1 having count(*) > 1;" </dev/null
```

Esperado: `(0 linhas)`. Se voltar alguma linha, **pare**: o Gestor corrige o cadastro antes de seguir.

**1.2.2** Não pode haver nenhuma conexão antiga do ML guardada. Uma linha antiga, sem conta do Bitbrain, seria renovada e receberia avisos sem passar pelo filtro de "recebe devoluções":

```sh
dc exec -T postgres psql -U devolucoes -d devolucoes -Atc "select count(*) from contas_marketplace;" </dev/null
```

Esperado: `0`. Se vier outro número, **pare** e rode (não mostra token):

```sh
dc exec -T postgres psql -U devolucoes -d devolucoes -c "select id, canal, seller_id, conta, situacao from contas_marketplace;" </dev/null
```

Devolva essa saída e espere a minha resposta. (Se o passo 1.1 mostrou `30`, o ML direto já está no ar e pode haver contas conectadas de propósito: me diga e eu confirmo.)

### 1.3 Trocar a imagem (ainda sem subir)
Atualize os arquivos do projeto:

```sh
git pull --ff-only && git log --oneline -1
```

Guarde o hash novo numa variável. Eu te passo a linha já com os 40 caracteres no lugar de `COLE_AQUI`; não rode com `COLE_AQUI` escrito:

```sh
HASH_NOVO=COLE_AQUI
```

Troque o `IMAGEM_TAG`. O comando só grava se o hash tiver exatamente 40 letras minúsculas e números; senão não mexe no arquivo e avisa:

```sh
if echo "$HASH_NOVO" | grep -Eq '^[0-9a-f]{40}$'; then sed -i "s/^IMAGEM_TAG=.*/IMAGEM_TAG=$HASH_NOVO/" .env.producao && grep '^IMAGEM_TAG=' .env.producao; else echo "HASH INVALIDO: nada foi alterado"; fi
```

Esperado: uma linha `IMAGEM_TAG=` seguida de 40 letras e números. Se aparecer `HASH INVALIDO`, **pare**: o arquivo não foi tocado (confira se a linha `HASH_NOVO=` ainda diz `COLE_AQUI`). Depois baixe e confira (ainda **sem subir nada**):

```sh
dc pull web worker
```

```sh
dc config --images
```

Esperado: o `pull` termina sem erro e o `config --images` lista web e worker com o hash novo no fim do nome. Se disser "denied" ou "unauthorized", **pare** e me avise. Se o hash que aparece for o antigo, o `sed` não pegou: **pare**.

## 2. Nginx: `location = /entrar` nos dois arquivos
Por que: o passe vai na query (`/entrar?passe=...`). Com `access_log off` nesse `location`, a query com o passe **não entra no log do nginx**. O passe vale 60 segundos e uma vez só, mas não precisa ficar em arquivo nenhum.

Há **dois** arquivos das Devoluções na VPS, e os dois recebem o mesmo trecho, **à mão, sem sobrescrever** (eles já diferem do repositório; o certbot mexeu neles). **Só estes dois arquivos são tocados; nenhum outro:**
- `/etc/nginx/sites-available/devolucoes-bitbrain`: serve `devolucoes.bitbrain.com.br`. O arquivo fica **só na VPS** (não existe no repositório; o repositório só tem o modelo do outro).
- `/etc/nginx/sites-available/devolucoes`: serve o endereço do sslip.io. O modelo dele é `docker/nginx/devolucoes.conf`, que já tem o trecho.

Faça **um arquivo por vez**: primeiro o `devolucoes-bitbrain` (passo 2.2 a 2.5), recarregue; depois o `devolucoes` (passo 2.6), recarregue.

### 2.1 Conferências antes de editar (só leem; nada muda)
Os dois arquivos precisam estar ligados ao nginx (a lista só mostra os links):

```sh
ls -l /etc/nginx/sites-enabled/ | grep devolucoes
```

Esperado: **duas** linhas, uma para `devolucoes-bitbrain` e outra para `devolucoes` (cada uma com `->` apontando para `/etc/nginx/sites-available/...`). Se faltar alguma, **pare** e me avise: não crie ligação por conta própria.

O trecho não pode existir ainda:

```sh
grep -c 'location = /entrar' /etc/nginx/sites-available/devolucoes-bitbrain /etc/nginx/sites-available/devolucoes
```

Esperado: `0` para cada arquivo. Se algum mostrar `1` ou mais, aquele arquivo já foi feito: **não edite de novo**, me avise e pule os passos de edição dele.

Os registros de acesso (`access_log`) que cada arquivo já tem (a prova do passo 3.8 usa isto):

```sh
grep -n 'access_log' /etc/nginx/sites-available/devolucoes-bitbrain /etc/nginx/sites-available/devolucoes
```

Devolva a saída. **Sem nenhuma linha** = os dois usam o log padrão do nginx (`/var/log/nginx/access.log`). Com linhas, eu te digo qual é o arquivo de log de cada um.

### 2.2 Cópia do `devolucoes-bitbrain` (com a data guardada)
```sh
DATA_BB=$(date +%Y%m%d-%H%M); cp -p /etc/nginx/sites-available/devolucoes-bitbrain /etc/nginx/sites-available/devolucoes-bitbrain.antes-entrada_$DATA_BB; ls -l /etc/nginx/sites-available/devolucoes-bitbrain*; echo "DATA_BB=$DATA_BB"
```

Esperado: o arquivo e a cópia `devolucoes-bitbrain.antes-entrada_` com a data, e a última linha com a data. **A variável `DATA_BB` guarda a data para a restauração.** Se o terminal fechar, a cópia mais recente se acha com `ls -t /etc/nginx/sites-available/devolucoes-bitbrain.antes-entrada_* | head -1`.

### 2.3 Onde colar (me devolva esta saída antes de editar)
Mostra só as linhas de estrutura do arquivo (não tem segredo):

```sh
grep -nE '^[[:space:]]*(server[[:space:]]*\{|server_name|listen|location|access_log)' /etc/nginx/sites-available/devolucoes-bitbrain
```

Devolva a saída. **Com ela eu te digo o número da linha** onde colar. O trecho entra **logo antes da linha `location / {` que fica dentro do bloco `server` com `listen 443`**. Se a saída mostrar mais de uma linha `location / {`, ou já mostrar `location = /entrar`, **não edite**: espere a minha resposta.

Guarde o número que eu mandar (a linha vem pronta, com o número no lugar de `COLE_AQUI`):

```sh
LINHA=COLE_AQUI
```

Abra o arquivo nessa linha. O comando só abre o `nano` se `LINHA` for um número; senão não abre nada:

```sh
case "$LINHA" in ''|*[!0-9]*) echo "NUMERO INVALIDO: nada foi aberto" ;; *) nano +$LINHA /etc/nginx/sites-available/devolucoes-bitbrain ;; esac
```

Com o cursor no começo da linha `    location / {`, cole **este trecho inteiro** (ele entra acima da linha `location / {`, que desce) e confira que sobrou **uma linha em branco** entre o `}` do trecho e o `location / {`:

```nginx
    # Entrada pelo Bitbrain (extra): o passe assinado vai na query (/entrar?passe=...). Sem registro de acesso, para a
    # query com o passe nunca ir para o log do nginx. Só este bloco muda; nada no nginx global.
    location = /entrar {
        access_log off;
        proxy_pass http://127.0.0.1:3020;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
    }

```

Salve com Ctrl+O, Enter, e saia com Ctrl+X. Confira onde ficou:

```sh
grep -n -B2 -A3 'location = /entrar' /etc/nginx/sites-available/devolucoes-bitbrain
```

Devolva a saída: o `location = /entrar` precisa estar **dentro** do bloco do `listen 443`, antes do `location / {`.

### 2.4 Conferir a sintaxe e recarregar (nunca reiniciar)
Um comando só: o `nginx -t` vai primeiro, e o `reload` só roda se ele passar:

```sh
nginx -t && systemctl reload nginx
```

Esperado: `syntax is ok` e `test is successful`, sem mais nada. Confira que o nginx segue no ar:

```sh
systemctl is-active nginx
```

Esperado: `active`.

### 2.5 Se o `nginx -t` falhar (o `reload` não rodou)
**Não recarregue.** Leia na mensagem de erro **de qual arquivo** ela fala (o caminho aparece antes dos dois-pontos e do número da linha, por exemplo `/etc/nginx/sites-enabled/NOME:12`):
- se for o `devolucoes-bitbrain` (ou o `devolucoes`): o erro é do trecho que você colou. Restaure a cópia (abaixo) e me mande a saída do `nginx -t` que falhou;
- se for **outro site** (qualquer nome que não seja um dos dois das Devoluções): **não mexa nesse arquivo e não recarregue.** Restaure mesmo assim a cópia das Devoluções (abaixo) e me avise: o problema é de outro sistema da VPS.

Restaurar a cópia do `devolucoes-bitbrain` (só se `DATA_BB` ainda tem valor; o comando confere antes) e conferir de novo, **sem recarregar**:

```sh
[ -n "$DATA_BB" ] && cp -p /etc/nginx/sites-available/devolucoes-bitbrain.antes-entrada_$DATA_BB /etc/nginx/sites-available/devolucoes-bitbrain && nginx -t || echo "SEM DATA_BB ou falhou: me avise"
```

Se o terminal fechou (`DATA_BB` vazia) e saiu `SEM DATA_BB`, veja as cópias, me devolva a saída e eu te digo qual usar:

```sh
ls -lt /etc/nginx/sites-available/devolucoes-bitbrain.antes-entrada_*
```

### 2.6 O segundo arquivo (`devolucoes`)
Mesmos passos, com o nome do segundo arquivo, **só depois** de o primeiro estar recarregado e `active`.

**2.6.1** Cópia (a data fica em `DATA_DEV`; se o terminal fechar: `ls -t /etc/nginx/sites-available/devolucoes.antes-entrada_* | head -1`):

```sh
DATA_DEV=$(date +%Y%m%d-%H%M); cp -p /etc/nginx/sites-available/devolucoes /etc/nginx/sites-available/devolucoes.antes-entrada_$DATA_DEV; ls -l /etc/nginx/sites-available/devolucoes*; echo "DATA_DEV=$DATA_DEV"
```

**2.6.2** Onde colar (devolva a saída; eu te digo a linha):

```sh
grep -nE '^[[:space:]]*(server[[:space:]]*\{|server_name|listen|location|access_log)' /etc/nginx/sites-available/devolucoes
```

O mesmo cuidado de antes: o trecho entra logo antes do `location / {` do bloco `listen 443`; mais de um `location / {` ou já com `location = /entrar` = **não edite**. Guarde a linha que eu mandar:

```sh
LINHA=COLE_AQUI
```

```sh
case "$LINHA" in ''|*[!0-9]*) echo "NUMERO INVALIDO: nada foi aberto" ;; *) nano +$LINHA /etc/nginx/sites-available/devolucoes ;; esac
```

Cole o **mesmo trecho** do passo 2.3 (de `# Entrada pelo Bitbrain (extra)` até o `}` e uma linha em branco), salve com Ctrl+O, Enter, saia com Ctrl+X, e confira:

```sh
grep -n -B2 -A3 'location = /entrar' /etc/nginx/sites-available/devolucoes
```

**2.6.3** Sintaxe e recarga:

```sh
nginx -t && systemctl reload nginx
```

```sh
systemctl is-active nginx
```

Se o `nginx -t` falhar, valem as mesmas regras do passo 2.5 (ler de qual arquivo é o erro; outro site = não recarregar e não mexer). A restauração deste arquivo:

```sh
[ -n "$DATA_DEV" ] && cp -p /etc/nginx/sites-available/devolucoes.antes-entrada_$DATA_DEV /etc/nginx/sites-available/devolucoes && nginx -t || echo "SEM DATA_DEV ou falhou: me avise"
```

Se `DATA_DEV` ficou vazia: `ls -lt /etc/nginx/sites-available/devolucoes.antes-entrada_*` e me devolva a saída.

**2.6.4** Os dois arquivos têm o trecho exatamente uma vez:

```sh
grep -c 'location = /entrar' /etc/nginx/sites-available/devolucoes-bitbrain /etc/nginx/sites-available/devolucoes
```

Esperado: `1` para cada arquivo.

## 3. As variáveis no `.env.producao`
São duas, e as duas ficam fora do chat quando forem segredo:
- `BITBRAIN_ENTRADA_URL=https://app.bitbrain.com.br/devolucoes/entrar` (endereço, não é segredo; pode colar).
- `BITBRAIN_PASSE_SEGREDO`: o **segredo do passe**, com **32 caracteres ou mais**. É o **mesmo texto** que o Bitbrain guarda no `.env` dele como `DEVOLUCOES_PASSE_SEGREDO`. Digitado no `nano`, **nunca no chat**.

`BITBRAIN_URL` e `BITBRAIN_TOKEN` já existem (são os da leitura do ML pelo Bitbrain) e servem também para conferir de hora em hora se a conta ainda está ativa no Bitbrain.

**3.1** Veja o que já existe, só os nomes e se estão preenchidos:

```sh
awk -F= '/^(BITBRAIN_URL|BITBRAIN_TOKEN|BITBRAIN_ENTRADA_URL|BITBRAIN_PASSE_SEGREDO)=/{print $1, (length(substr($0, index($0,"=")+1))>0 ? "preenchida" : "vazia")}' .env.producao
```

Devolva a saída. Esperado: `BITBRAIN_URL` e `BITBRAIN_TOKEN` preenchidas; as outras duas ausentes. Se `BITBRAIN_URL` ou `BITBRAIN_TOKEN` não aparecerem, **pare** e me avise. Linha "vazia" = existe sem valor (aí edite no `nano` em vez de acrescentar).

**3.2** Confirme que o arquivo termina com quebra de linha (senão a primeira linha nova gruda na última):

```sh
[ -z "$(tail -c1 .env.producao)" ] && echo "termina com quebra de linha" || echo "SEM quebra de linha"
```

Se vier "SEM quebra de linha", rode `echo >> .env.producao` e confira de novo.

**3.3** Acrescente o endereço de entrada (só se ainda não existir; não imprime nada):

```sh
grep -q '^BITBRAIN_ENTRADA_URL=' .env.producao || printf 'BITBRAIN_ENTRADA_URL=%s\n' https://app.bitbrain.com.br/devolucoes/entrar >> .env.producao
```

**3.4** O segredo é digitado por você, direto no arquivo (se a linha não existir ainda):

```sh
nano .env.producao
```

No fim do arquivo, acrescente `BITBRAIN_PASSE_SEGREDO=` e digite (ou cole, do gerenciador de senhas) o valor logo depois, **sem aspas nem espaços**. Salve com Ctrl+O, Enter, e saia com Ctrl+X. Não devolva a tela do `nano` com o valor. O valor tem de ser **o mesmo** do Bitbrain: se o lado do Bitbrain ainda não definiu o dele, combine com a equipe e passe o valor por um canal seguro (gerenciador de senhas), nunca pelo chat.

**3.5** Conferência final, sem mostrar valor: cada variável deve aparecer **uma vez e preenchida**, e o segredo deve ter 32 caracteres ou mais:

```sh
for v in BITBRAIN_URL BITBRAIN_TOKEN BITBRAIN_ENTRADA_URL BITBRAIN_PASSE_SEGREDO; do printf '%s ' "$v"; grep -c "^$v=." .env.producao; done
```

```sh
awk '/^BITBRAIN_PASSE_SEGREDO=/{print (length(substr($0, index($0,"=")+1)) >= 32 ? "segredo com 32 ou mais caracteres" : "SEGREDO CURTO")}' .env.producao
```

Esperado: as quatro linhas terminando em `1` e `segredo com 32 ou mais caracteres`. `0` = falta ou está vazia; `2` = repetida (apague a sobra no `nano`); `SEGREDO CURTO` = reabra o `nano` e corrija. **Não siga** com algo diferente disso.

**3.6** Subir. Esta parada recria web e worker: o sistema fica fora do ar por alguns instantes. Confira a imagem uma última vez e suba:

```sh
dc config --images
```

```sh
dc up -d web worker
```

Espere cerca de um minuto e confira:

```sh
dc ps
```

```sh
curl -s http://127.0.0.1:3020/api/saude
```

```sh
dc exec -T postgres psql -U devolucoes -d devolucoes -Atc "select count(*) from drizzle.__drizzle_migrations" </dev/null
```

Esperado:
- `dc ps`: web e worker `healthy` (podem levar até 1 minuto), postgres `healthy`;
- `/api/saude`: `{"status":"ok","banco":"ok","fila":"ok"}`;
- migrações: **`31`**. Número absoluto, não importa se o passo 1.1 mostrou 29 ou 30: a `0029` (ML direto) e a `0030` (entrada) foram aplicadas pelo web na subida. Se vier outro número, **pare** e me avise.

**Se web ou worker não ficarem `healthy`**, veja o log:

```sh
dc logs --tail 30 web </dev/null
```

Se aparecer "Variáveis de ambiente inválidas", o log diz **qual variável** (só o nome). Corrija no `nano` e rode `dc up -d web worker` de novo. Se não resolver, siga o passo 6 (volta).

**3.7** Conferir pelos dois endereços (ainda **sem** o segredo no Bitbrain, então a entrada de verdade não funciona; isto só mostra que a rota e o nginx estão certos). Sem passe, a rota recusa e manda para a tela "Não foi possível entrar":

```sh
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' https://devolucoes.bitbrain.com.br/entrar
```

```sh
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' https://devolucoes.179-199-128-100.sslip.io/entrar
```

Esperado nos dois: `303` e o destino terminando em `/entrar/falhou`. E que o login mostra o emblema (a página só mostra o emblema com as duas variáveis preenchidas):

```sh
curl -s https://devolucoes.bitbrain.com.br/login | grep -c 'Entrar pelo Bitbrain'
```

Esperado: `1` ou mais. `0` = a entrada está desligada (variável ausente ou não carregada): **pare** e me avise.

### 3.8 A prova de que o passe não vai para o log do nginx
Um `0` sozinho pode ser falso (olhando o arquivo de log errado). Por isso a prova tem **controle positivo**: primeiro um pedido comum com um marcador único, que **tem** de aparecer no log (1 vez); depois o `/entrar` com o mesmo marcador, que **não pode** aparecer (0).

O arquivo de log é o que o passo 2.1 mostrou: sem `access_log` nos arquivos, é o padrão `/var/log/nginx/access.log` (o nome padrão do nginx; não está nos documentos do projeto). Defina e confira que existe e dá para ler:

```sh
LOG=/var/log/nginx/access.log
[ -r "$LOG" ] && echo "log encontrado" || echo "LOG NAO ENCONTRADO: rode ls /var/log/nginx/ e me mande a saída"
```

(Se o passo 2.1 mostrou um `access_log` próprio, eu te mando a linha `LOG=...` certa no lugar da primeira.) Se vier `LOG NAO ENCONTRADO`, **pare**. Agora o endereço `devolucoes.bitbrain.com.br` (arquivo `devolucoes-bitbrain`). O marcador é gerado na hora, não é segredo:

```sh
MARCA=prova$(date +%s)
curl -s -o /dev/null "https://devolucoes.bitbrain.com.br/login?marca=$MARCA"
curl -s -o /dev/null "https://devolucoes.bitbrain.com.br/entrar?passe=$MARCA"
echo "controle positivo (esperado 1):"; grep -c "marca=$MARCA" "$LOG"
echo "passe no log (esperado 0):"; grep -c "passe=$MARCA" "$LOG"
```

- `1` e `0`: certo.
- Controle positivo `0`: o log olhado não é o desse endereço (ou ele não registra acessos): a prova não vale. **Pare** e me avise; não conclua nada do segundo número.
- Passe no log diferente de `0`: o `location = /entrar` **não está valendo** nesse arquivo. **Pare** e me avise (nada de restaurar por conta própria antes de eu olhar).

Repita para o endereço do sslip.io (segundo arquivo), com outro marcador:

```sh
MARCA=prova$(date +%s)
curl -s -o /dev/null "https://devolucoes.179-199-128-100.sslip.io/login?marca=$MARCA"
curl -s -o /dev/null "https://devolucoes.179-199-128-100.sslip.io/entrar?passe=$MARCA"
echo "controle positivo (esperado 1):"; grep -c "marca=$MARCA" "$LOG"
echo "passe no log (esperado 0):"; grep -c "passe=$MARCA" "$LOG"
```

Mesmo critério: `1` e `0`. (Se os dois arquivos de nginx tiverem logs diferentes, eu te mando o `LOG=` certo para este.)

## 4. O segredo do lado do Bitbrain
Feito **pela equipe do Bitbrain**, no `.env` do servidor deles: `DEVOLUCOES_PASSE_SEGREDO=` com o **mesmo texto** da `BITBRAIN_PASSE_SEGREDO` daqui. Enquanto ele não estiver lá, o emblema e a rota do lado deles ficam desligados e nada acontece do lado de lá. Daqui não há comando: espere o aviso de que foi feito.

## 5. Teste de verdade
1. Entre no Bitbrain (`https://app.bitbrain.com.br`) com a **sua conta**. O e-mail dela precisa existir e estar **ativo** em Configurações › Usuários das Devoluções.
2. Abra `https://app.bitbrain.com.br/devolucoes/entrar`.
3. Esperado: você cai direto em `https://devolucoes.bitbrain.com.br/fluxo` (Gestor) ou `/bancada` (Operador), **sem pedir senha**, e a barra de endereço **não mostra** `passe=`.
4. Como Gestor, abra **Configurações › Usuários**: o seu cartão mostra "Entra pelo Bitbrain" e a última entrada.
5. Teste as recusas: (a) a mesma entrada, de novo, pelo **mesmo endereço antigo do navegador** (voltar e recarregar) mostra "Não foi possível entrar", porque o passe vale uma vez; (b) uma conta do Bitbrain cujo e-mail **não existe** nas Devoluções mostra "Sem acesso às Devoluções" (peça para alguém sem cadastro tentar, ou pule este item).
6. **Sair:** toque em **Sair**. Como você entrou pelo Bitbrain, o navegador vai para `https://app.bitbrain.com.br/logout`, que encerra a sessão de lá também e abre o login do Bitbrain (decisão de 10/12/2026: "ele está dentro do bitbrain"). Em seguida, abrir uma página das Devoluções (por exemplo `/fluxo`) manda para o login das Devoluções. Quem entrou com senha sai direto para o `/login` das Devoluções, sem passar pelo Bitbrain. Aparelho dividido: a pessoa não fica mais logada no Bitbrain depois do "Sair".
7. Se algo falhar, veja só o motivo no log (o log nunca traz o passe, o segredo nem o e-mail):

```sh
dc logs --tail 20 web </dev/null | grep entrada-bitbrain
```

Devolva a saída. Cada linha é `[entrada-bitbrain]` seguida do motivo, por exemplo `[entrada-bitbrain] passe vencido`, `[entrada-bitbrain] passe assinatura`, `[entrada-bitbrain] repetido`, `[entrada-bitbrain] sem_acesso`, `[entrada-bitbrain] conflito`, `[entrada-bitbrain] sem_passe`, `[entrada-bitbrain] limite` ou `[entrada-bitbrain] erro` com o nome do erro. Com a entrada desligada a rota recusa sem escrever nada no log.

**Caso `conflito`:** a pessoa cai em "Sem acesso às Devoluções" porque o e-mail dela já está ligado a **outra conta do Bitbrain** (outro `sub`). A saída é o Gestor tocar em **Desligar do Bitbrain** no cartão dessa pessoa, em Configurações › Usuários (segundo toque para confirmar); a próxima entrada liga de novo, agora com a conta certa.

Se a pessoa for **desligada no Bitbrain**, a sessão dela nas Devoluções que veio pelo Bitbrain cai em **até 1 hora** (o worker confere de hora em hora). Para tirar na hora, use **Desligar do Bitbrain** no cartão dela, em Configurações › Usuários (segundo toque para confirmar), ou **Desativar** o usuário.

## 6. Voltar atrás
**Aviso importante: a imagem deste ramo traz também o ML direto.** Voltar a imagem (itens "Voltar só a imagem" e "Voltar o `.env.producao` inteiro") **desfaz os dois trabalhos**: some a entrada pelo Bitbrain **e** a conexão direta com o ML. Se alguma conta do ML já foi conectada direto, siga antes o passo 8 de `docs/operacao/conexao-direta-ml.md` ("Voltar ao Bitbrain" em cada conta direta), senão o alerta "Conta do ML precisa reconectar" fica preso na imagem antiga.

- **Só desligar a entrada (o jeito mais simples; o resto fica como está, o ML direto não é afetado):** tire as duas variáveis e recrie web e worker:

  ```sh
  sed -i '/^BITBRAIN_ENTRADA_URL=/d;/^BITBRAIN_PASSE_SEGREDO=/d' .env.producao
  for v in BITBRAIN_ENTRADA_URL BITBRAIN_PASSE_SEGREDO; do printf '%s ' "$v"; grep -c "^$v=" .env.producao; done
  ```

  Esperado: as duas terminando em `0`. Depois (isto **para web e worker por alguns instantes**):

  ```sh
  dc config --images
  ```

  ```sh
  dc up -d web worker
  ```

  Confira `dc ps` e `curl -s http://127.0.0.1:3020/api/saude`. As sessões já abertas pelo Bitbrain seguem até vencer (12 horas); para encerrar todas, use o comando de sessões do item seguinte (sem trocar imagem), ou desative os usuários em Configurações › Usuários, ou use **Desligar do Bitbrain** em cada cartão. O login com senha nunca deixou de funcionar. **Avise a equipe do Bitbrain** para tirar o `DEVOLUCOES_PASSE_SEGREDO` do `.env` deles: senão o emblema do Bitbrain continua mandando gente para um `/entrar` que agora recusa (cai em "Não foi possível entrar").
- **Encerrar as sessões abertas pelo Bitbrain (serve para qualquer volta):** sem isto, depois de uma volta de imagem essas sessões seguem até 12 horas **sem a conferência de hora em hora** (a imagem antiga não conhece a coluna `origem`, só a ignora). Conte e apague (a coluna fica no banco, então o comando serve antes ou depois de trocar a imagem):

  ```sh
  dc exec -T postgres psql -U devolucoes -d devolucoes -Atc "select count(*) from sessoes where origem = 'bitbrain'" </dev/null
  ```

  ```sh
  dc exec -T postgres psql -U devolucoes -d devolucoes -Atc "delete from sessoes where origem = 'bitbrain'" </dev/null
  ```

  Esperado no segundo: `DELETE` e o mesmo número do primeiro. Quem estava logado pelo Bitbrain cai no login no próximo clique (sessões de senha não são tocadas).
- **Voltar o `.env.producao` inteiro:** `cp ~/backups-devolucoes/env.producao.antes-entrada-bitbrain .env.producao` (volta também o `IMAGEM_TAG` de antes). **Atenção:** isso **descarta qualquer edição feita no arquivo depois do backup do passo 1.1**, inclusive as variáveis `ML_*` do roteiro do ML, se já tiverem sido postas (aí as contas diretas deixam de ser lidas até pôr as variáveis de novo). Depois, `dc config --images`, `dc up -d web worker` e o item "Encerrar as sessões" acima.
- **Voltar só a imagem:** o hash de antes está no backup do passo 1.1. Guarde-o numa variável (o comando lê o backup; não imprime segredo, só o hash):

  ```sh
  HASH_ANTIGO=$(grep '^IMAGEM_TAG=' ~/backups-devolucoes/env.producao.antes-entrada-bitbrain | cut -d= -f2); echo "$HASH_ANTIGO"
  ```

  Esperado: 40 letras e números (o hash que o passo 1.1 mostrou). Se vier vazio ou outra coisa, o backup não está lá: me avise (eu te mando a linha `HASH_ANTIGO=COLE_AQUI` com o valor). Troque o `IMAGEM_TAG`; só grava se o hash tiver 40 letras e números, senão não mexe no arquivo:

  ```sh
  if echo "$HASH_ANTIGO" | grep -Eq '^[0-9a-f]{40}$'; then sed -i "s/^IMAGEM_TAG=.*/IMAGEM_TAG=$HASH_ANTIGO/" .env.producao && grep '^IMAGEM_TAG=' .env.producao; else echo "HASH INVALIDO: nada foi alterado"; fi
  ```

  Esperado: `IMAGEM_TAG=` com o hash de antes. Depois, `dc config --images` (tem de mostrar o hash de antes) e `dc up -d web worker`, e o item "Encerrar as sessões" acima. As migrações `0029` e `0030` só acrescentam tabela e colunas: a imagem antiga funciona com elas, e a contagem continua **31** (migração não se desfaz). **Isto desfaz os dois trabalhos:** a entrada pelo Bitbrain e o ML direto. Peça também à equipe do Bitbrain para tirar o `DEVOLUCOES_PASSE_SEGREDO`.
- **Nginx:** o `location = /entrar` pode ficar (sem a imagem nova, ele leva a uma página não encontrada, e só afeta esse caminho). Para tirar, restaure as cópias do passo 2 e recarregue. Cada comando só roda se a variável tiver valor (se o terminal fechou, `ls -lt /etc/nginx/sites-available/devolucoes*.antes-entrada_*` mostra as cópias, e eu te digo as datas):

  ```sh
  [ -n "$DATA_BB" ] && cp -p /etc/nginx/sites-available/devolucoes-bitbrain.antes-entrada_$DATA_BB /etc/nginx/sites-available/devolucoes-bitbrain
  [ -n "$DATA_DEV" ] && cp -p /etc/nginx/sites-available/devolucoes.antes-entrada_$DATA_DEV /etc/nginx/sites-available/devolucoes
  nginx -t && systemctl reload nginx
  ```

  Se o `nginx -t` falhar, **pare**, não recarregue e me avise (se o erro for de outro site, não mexa nele).
- **Banco:** o dump do passo 1.1 (`~/backups-devolucoes/banco-antes-entrada-bitbrain_*.dump`) só se usa em último caso, e restaurar apaga o que entrou depois dele. Não restaure sem combinar comigo.

## Limites conhecidos
- Quem tem um passe próprio pode fazer **outra pessoa** entrar na conta dele, se ela abrir o link em 60 segundos (o passe é assinado, mas quem o recebe o apresenta). Não há como evitar só do nosso lado; por isso o passe vale 60 segundos e uma vez.
- Um passe vale uma vez: apertar "voltar" e recarregar a entrada mostra "Não foi possível entrar" (é esperado).
- **Sair vai ao Bitbrain:** quem entrou pelo Bitbrain e toca em "Sair" é levado ao `/logout` do Bitbrain (sai de lá também). Depende de a CSP das Devoluções listar `https://app.bitbrain.com.br` em `form-action` (já está) e de o Bitbrain responder 303 ao login dele. Sem JavaScript, o formulário recebe 303 para o mesmo endereço.
- **A primeira ligação confia no e-mail que o Bitbrain manda.** Pergunte à equipe do Bitbrain se um usuário de lá consegue trocar o próprio e-mail sem verificação.
- **As Devoluções não têm edição de e-mail.** Se a pessoa trocar o e-mail no Bitbrain e o Gestor tocar em "Desligar do Bitbrain", ela não religa (fase 2).
- `/entrar/` com barra no fim recebe um 308 do Next, e essa linha **é registrada pelo nginx** (o `access_log off` vale só para `/entrar` sem a barra); o passe vai na query e é consumido em seguida, e vale 60 segundos.

## 7. Ligar: só pelo Bitbrain (fase 2, extra)
Só faça depois de a entrada pelo Bitbrain estar no ar e testada (passos 1 a 5). Comece pela pasta certa e pela função `dc` (se o terminal fechou, cole de novo):

```sh
cd /opt/devolucoes
```

```sh
[ -f docker-compose.prod.yml ] && echo "pasta certa" || echo "PARE: pasta errada"
```

```sh
dc() { env -u IMAGEM_TAG docker compose --env-file .env.producao -f docker-compose.prod.yml "$@"; }
```

Esperado: `pasta certa`. Se vier `PARE`, não continue. Com `LOGIN_SO_PELO_BITBRAIN=1` a tela de login com senha deixa de existir: quem abre uma página sem sessão vai para `https://app.bitbrain.com.br/devolucoes/entrar` (o Bitbrain leva ao login dele e volta com o passe), e o "Sair" de qualquer sessão leva ao `/logout` do Bitbrain. Só vale se `BITBRAIN_PASSE_SEGREDO` e `BITBRAIN_ENTRADA_URL` estiverem preenchidas; sem elas a chave não faz nada (ninguém fica trancado por configuração pela metade). Sem a chave, tudo continua como está. Não há imagem nova: é só variável. Use a função `dc` do passo 0.

**Entrada de emergência.** Com a chave ligada, existe `https://devolucoes.bitbrain.com.br/entrada-de-emergencia` (sem link em lugar nenhum do sistema; sem a chave, dá 404). É e-mail e senha, **só para Gestor** (Operador e Fiscal veem "E-mail ou senha incorretos."), com o mesmo limite de tentativas do login. Use só se o Bitbrain estiver fora do ar. **Cada uso fica no histórico ("Entrou pela entrada de emergência") e vira, por 24 horas, o alerta "Entrada de emergência usada nas últimas 24 horas" no painel do Gestor, com o nome de quem usou e a data e hora (até 5 usos).** Guarde esse endereço (a tela não é linkada).

**7.1** Antes de tudo, com a chave **ainda desligada**, confirme que a entrada de emergência vai servir. (a) Peça a um **Gestor** que abra `https://devolucoes.bitbrain.com.br/login`, entre **com a senha** e depois saia. Isso confirma que ele sabe a senha e não gera alerta (o alerta é só da entrada de emergência). (b) Confira que há Gestor ativo e não bloqueado:

```sh
dc exec -T postgres psql -U devolucoes -d devolucoes -Atc "select count(*) from usuarios where ativo and perfil = 'GESTOR' and (bloqueado_ate is null or bloqueado_ate < now())" </dev/null
```

Esperado: `1` ou mais. Se vier `0`, **pare**: ninguém conseguiria usar a emergência.

Agora a conferência, só leitura: quantos usuários ativos ainda **não** entraram pelo Bitbrain. Com a chave ligada a primeira entrada deles liga a conta pelo e-mail, então cada um precisa ter conta no Bitbrain **com o mesmo e-mail daqui**:

```sh
dc exec -T postgres psql -U devolucoes -d devolucoes -Atc "select count(*) from usuarios where ativo and bitbrain_id is null" </dev/null
```

Esperado: `0`. Se vier outro número, liste quem são e **pare** (cada um precisa entrar uma vez pelo Bitbrain, ou ser desativado, antes de ligar; a tela de Usuários também mostra o selo "Ainda não entrou pelo Bitbrain" e o aviso no topo):

```sh
dc exec -T postgres psql -U devolucoes -d devolucoes -c "select email, perfil from usuarios where ativo and bitbrain_id is null order by perfil, email" </dev/null
```

**7.2** Cópia do `.env.producao` (para a volta):

```sh
cp -p .env.producao ~/backups-devolucoes/env.producao.antes-so-bitbrain
```

```sh
chmod 600 ~/backups-devolucoes/env.producao.antes-so-bitbrain
```

**7.3** Acrescente a chave (só se a linha não existir; não imprime nada) e confira que apareceu uma vez:

```sh
[ -z "$(tail -c1 .env.producao)" ] || echo >> .env.producao
```

```sh
grep -q '^LOGIN_SO_PELO_BITBRAIN=' .env.producao || printf 'LOGIN_SO_PELO_BITBRAIN=1\n' >> .env.producao
```

```sh
grep -c '^LOGIN_SO_PELO_BITBRAIN=1$' .env.producao
```

Esperado: `1`. Se vier `0` com a linha já existindo (vazia, `0` ou outro valor), edite no `nano` para ficar exatamente `LOGIN_SO_PELO_BITBRAIN=1`.

**7.4** Recrie web e worker, espere cerca de um minuto e veja `dc ps` (os dois `healthy`):

```sh
dc up -d web worker
```

```sh
dc ps
```

**7.5** Conferências de fora:

```sh
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' https://devolucoes.bitbrain.com.br/login
```

```sh
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' https://devolucoes.bitbrain.com.br/
```

Esperado nos dois: um redirecionamento (`307`) para `https://app.bitbrain.com.br/devolucoes/entrar`. Depois:

```sh
curl -s -o /dev/null -w '%{http_code}\n' https://devolucoes.bitbrain.com.br/entrada-de-emergencia
```

```sh
curl -s http://127.0.0.1:3020/api/saude
```

Esperado: `200` na emergência e `{"status":"ok","banco":"ok","fila":"ok"}`. Se algo fugir disso, faça a volta (7.6) e me avise. Por fim, no navegador: abra `https://devolucoes.bitbrain.com.br` sem sessão (vai ao Bitbrain, entra e volta logado) e toque em **Sair** (vai ao `/logout` do Bitbrain).

**7.6** Volta (instantânea, sem imagem nova): troque a chave para `0` (ou tire a linha) e recrie. A variável aceita só `0` e `1`; qualquer outro valor (`true`, `sim`) derruba o sistema na subida.

```sh
sed -i 's/^LOGIN_SO_PELO_BITBRAIN=.*/LOGIN_SO_PELO_BITBRAIN=0/' .env.producao
```

```sh
grep -c '^LOGIN_SO_PELO_BITBRAIN=0$' .env.producao
```

```sh
dc up -d web worker
```

Esperado no `grep -c`: `1`. (Para tirar a linha em vez de pôr `0`: `sed -i '/^LOGIN_SO_PELO_BITBRAIN=/d' .env.producao`, e o `grep -c '^LOGIN_SO_PELO_BITBRAIN=' .env.producao` deve dar `0`.) Ou, se preferir, restaure a cópia: `cp -p ~/backups-devolucoes/env.producao.antes-so-bitbrain .env.producao` (só se nada mais mudou no arquivo desde 7.2).

## Depois (o que ainda falta)
- O cadastro de usuário continua exigindo senha (com a chave "só pelo Bitbrain" ligada, a senha só serve na entrada de emergência dos Gestores).
- Redirecionar o endereço antigo (`sslip.io`) para o novo, só depois de ligar o "só pelo Bitbrain", para não quebrar o atalho do Operador antes da hora.
- A conexão direta com o ML (conectar as contas) segue em `docs/operacao/conexao-direta-ml.md`, que já usa as URLs novas (`https://devolucoes.bitbrain.com.br/api/ml/retorno` e `.../api/ml/notificacoes`).
