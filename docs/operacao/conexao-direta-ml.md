# Conexão direta com o Mercado Livre, conta por conta (extra)

Roteiro para a VPS, **um passo por vez**: cole o comando, devolva a saída e só siga quando estiver certo. A VPS é dividida com outros sistemas: **só mexa em `/opt/devolucoes`** e nos serviços do compose deste projeto.

Hoje o sistema lê o Mercado Livre pelo Bitbrain. Com este roteiro, **uma conta de cada vez** passa a ser lida direto pelo ML (token próprio, renovado sozinho). As outras continuam pelo Bitbrain. Nesta etapa só a **leitura** muda: o "OK" e a contestação continuam como são hoje (a etapa 2 cuida do envio automático).

**Regra do chat:** nenhum comando daqui imprime segredo. Se algum dia aparecer um valor de senha, chave ou `client_secret` na tela, **não cole no chat**: avise e a gente troca o valor.

## 0. Antes de tudo (a armadilha da VPS)
Em `/opt/devolucoes`, defina a função do compose. Ela tira do caminho a variável `IMAGEM_TAG` que o terminal web exporta (variável do shell vale mais que o `--env-file` e baixaria a imagem antiga):

```sh
cd /opt/devolucoes
dc() { env -u IMAGEM_TAG docker compose --env-file .env.producao -f docker-compose.prod.yml "$@"; }
```

- Nos `dc exec -T`, ponha `</dev/null` no fim (o `-T` engole as linhas coladas depois dele). Todos os comandos abaixo já vêm assim.
- Antes de subir, confira a imagem: `dc config --images` (só `--images`, sem mostrar segredo).
- Nunca cole `client_secret` ou chave no chat. Onde aparecer `<CLIENT_SECRET>`, digite o valor direto no `nano` da VPS.
- A função `dc` some se o terminal fechar: se isso acontecer, cole as duas linhas de novo.

## 1. Pré-requisito: a imagem deste ramo precisa estar publicada
Sem a imagem nova, o botão "Conectar direto no ML" **não aparece**. Antes de começar na VPS, confirme comigo (no computador, não na VPS):
- o ramo `ml-conexao-direta` foi juntado no `main`;
- o CI "Imagem de produção" desse commit terminou **verde** no GitHub;
- você anotou o **hash completo** (40 caracteres) do commit do merge: é a imagem nova.

Só siga se os três estiverem certos.

### 1.1 Cópias de segurança (a volta depende delas)
Primeiro, o `.env.producao` de hoje, com o `IMAGEM_TAG` antigo dentro, e um dump do banco:

```sh
mkdir -p ~/backups-devolucoes && chmod 700 ~/backups-devolucoes
cp -p .env.producao ~/backups-devolucoes/env.producao.antes-ml-direto && chmod 600 ~/backups-devolucoes/env.producao.antes-ml-direto
grep '^IMAGEM_TAG=' .env.producao
```

A última linha mostra a imagem **de hoje** (não é segredo). Devolva a saída. Pelo andamento, a imagem no ar é `e90a913bccc56938d6fed26f9adb532b63f9d368`; se vier outra, **pare** e me avise (a volta usa esse valor).

Agora o dump do banco:

```sh
DATA=$(date +%Y%m%d-%H%M); dc exec -T postgres pg_dump -U devolucoes -d devolucoes -Fc > ~/backups-devolucoes/banco-antes-ml-direto_$DATA.dump </dev/null; ls -lh ~/backups-devolucoes/banco-antes-ml-direto_$DATA.dump
```

Esperado: um arquivo de alguns MB (o último dump registrado tinha 393 entradas). Se ficar com poucos KB ou o comando der erro, **pare**.

Confira o conteúdo:

```sh
dc exec -T postgres pg_restore --list < ~/backups-devolucoes/banco-antes-ml-direto_$DATA.dump | head -5
```

Esperado: algumas linhas de cabeçalho e itens. Se vier erro, **pare**.

### 1.2 Trocar a imagem
Atualize os arquivos do projeto:

```sh
git pull --ff-only && git log --oneline -1
```

Agora guarde o hash novo numa variável. Eu te passo a linha já com os 40 caracteres no lugar de `COLE_AQUI`; não rode com `COLE_AQUI` escrito:

