# Entrada pelo Bitbrain, na VPS (extra)

Roteiro para a VPS, **um passo por vez**: cole o comando, devolva a saída e só siga quando estiver certo. A VPS é dividida com outros sistemas: **só mexa em `/opt/devolucoes`**, nos dois arquivos de nginx das Devoluções (passo 2) e nos serviços do compose deste projeto. Nada no nginx global, nada de outros sites.

Quem está logado no Bitbrain passa a entrar nas Devoluções sem segunda senha: o Bitbrain assina um passe de 60 segundos, que vale uma vez, e as Devoluções abrem a sessão. **Ninguém é criado sozinho**: o e-mail da conta do Bitbrain precisa já existir em **Configurações › Usuários** das Devoluções (papel e empresas continuam sendo daqui). O login com senha continua funcionando igual. Sem a variável `BITBRAIN_PASSE_SEGREDO`, nada muda: a rota recusa, o emblema e o link não aparecem.

**Regra do chat:** nenhum comando daqui imprime segredo. O segredo do passe **nunca vai para o chat**: ele é digitado direto no `nano` da VPS. Se algum dia um valor de senha, chave ou segredo aparecer na tela, **não cole no chat**: avise e a gente troca o valor.

## Ordem para ligar (resumo)
1. Imagem deste ramo publicada (passo 1).
2. `location = /entrar` nos **dois** arquivos de nginx (passo 2).
3. `BITBRAIN_ENTRADA_URL` e `BITBRAIN_PASSE_SEGREDO` no `.env.producao` e `dc up -d web worker` (passo 3).
4. O mesmo segredo no `.env` do Bitbrain, como `DEVOLUCOES_PASSE_SEGREDO` (feito pelo lado do Bitbrain, passo 4). Enquanto não estiver lá, o emblema e a rota do lado deles ficam desligados.
5. Teste: logado no Bitbrain, abrir `https://app.bitbrain.com.br/devolucoes/entrar` (passo 5).
6. Volta (passo 6).

## 0. Antes de tudo (a armadilha da VPS)
Em `/opt/devolucoes`, defina a função do compose. Ela tira do caminho a variável `IMAGEM_TAG` que o terminal web exporta (variável do shell vale mais que o `--env-file` e baixaria a imagem antiga):

```sh
cd /opt/devolucoes
dc() { env -u IMAGEM_TAG docker compose --env-file .env.producao -f docker-compose.prod.yml "$@"; }
```

- Nos `dc exec -T`, ponha `</dev/null` no fim (o `-T` engole as linhas coladas depois dele). Todos os comandos abaixo já vêm assim.
- Antes de subir, confira a imagem: `dc config --images` (só `--images`, sem mostrar segredo).
- A função `dc` some se o terminal fechar: se isso acontecer, cole as duas linhas de novo.
- **Nunca** use `restart` no nginx: só `nginx -t && systemctl reload nginx`.

Os dois endereços das Devoluções respondem: `https://devolucoes.bitbrain.com.br` (certificado até 09/03/2027, feito pela equipe do Bitbrain, apontando para o contêiner em `127.0.0.1:3020`) e o antigo `devolucoes.179-199-128-100.sslip.io`. **Este roteiro não mexe em DNS, certificado nem `server_name`**: só confere. Confira agora:

```sh
curl -s https://devolucoes.bitbrain.com.br/api/saude
curl -s https://devolucoes.179-199-128-100.sslip.io/api/saude
```

Esperado nos dois: `{"status":"ok","banco":"ok","fila":"ok"}`. Se algum não responder, **pare** e me avise.

## 1. Pré-requisito: a imagem deste ramo precisa estar publicada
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

A última linha mostra a imagem **de hoje** (não é segredo). **Anote e devolva a saída**: a volta usa esse valor.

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

Anote quantas migrações existem hoje (depois da subida do passo 3 o número sobe em 1: a `0030` só acrescenta tabela e colunas):

```sh
dc exec -T postgres psql -U devolucoes -d devolucoes -Atc "select count(*) from drizzle.__drizzle_migrations" </dev/null
```

### 1.2 Trocar a imagem (ainda sem subir)
Atualize os arquivos do projeto:

```sh
git pull --ff-only && git log --oneline -1
```

Guarde o hash novo numa variável. Eu te passo a linha já com os 40 caracteres no lugar de `COLE_AQUI`; não rode com `COLE_AQUI` escrito:

```sh
HASH_NOVO=COLE_AQUI
```

Troque o `IMAGEM_TAG`. O comando só grava se o hash tiver exatamente 40 letras e números; senão não mexe no arquivo e avisa:

