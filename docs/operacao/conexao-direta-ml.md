# Conexão direta com o Mercado Livre, conta por conta (extra)

Roteiro para a VPS, **um passo por vez**: cole o comando, devolva a saída e só siga quando estiver certo.

Hoje o sistema lê o Mercado Livre pelo Bitbrain. Com este roteiro, **uma conta de cada vez** passa a ser lida direto pelo ML (token próprio, renovado sozinho). As outras continuam pelo Bitbrain. Nesta etapa só a **leitura** muda: o "OK" e a contestação continuam como são hoje (a etapa 2 cuida do envio automático).

## 0. Antes de tudo (a armadilha da VPS)
Em `/opt/devolucoes`, defina a função do compose. Ela tira do caminho a variável `IMAGEM_TAG` que o terminal web exporta (variável do shell vale mais que o `--env-file` e baixaria a imagem antiga):

```sh
cd /opt/devolucoes
dc() { env -u IMAGEM_TAG docker compose --env-file .env.producao -f docker-compose.prod.yml "$@"; }
```

- Nos `dc exec -T`, ponha `</dev/null` no fim (o `-T` engole as linhas coladas depois dele).
- Antes de subir, confira a imagem: `dc config --images` (só `--images`, sem mostrar segredo).
- Nunca cole `client_secret` no chat. Onde aparecer `<CLIENT_SECRET>`, digite o valor direto no `nano` da VPS.

## 1. Criar o app no Mercado Livre (DevCenter, feito pelo usuário)
- Client ID do app: `1466849791700284`.
- **URL de retorno:** `https://devolucoes.179-199-128-100.sslip.io/api/ml/retorno`.
- **URL de avisos:** `https://devolucoes.179-199-128-100.sslip.io/api/ml/notificacoes`.
- **Permissões:** leitura e escrita, com acesso offline.
- **Tópico:** `post_purchase` (reclamações e ações das reclamações: `claims` e `claims_actions`).
- Se o domínio mudar depois, troque a URL no app e no `ML_REDIRECT_URI`; as contas já conectadas não precisam autorizar de novo.

## 2. Conferir os 5 `seller_id` (um por conta)
A ligação da conta direta é pela conta do Bitbrain, e um vendedor repetido na lista bloqueia a conexão. Esta consulta deve voltar **vazia**:

```sh
dc exec -T postgres psql -U devolucoes -d devolucoes -c "select seller_id, count(*) from contas_bitbrain group by 1 having count(*) > 1;" </dev/null
```

Se voltar alguma linha, pare: o Gestor corrige o cadastro antes de conectar qualquer conta.

## 3. As variáveis no `.env.producao`
Faça um backup do arquivo e edite:

```sh
cp .env.producao ~/backups-devolucoes/env.producao.antes-ml-direto
nano .env.producao
```

Acrescente (ou preencha) estas linhas, sem aspas nem espaços:

```
ML_CLIENT_ID=1466849791700284
ML_CLIENT_SECRET=<CLIENT_SECRET>
ML_REDIRECT_URI=https://devolucoes.179-199-128-100.sslip.io/api/ml/retorno
CHAVE_CRIPTOGRAFIA=<32 bytes em base64>
```

- `ML_CONECTOR` continua `bitbrain`. Não há valor novo.
- `CHAVE_CRIPTOGRAFIA`: se ainda não existe, gere com `openssl rand -base64 32`. **Guarde uma cópia fora da VPS:** com ela perdida, os tokens guardados não abrem e todas as contas diretas pedem Reconectar. Não troque depois de conectar.
- Sem as quatro variáveis, nada muda: não aparece o botão de conectar.

Depois, recrie web e worker e confira:

```sh
dc up -d web worker
dc ps
curl -s http://127.0.0.1:3020/api/saude
```

Deve voltar `{"status":"ok","banco":"ok"}`, web e worker healthy, e a migração `0029` aplicada (30 migrações).

## 4. Conta piloto (a de menor movimento)
1. Entre como Gestor, em **Configurações › Mercado Livre**. Cada conta do Bitbrain mostra "Conexão: Bitbrain".
2. Na conta piloto, toque em **Conectar direto no ML**. O ML abre; entre **com a conta daquela loja** e autorize. Outra conta é recusada com aviso.
3. Ao voltar, o cartão mostra a conexão direta e **Voltar ao Bitbrain**.
4. Toque em **Sincronizar agora** e confira que a varredura da conta rodou sem erro (última sincronização andou).
5. Abra uma devolução dessa conta pela tela e confira que os dados batem com o ML.
6. Espere um aviso do ML chegar (devolução nova ou mudança) e conferir que foi sincronizada.
7. Deixe **um dia** rodando antes de conectar as outras. Confirme também, com o ML real, que tocar em outra ação logo depois de conectar funciona sem recarregar a tela.

Se o cartão mostrar **Reconectar**, o token caiu: toque, autorize de novo. A conta direta em Reconectar **para de sincronizar e alerta**; ela não volta sozinha ao Bitbrain.

## 5. As outras 4 contas
Repita o passo 4 em cada uma, uma por dia ou conforme o usuário preferir.

## 6. Voltar atrás
- **Uma conta só:** no cartão da conta, **Voltar ao Bitbrain**. A conta volta a ser lida pelo Bitbrain na hora; as devoluções já criadas ficam como estão.
- **Tudo (imagem anterior):** `cp ~/backups-devolucoes/env.producao.antes-ml-direto .env.producao`, ajuste o `IMAGEM_TAG` para a imagem de antes e `dc up -d web worker`. A imagem antiga, no modo bitbrain, ignora as contas diretas: todas voltam ao Bitbrain sem ajuste no banco (a migração `0029` só acrescenta). Tire o app do ar no ML só se for abandonar a ideia.

## Depois (etapa 2, ainda não feita)
- Envio automático do "OK" e da contestação pela conta direta (desligado por padrão, por conta).
- Pedido novo do usuário, ainda em desenho: entrar nas devoluções só com conta do Bitbrain, por subdomínio do Bitbrain.