```sh
HASH_NOVO=COLE_AQUI
```

Troque o `IMAGEM_TAG`. O comando só grava se o hash tiver exatamente 40 letras e números; senão não mexe no arquivo e avisa:

```sh
if echo "$HASH_NOVO" | grep -Eq '^[0-9a-f]{40}$'; then sed -i "s/^IMAGEM_TAG=.*/IMAGEM_TAG=$HASH_NOVO/" .env.producao && grep '^IMAGEM_TAG=' .env.producao; else echo "HASH INVALIDO: nada foi alterado"; fi
```

Esperado: uma linha `IMAGEM_TAG=` seguida de 40 letras e números. Se aparecer `HASH INVALIDO`, **pare** e me avise: o arquivo não foi tocado. Depois baixe e confira (ainda **sem subir nada**):

```sh
dc pull web worker
dc config --images
```

Esperado: o `pull` termina sem erro e o `config --images` lista web e worker com o hash novo no fim do nome. Se disser "denied" ou "unauthorized", a imagem ficou privada: **pare** e me avise. Se o hash que aparece for o antigo, o `sed` não pegou: **pare**.

## 2. Criar o app no Mercado Livre (DevCenter, feito pelo usuário)
- Client ID do app: `1466849791700284`.
- **URL de retorno:** `https://devolucoes.179-199-128-100.sslip.io/api/ml/retorno`.
- **URL de avisos:** `https://devolucoes.179-199-128-100.sslip.io/api/ml/notificacoes`.
- **Permissões:** leitura e escrita, com acesso offline.
- **Tópico:** `post_purchase` (reclamações e ações das reclamações: `claims` e `claims_actions`).
- Se o domínio mudar depois, troque a URL no app e no `ML_REDIRECT_URI`; as contas já conectadas não precisam autorizar de novo.
- O `client_secret` aparece no DevCenter: **copie, mas não cole no chat**. Ele só será digitado no passo 4.

## 3. Conferir o banco (duas consultas)
**3.1** Os 5 `seller_id` precisam ser diferentes. A ligação da conta direta é pela conta do Bitbrain, e um vendedor repetido na lista bloqueia a conexão. Esta consulta deve voltar **vazia**:

```sh
dc exec -T postgres psql -U devolucoes -d devolucoes -c "select seller_id, count(*) from contas_bitbrain group by 1 having count(*) > 1;" </dev/null
```

Esperado: `(0 linhas)`. Se voltar alguma linha, pare: o Gestor corrige o cadastro antes de conectar qualquer conta.

**3.2** Não pode haver nenhuma conexão antiga do ML guardada. Uma linha antiga, sem conta do Bitbrain, seria renovada e receberia avisos sem passar pelo filtro de "recebe devoluções":

```sh
dc exec -T postgres psql -U devolucoes -d devolucoes -Atc "select count(*) from contas_marketplace;" </dev/null
```

Esperado: `0`. Se vier outro número, **pare** e rode (não mostra token):

```sh
dc exec -T postgres psql -U devolucoes -d devolucoes -c "select id, canal, seller_id, conta, situacao from contas_marketplace;" </dev/null
```

Devolva essa saída e espere a minha resposta.

## 4. As variáveis no `.env.producao`
São quatro: `ML_CLIENT_ID`, `ML_CLIENT_SECRET`, `ML_REDIRECT_URI` e `CHAVE_CRIPTOGRAFIA`. `ML_CONECTOR` continua `bitbrain` (não há valor novo). Sem as quatro, nada muda: não aparece o botão de conectar.

**4.1** Veja o que já existe, só os nomes e se estão preenchidos:

```sh
awk -F= '/^(ML_CLIENT_ID|ML_CLIENT_SECRET|ML_REDIRECT_URI|CHAVE_CRIPTOGRAFIA)=/{print $1, (length(substr($0, index($0,"=")+1))>0 ? "preenchida" : "vazia")}' .env.producao
```

Devolva a saída. Linha ausente = ainda não existe; "vazia" = existe sem valor (aí edite no `nano` em vez de acrescentar). Exceção: se `CHAVE_CRIPTOGRAFIA` aparecer "vazia", **pare** e me avise antes de seguir; não invente um valor (uma chave fora do formato impede web e worker de subir).