```sh
if echo "$HASH_NOVO" | grep -Eq '^[0-9a-f]{40}$'; then sed -i "s/^IMAGEM_TAG=.*/IMAGEM_TAG=$HASH_NOVO/" .env.producao && grep '^IMAGEM_TAG=' .env.producao; else echo "HASH INVALIDO: nada foi alterado"; fi
```

Esperado: uma linha `IMAGEM_TAG=` seguida de 40 letras e números. Se aparecer `HASH INVALIDO`, **pare**: o arquivo não foi tocado. Depois baixe e confira (ainda **sem subir nada**):

```sh
dc pull web worker
dc config --images
```

Esperado: o `pull` termina sem erro e o `config --images` lista web e worker com o hash novo no fim do nome. Se disser "denied" ou "unauthorized", **pare** e me avise. Se o hash que aparece for o antigo, o `sed` não pegou: **pare**.

## 2. Nginx: `location = /entrar` nos dois arquivos
Por que: o passe vai na query (`/entrar?passe=...`). Com `access_log off` nesse `location`, a query com o passe **não entra no log do nginx**. O passe vale 60 segundos e uma vez só, mas não precisa ficar em arquivo nenhum.

Há **dois** arquivos das Devoluções na VPS, e os dois recebem o mesmo trecho, **à mão, sem sobrescrever** (eles já diferem do repositório; o certbot mexeu neles):
- `/etc/nginx/sites-available/devolucoes-bitbrain`: serve `devolucoes.bitbrain.com.br`. O arquivo fica **só na VPS** (não existe no repositório; o repositório só tem o modelo do outro).
- `/etc/nginx/sites-available/devolucoes`: serve o endereço do sslip.io. O modelo dele é `docker/nginx/devolucoes.conf`, que já tem o trecho.

Faça **um arquivo por vez**: os passos 2.1 a 2.5 para o `devolucoes-bitbrain`; depois repita os mesmos passos para o `devolucoes`.

### 2.1 Cópia do arquivo (com a data no nome)
Para o `devolucoes-bitbrain`:

```sh
DATA=$(date +%Y%m%d-%H%M); cp -p /etc/nginx/sites-available/devolucoes-bitbrain /etc/nginx/sites-available/devolucoes-bitbrain.antes-entrada_$DATA; ls -l /etc/nginx/sites-available/devolucoes-bitbrain*; echo $DATA
```

**Anote a data que o último comando imprimiu**: a volta usa o nome da cópia.

### 2.2 Onde colar (me devolva esta saída antes de editar)
Mostra só as linhas de estrutura do arquivo (não tem segredo):

```sh
grep -nE '^[[:space:]]*(server[[:space:]]*\{|server_name|listen|location|access_log)' /etc/nginx/sites-available/devolucoes-bitbrain
```

Devolva a saída. **Com ela eu te digo o número da linha** onde colar. O trecho entra **logo antes da linha `location / {` que fica dentro do bloco `server` com `listen 443`**. Se a saída mostrar mais de uma linha `location / {`, ou já mostrar `location = /entrar`, **não edite**: espere a minha resposta.

### 2.3 Colar o trecho (nano)
Abra o arquivo já na linha que eu indicar (troque `NNN` pelo número; o cursor cai no começo dessa linha):

```sh
nano +NNN /etc/nginx/sites-available/devolucoes-bitbrain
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

### 2.4 Conferir a sintaxe
```sh
nginx -t
```

Esperado: `syntax is ok` e `test is successful`. **Se falhar: pare.** Restaure a cópia (troque `DATA_ANOTADA` pela data do passo 2.1) e confira de novo, sem recarregar nada:

```sh
cp -p /etc/nginx/sites-available/devolucoes-bitbrain.antes-entrada_DATA_ANOTADA /etc/nginx/sites-available/devolucoes-bitbrain && nginx -t
```

E me mande a saída do `nginx -t` que falhou.

### 2.5 Recarregar (nunca reiniciar)
Só depois do `nginx -t` bom (e, na primeira volta do passo, **só depois dos dois arquivos editados**; veja 2.6):

```sh
nginx -t && systemctl reload nginx
```

### 2.6 O segundo arquivo
Repita **2.1 a 2.4** trocando o nome do arquivo por `/etc/nginx/sites-available/devolucoes` (cópia `devolucoes.antes-entrada_$DATA`). Só o `nginx -t` do segundo arquivo bom libera o recarregamento. Se preferir, recarregue entre um arquivo e outro: o `nginx -t && systemctl reload nginx` é o mesmo.

Confira que os dois arquivos têm o trecho exatamente uma vez:

```sh
grep -c 'location = /entrar' /etc/nginx/sites-available/devolucoes-bitbrain /etc/nginx/sites-available/devolucoes
```

Esperado: `1` para cada arquivo. E que os dois estão ligados ao nginx (só lista; não muda nada):

```sh
ls -l /etc/nginx/sites-enabled/ | grep devolucoes
```

Devolva as saídas. Se algum dos dois não aparecer ligado, **pare** e me avise: não crie ligação por conta própria.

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
awk '/^BITBRAIN_PASSE_SEGREDO=/{print (length(substr($0, index($0,"=")+1)) >= 32 ? "segredo com 32 ou mais caracteres" : "SEGREDO CURTO")}' .env.producao
```

Esperado: as quatro linhas terminando em `1` e `segredo com 32 ou mais caracteres`. `0` = falta ou está vazia; `2` = repetida (apague a sobra no `nano`). **Não siga** com algo diferente disso.

**3.6** Subir. Esta parada recria web e worker: o sistema fica fora do ar por alguns instantes. Confira a imagem uma última vez e suba:

```sh
dc config --images
dc up -d web worker
```

Espere cerca de um minuto e confira:

```sh
dc ps
curl -s http://127.0.0.1:3020/api/saude
dc exec -T postgres psql -U devolucoes -d devolucoes -Atc "select count(*) from drizzle.__drizzle_migrations" </dev/null
```

Esperado:
- `dc ps`: web e worker `healthy` (podem levar até 1 minuto), postgres `healthy`;
- `/api/saude`: `{"status":"ok","banco":"ok","fila":"ok"}`;
- migrações: o número anotado no passo 1.1 **mais 1** (a `0030` foi aplicada pelo web na subida).

**Se web ou worker não ficarem `healthy`**, veja o log:

```sh
dc logs --tail 30 web </dev/null
```

Se aparecer "Variáveis de ambiente inválidas", o log diz **qual variável** (só o nome). Corrija no `nano` e rode `dc up -d web worker` de novo. Se não resolver, siga o passo 6 (volta).

**3.7** Conferir pelos dois endereços (ainda **sem** o segredo no Bitbrain, então a entrada de verdade não funciona; isto só mostra que a rota e o nginx estão certos). Sem passe, a rota recusa e manda para a tela "Não foi possível entrar":

```sh
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' https://devolucoes.bitbrain.com.br/entrar
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' https://devolucoes.179-199-128-100.sslip.io/entrar
```

Esperado nos dois: `303` e o destino terminando em `/entrar/falhou`. E que o login mostra o emblema (a página só o mostra com as duas variáveis preenchidas):

```sh
curl -s https://devolucoes.bitbrain.com.br/login | grep -c 'Entrar pelo Bitbrain'
```

Esperado: `1` ou mais. `0` = a entrada está desligada (variável ausente ou não carregada): **pare** e me avise.

Por fim, a prova de que o passe não vai para o log do nginx. O nome do arquivo de log abaixo é o **padrão do nginx** (não está nos documentos do projeto): se ele não existir, devolva a mensagem e eu te digo qual é. Faça um pedido com um passe falso e procure por ele:

```sh
curl -s -o /dev/null 'https://devolucoes.bitbrain.com.br/entrar?passe=teste-sem-valor-nenhum'
grep -c 'teste-sem-valor-nenhum' /var/log/nginx/access.log
```

Esperado: `0`.

## 4. O segredo do lado do Bitbrain
Feito **pela equipe do Bitbrain**, no `.env` do servidor deles: `DEVOLUCOES_PASSE_SEGREDO=` com o **mesmo texto** da `BITBRAIN_PASSE_SEGREDO` daqui. Enquanto ele não estiver lá, o emblema e a rota do lado deles ficam desligados e nada acontece do lado de lá. Daqui não há comando: espere o aviso de que foi feito.

## 5. Teste de verdade
1. Entre no Bitbrain (`https://app.bitbrain.com.br`) com a **sua conta**. O e-mail dela precisa existir e estar **ativo** em Configurações › Usuários das Devoluções.
2. Abra `https://app.bitbrain.com.br/devolucoes/entrar`.
3. Esperado: você cai direto em `https://devolucoes.bitbrain.com.br/fluxo` (Gestor) ou `/bancada` (Operador), **sem pedir senha**, e a barra de endereço **não mostra** `passe=`.
4. Como Gestor, abra **Configurações › Usuários**: o seu cartão mostra "Entra pelo Bitbrain" e a última entrada.
5. Teste as duas recusas: (a) a mesma entrada, de novo, pelo **mesmo endereço antigo do navegador** (voltar e recarregar) mostra "Não foi possível entrar", porque o passe vale uma vez; (b) uma conta do Bitbrain cujo e-mail **não existe** nas Devoluções mostra "Sem acesso às Devoluções" (peça para alguém sem cadastro tentar, ou pule este item).
6. Se algo falhar, veja só o motivo no log (o log nunca traz o passe, o segredo nem o e-mail):