**4.2** Confira que o arquivo termina com quebra de linha (senão a primeira linha nova gruda na última):

```sh
[ -z "$(tail -c1 .env.producao)" ] && echo "termina com quebra de linha" || echo "SEM quebra de linha"
```

Se vier "SEM quebra de linha", rode `echo >> .env.producao` e confira de novo.

**4.3** Acrescente o ID e o endereço de retorno (só se ainda não existirem; não imprime nada):

```sh
grep -q '^ML_CLIENT_ID=' .env.producao || printf 'ML_CLIENT_ID=%s\n' 1466849791700284 >> .env.producao
grep -q '^ML_REDIRECT_URI=' .env.producao || printf 'ML_REDIRECT_URI=%s\n' https://devolucoes.179-199-128-100.sslip.io/api/ml/retorno >> .env.producao
```

**4.4** A chave de criptografia é **gerada direto no arquivo, sem aparecer na tela**, e só se ainda não existir:

```sh
grep -q '^CHAVE_CRIPTOGRAFIA=' .env.producao || printf 'CHAVE_CRIPTOGRAFIA=%s\n' "$(openssl rand -base64 32)" >> .env.producao
```

- **Guarde uma cópia fora da VPS**, no gerenciador de senhas: abra o arquivo no `nano` (`nano .env.producao`), copie só o valor da linha `CHAVE_CRIPTOGRAFIA=` **direto do terminal para o gerenciador**, e saia com Ctrl+X sem alterar. **Não cole a chave no chat**; devolva só "guardei".
- Não troque a chave depois de conectar. Com a chave perdida ou trocada, os tokens guardados não abrem: a conta direta **continua "ativa" na tela, mas a sincronização falha**, e o botão "Reconectar" **não aparece**. A saída é tocar em **Voltar ao Bitbrain** nessa conta e conectar de novo. O mesmo vale se as variáveis `ML_*` saírem do servidor depois.
- Nunca cole um valor "de exemplo": uma chave que não tenha 32 bytes em base64 faz o servidor recusar o ambiente e **web e worker não sobem**, para todas as contas.

**4.5** O `client_secret` é digitado por você, direto no arquivo (se a linha não existir ainda):

```sh
nano .env.producao
```

No fim do arquivo, acrescente `ML_CLIENT_SECRET=` e digite o valor logo depois, **sem aspas nem espaços**. Salve com Ctrl+O, Enter, e saia com Ctrl+X. Não devolva a tela do `nano` com o valor.

**4.6** Conferência final, sem mostrar valor: cada uma das quatro variáveis deve aparecer **uma vez e preenchida**:

```sh
for v in ML_CLIENT_ID ML_CLIENT_SECRET ML_REDIRECT_URI CHAVE_CRIPTOGRAFIA; do printf '%s ' "$v"; grep -c "^$v=." .env.producao; done
```

Esperado: as quatro linhas terminando em `1`. `0` = falta ou está vazia; `2` = repetida (apague a sobra no `nano`). **Não siga** com algo diferente de 1 em todas.

## 5. Subir
Esta parada recria web e worker: o sistema fica fora do ar por alguns instantes. Confira a imagem uma última vez e suba:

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
- migrações: `30` (a `0029` foi aplicada pelo web na subida; antes eram 29).

**Se web ou worker não ficarem `healthy`**, veja o log:

```sh
dc logs --tail 30 web </dev/null
```

Se aparecer "Variáveis de ambiente inválidas", o log diz **qual variável** (só o nome). Corrija no `nano` e rode `dc up -d web worker` de novo. Se não resolver, **volte tudo** (isto troca o `.env.producao` pelo de antes, com a imagem antiga e sem as variáveis `ML_*`, e **descarta qualquer edição feita no arquivo depois do backup do passo 1.1**):

```sh
cp ~/backups-devolucoes/env.producao.antes-ml-direto .env.producao
dc up -d web worker
```

A migração `0029` só acrescenta uma coluna: a imagem antiga funciona com ela. Depois confira com `dc ps` e `/api/saude`.