```sh
dc logs --tail 20 web </dev/null | grep entrada-bitbrain
```

Devolva a saída: cada linha tem só a palavra do motivo (por exemplo `assinatura`, `vencido`, `repetido`, `sem_acesso`).

Se a pessoa for **desligada no Bitbrain**, a sessão dela nas Devoluções que veio pelo Bitbrain cai em **até 1 hora** (o worker confere de hora em hora). Para tirar na hora, use **Desligar do Bitbrain** no cartão dela, em Configurações › Usuários (segundo toque para confirmar), ou **Desativar** o usuário.

## 6. Voltar atrás
- **Só desligar a entrada (o jeito mais simples; o resto fica como está):** tire as duas variáveis e recrie web e worker:

  ```sh
  sed -i '/^BITBRAIN_ENTRADA_URL=/d;/^BITBRAIN_PASSE_SEGREDO=/d' .env.producao
  for v in BITBRAIN_ENTRADA_URL BITBRAIN_PASSE_SEGREDO; do printf '%s ' "$v"; grep -c "^$v=" .env.producao; done
  ```

  Esperado: as duas terminando em `0`. Depois (isto **para web e worker por alguns instantes**):

  ```sh
  dc config --images
  dc up -d web worker
  ```

  Confira `dc ps` e `curl -s http://127.0.0.1:3020/api/saude`. As sessões já abertas pelo Bitbrain seguem até vencer (12 horas); para encerrar todas, desative os usuários em Configurações › Usuários ou use **Desligar do Bitbrain** em cada cartão antes de tirar as variáveis. O login com senha nunca deixou de funcionar.
- **Voltar o `.env.producao` inteiro:** `cp ~/backups-devolucoes/env.producao.antes-entrada-bitbrain .env.producao` (volta também o `IMAGEM_TAG` de antes). **Atenção:** isso **descarta qualquer edição feita no arquivo depois do backup do passo 1.1**. Depois, `dc config --images` e `dc up -d web worker`.
- **Voltar só a imagem:** `sed -i 's/^IMAGEM_TAG=.*/IMAGEM_TAG=HASH_ANOTADO/' .env.producao && grep '^IMAGEM_TAG=' .env.producao`, trocando `HASH_ANOTADO` pelo valor que o passo 1.1 mostrou (40 letras e números; confira antes de rodar). Depois, `dc config --images` e `dc up -d web worker`. A migração `0030` só acrescenta tabela e colunas: a imagem antiga funciona com ela.
- **Nginx:** o `location = /entrar` pode ficar (sem a imagem nova, ele leva a uma página não encontrada, e só afeta esse caminho). Para tirar, restaure as cópias do passo 2.1 e recarregue:

  ```sh
  cp -p /etc/nginx/sites-available/devolucoes-bitbrain.antes-entrada_DATA_ANOTADA /etc/nginx/sites-available/devolucoes-bitbrain
  cp -p /etc/nginx/sites-available/devolucoes.antes-entrada_DATA_ANOTADA /etc/nginx/sites-available/devolucoes
  nginx -t && systemctl reload nginx
  ```

  (Troque `DATA_ANOTADA` pela data de cada cópia; se as duas foram feitas em minutos diferentes, as datas são diferentes. Confira com `ls /etc/nginx/sites-available/devolucoes*`.) Se o `nginx -t` falhar, **pare** e me avise: não recarregue.
- **Banco:** o dump do passo 1.1 (`~/backups-devolucoes/banco-antes-entrada-bitbrain_*.dump`) só se usa em último caso, e restaurar apaga o que entrou depois dele. Não restaure sem combinar comigo.

## Limites conhecidos
- Quem tem um passe próprio pode fazer **outra pessoa** entrar na conta dele, se ela abrir o link em 60 segundos (o passe é assinado, mas quem o recebe o apresenta). Não há como evitar só do nosso lado; por isso o passe vale 60 segundos e uma vez.
- Um passe vale uma vez: apertar "voltar" e recarregar a entrada mostra "Não foi possível entrar" (é esperado).

## Depois (fase 2, ainda não feita)
- Chave "só pelo Bitbrain": poder desligar o login com senha de quem entra pelo Bitbrain (hoje o login com senha segue como está, e o cadastro de usuário continua exigindo senha).
- Entrada de emergência, para o caso de o Bitbrain estar fora do ar.
- Redirecionar o endereço antigo (`sslip.io`) para o novo, só depois da fase 2, para não quebrar o atalho do Operador antes da hora.
- Trocar as duas URLs do app no ML pelas do endereço novo (`https://devolucoes.bitbrain.com.br/api/ml/retorno` e `.../api/ml/notificacoes`) e o `ML_REDIRECT_URI` igual à de retorno: ver `docs/operacao/conexao-direta-ml.md`.