## 6. Conta piloto (a de menor movimento)
1. Entre como Gestor, em **Configurações › Mercado Livre**. Cada conta do Bitbrain mostra "Conexão: Bitbrain".
2. Na conta piloto, toque em **Conectar direto no ML**. O ML abre; entre **com a conta daquela loja** e autorize. Outra conta é recusada com aviso.
3. Ao voltar, o cartão mostra a conexão direta e **Voltar ao Bitbrain**.
4. Toque em **Sincronizar agora** e confira que a varredura da conta rodou sem erro (última sincronização andou). **Se o toque logo depois de conectar der erro, recarregue a página** (F5 ou puxar para atualizar) e toque de novo: é esperado com o ML real e não estraga nada.
5. Abra uma devolução dessa conta pela tela e confira que os dados batem com o ML.
6. Espere um aviso do ML chegar (devolução nova ou mudança) e confira que foi sincronizada. Para ver o aviso chegar, rode **antes** e **depois** (não mostra o conteúdo do aviso):

```sh
dc exec -T postgres psql -U devolucoes -d devolucoes -c "select count(*) as avisos, max(recebida_em) as ultimo from notificacoes_recebidas;" </dev/null
dc exec -T postgres psql -U devolucoes -d devolucoes -c "select id, topico, recurso, referencia_externa, recebida_em, processada_em from notificacoes_recebidas order by id desc limit 1;" </dev/null
```

   A contagem sobe e o `ultimo` anda quando o aviso chega; `processada_em` preenchido = a sincronização já tratou o aviso.
7. Deixe **um dia** rodando antes de conectar as outras.

Se o cartão mostrar **Reconectar**, o token caiu: toque, autorize de novo. A conta direta em Reconectar **para de sincronizar e alerta**; ela não volta sozinha ao Bitbrain.

## 7. As outras 4 contas
Repita o passo 6 em cada uma, uma por dia ou conforme o usuário preferir.

## 8. Voltar atrás
- **Uma conta só:** no cartão da conta, **Voltar ao Bitbrain** (segundo toque para confirmar). A conta volta a ser lida pelo Bitbrain na hora; as devoluções já criadas ficam como estão. Se a tela disser "Esta conta já está no Bitbrain", ela já estava assim.
- **Tudo (imagem anterior).** Ordem importa:
  1. **Antes de trocar a imagem**, em **cada conta direta**, toque em **Voltar ao Bitbrain**. A imagem antiga calcula "Conta do ML precisa reconectar" pela linha mais antiga de `contas_marketplace`, sem olhar o modo, e **não tem botão para resolver**; sem essa volta, o alerta ficaria preso.
  2. Confira que não sobrou conta direta (esperado `0`):

     ```sh
     dc exec -T postgres psql -U devolucoes -d devolucoes -Atc "select count(*) from contas_marketplace;" </dev/null
     ```
  3. Volte a imagem, **de uma destas duas formas**:
     - só o `IMAGEM_TAG` (mantém o resto do arquivo): `sed -i 's/^IMAGEM_TAG=.*/IMAGEM_TAG=e90a913bccc56938d6fed26f9adb532b63f9d368/' .env.producao && grep '^IMAGEM_TAG=' .env.producao` (esse é o hash da imagem no ar antes deste roteiro; se o passo 1.1 mostrou outro, use o que ele mostrou);
     - o arquivo inteiro de antes: `cp ~/backups-devolucoes/env.producao.antes-ml-direto .env.producao`. **Atenção:** isso **descarta qualquer edição feita no arquivo depois do backup**, e tira também as variáveis `ML_*`.
  4. Recrie, o que **para web e worker por alguns instantes**: `dc config --images` e depois `dc up -d web worker`.
  5. Confira `dc ps` e `curl -s http://127.0.0.1:3020/api/saude`.

  A imagem antiga, no modo bitbrain, ignora as contas diretas (a migração `0029` só acrescenta). Tire o app do ar no ML só se for abandonar a ideia.
- **Banco:** o dump do passo 1.1 (`~/backups-devolucoes/banco-antes-ml-direto_*.dump`) só se usa em último caso, e restaurar apaga o que entrou depois dele. Não restaure sem combinar comigo.

## Depois (etapa 2, ainda não feita)
- Envio automático do "OK" e da contestação pela conta direta (desligado por padrão, por conta).
- Pedido novo do usuário, ainda em desenho: entrar nas devoluções só com conta do Bitbrain, por subdomínio do Bitbrain.
