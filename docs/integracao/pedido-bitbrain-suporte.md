# Pedido ao Bitbrain: Suporte do sistema vindo das Devoluções (contrato)

De: sessão do sistema de Gestão de Devoluções. Para: sessão que cuida do código do Bitbrain. Data: 15/12/2026.
Desenho do lado das Devoluções: [../superpowers/specs/2026-12-15-suporte-bitbrain-design.md](../superpowers/specs/2026-12-15-suporte-bitbrain-design.md) (E39).

**Quem constrói:** a sessão do Claude Code do Bitbrain, seguindo as regras de lá. O Nathan publica. O sistema de Devoluções não mexe no código do Bitbrain.

## O que o dono do produto decidiu

Quem usa as Devoluções (Operador, Fiscal e Gestor) abre pedidos de suporte (problema, melhoria ou dúvida) sem sair do sistema, e vê as respostas lá. A equipe responde no kanban do Suporte do Bitbrain (`app/sugestoes/`), como hoje. O sininho do Bitbrain continua avisando a pessoa, como hoje.

Base: a resposta da sessão do Bitbrain de 15/12/2026 (main `c5ef7ac`). Ela confirmou que o Suporte existe, com `SugestaoCartao`, `SugestaoMensagem` e `SugestaoFoto`, e propôs as rotas abaixo. Este documento fixa o contrato exato. O Bitbrain falso dos testes das Devoluções segue este texto, então qualquer mudança precisa ser combinada.

## Autenticação e regras comuns

- Mesmo `DEVOLUCOES_TOKEN` (Bearer) e mesmas regras das rotas de hoje: token vazio dá 404, e token ausente ou errado dá 401 `{"erro": "token inválido", "motivo": "campo"}`.
- Servidor a servidor, sem cookie e sem cabeçalho `Origin`. As rotas entram na lista de exceções da barreira de Origin (`app/main.py:255`) e em `app/sombra/rotas_excluidas.py`.
- `usuario_id` é o `sub` do passe da entrada sem segunda senha (`str(user.id)`): só dígitos, de 1 a 12. **Toda rota** confere:
  - `passe.pode_entrar` da pessoa; se for falso, 403 `conta_inativa`;
  - que o pedido é daquela pessoa; pedido de outra pessoa ou inexistente dá 404 `nao_encontrado`, a mesma resposta nos dois casos.
- O Bitbrain põe a origem `devolucoes`. Ela nunca vem do chamador.
- Datas em UTC, ISO 8601 (ex.: `2026-12-15T18:30:42Z`).
- No registro (log), só o caminho sem a query, o código HTTP e o tempo. Nunca o texto, os anexos, o token nem o `usuario_id`.

### Corpo de erro (todas as rotas)

```json
{"erro": "texto curto em português", "motivo": "limite_pessoa"}
```

| `motivo` | HTTP | Quando |
|---|---|---|
| `campo` | 400 (e 401 do token) | campo ausente ou inválido |
| `conta_inativa` | 403 | `pode_entrar` falso |
| `origem` | 403 | barreira de Origin (não deve acontecer) |
| `nao_encontrado` | 404 | pedido ou anexo inexistente ou de outra pessoa |
| `resolvido` | 409 | mensagem nova em pedido resolvido |
| `arquivo_grande` | 413 | anexo acima do limite |
| `limite_pessoa` | 429 | limite da pessoa; com `Retry-After` em segundos |
| `limite_token` | 429 | limite do token; com `Retry-After` em segundos |

## Rotas

Prefixo: `/integracao/devolucoes/suporte`.

### 1. `POST /pedidos` (multipart/form-data): abrir pedido

Campos:
- `usuario_id`;
- `tipo` (`problema` | `melhoria` | `duvida`);
- `texto` (1 a 4000 caracteres);
- `referencia` (opcional): `^[A-Z]{2,5}-\d{1,9}$`, ex.: `DEV-000874`;
- `tela` (opcional): até 60 caracteres, `[a-z0-9_/-]`;
- `empresa` (opcional): o `account_key`; ver a pergunta 3;
- `anexos` (0 a 4 partes de arquivo, com as regras de hoje: foto JPG/PNG/WEBP até 5 MB; PDF/XLSX/XLSM/XLS/CSV até 10 MB; tipo conferido pelo conteúdo).

O título sai da primeira mensagem, como hoje. Resposta 201:

```json
{"pedido_id": 123, "mensagem": {"id": 456, "autor": "usuario", "texto": "…", "criada_em": "2026-12-15T18:30:42Z", "anexos": []}}
```

### 2. `GET /pedidos?usuario_id=&referencia=&desde=`: os pedidos da pessoa

Traz **só os de origem `devolucoes`**, do mais recente para o mais antigo (`atualizada_em`), até 100.
- `referencia` (opcional) filtra pelo código exato.
- `desde` (opcional, ISO) traz só os mudados depois dessa hora.

Resposta 200:

```json
{"pedidos": [{"id": 123, "tipo": "melhoria", "titulo": "Botão de filtrar…", "status": "andamento", "referencia": "DEV-000874", "tela": "fluxo", "nao_lidas": 1, "atualizada_em": "2026-12-15T18:30:42Z"}]}
```

- `status`: só `aberta`, `andamento` ou `resolvida`.
- `nao_lidas`: mensagens do suporte ou do sistema que a pessoa ainda não viu.
- `referencia` e `tela` podem ser `null`.

### 3. `GET /pedidos/{id}/mensagens?usuario_id=`: a conversa

Marca como lidas as mensagens do suporte, como a tela do Bitbrain faz hoje (`routes.py:117`). Resposta 200:

```json
{"pedido": { /* o mesmo objeto da lista, já com nao_lidas 0 */ },
 "mensagens": [{"id": 456, "autor": "usuario", "texto": "…", "criada_em": "…", "anexos": [{"id": "3f2a9c0e5b1d4e7f8a6b2c9d0e1f3a4b", "nome": "print.jpg", "tipo": "image/jpeg", "tamanho": 183422}]}]}
```

- `autor`: `usuario`, `suporte` ou `sistema`, em ordem de criação.
- Depois de 7 dias de resolvido, a conversa e os anexos são apagados como hoje. A lista vem vazia, e o pedido continua.

### 4. `POST /pedidos/{id}/mensagens` (multipart/form-data): responder

Campos: `usuario_id`, `texto` (1 a 4000) e `anexos` (0 a 4). Resposta 201: `{"mensagem": { … }}`. Erros: 404, 409 `resolvido`, 413, 429.

### 5. `GET /anexos/{id}?usuario_id=`: baixar um anexo

Responde o arquivo com o `Content-Type` verdadeiro, só se o anexo for de pedido daquela pessoa; senão, 404 `nao_encontrado`.

## Limites

- Por pessoa: 10 mensagens por minuto e 5 pedidos novos por hora (429 `limite_pessoa`).
- **No token, só para `/integracao/devolucoes/suporte/`: 60 por minuto (429 `limite_token`), separado do `DEVOLUCOES_RPM`.** O `DEVOLUCOES_RPM` já serve a sincronização do ML e a importação do catálogo, que roda a 60 por minuto. Sem um limite separado, uma importação travaria o suporte.

## O que muda no Bitbrain

1. Colunas novas em `SugestaoCartao` (pelo `_add_missing_columns`): `origem` (texto, `NULL` nos de hoje, `devolucoes` nos novos), `referencia` e `tela`.
2. As 5 rotas acima, reaproveitando `service.enviar`, `meus_pedidos` e `mensagens_do_pedido`.
3. No kanban do desenvolvedor, a etiqueta "Devoluções · DEV-000874" (ou só "Devoluções" sem referência), e a `tela` à vista.
4. Os limites acima.
5. As exceções da barreira de Origin e do Sombra.
6. Os testes (abaixo) e o contrato em `docs/integracao-devolucoes.md`.

## Testes a acrescentar no Bitbrain

- Pedido de outra pessoa (lista, conversa, resposta e anexo): 404 `nao_encontrado`, igual ao inexistente.
- `pode_entrar` falso: 403 `conta_inativa`, sem criar nada.
- `origem` vinda no formulário é ignorada: o pedido fica com `devolucoes`.
- Mensagem em pedido resolvido: 409 `resolvido`.
- Anexo de 5 MB + 1 byte como foto: 413 `arquivo_grande`.
- A 11.ª mensagem no minuto: 429 `limite_pessoa` com `Retry-After`.
- A lista não traz pedidos abertos direto no Bitbrain.
- O GET da conversa zera o `nao_lidas`.
- Nenhum texto nem `usuario_id` no registro.

## Perguntas (responder junto com a entrega)

1. A barreira de Origin recusa um POST de servidor sem `Origin`? Se sim, confirmar a exceção.
2. O GET de mensagens marca como lidas na hora? Confirmar lendo o corpo da função.
3. Empresa (`account_key`): aceitar o campo `empresa` quando a pessoa tem acesso a ela; senão, usar `_empresa_da_pessoa`. Dizer qual regra ficou.
4. O filtro `referencia` no GET da lista: confirmar.

## Texto para colar na sessão do Claude Code do Bitbrain

```
Pedido da sessão do sistema de Gestão de Devoluções (repositório c77idm-dev/MKT-_-DEV), 15/12/2026.
Leia docs/integracao/pedido-bitbrain-suporte.md nesse repositório (branch main; se não estiver neste computador,
está no GitHub). É a ponte do Suporte (app/sugestoes/) para as Devoluções, que você mesmo propôs em 15/12
(main c5ef7ac), com o contrato exato. Construa as 5 rotas sob /integracao/devolucoes/suporte, as 3 colunas
(origem, referencia, tela), a etiqueta no kanban, os limites (o do token separado do DEVOLUCOES_RPM), as
exceções da barreira de Origin e do Sombra, e os testes listados. Os nomes dos campos JSON e os códigos de
"motivo" do erro são fixos: o Bitbrain falso das Devoluções segue o mesmo texto. Não publique: a publicação é
do Nathan. No fim, responda as 4 perguntas do documento e diga o commit.
```

## Resposta do Bitbrain (16/12/2026)

Entregue no `main` do Bitbrain, commit `baf663f` (repositório josiasdreher/bitbrain). O lado do Bitbrain está documentado em `docs/integracao-devolucoes.md`, seção "Suporte aberto das Devoluções". Ainda não está no ar: o Nathan publica. O `.env` não muda: o token é o mesmo `DEVOLUCOES_TOKEN`, e `DEVOLUCOES_SUPORTE_RPM` é opcional (padrão 60).

### Diferenças em relação ao texto acima (o lado das Devoluções já segue)

1. **O `id` do anexo é texto**, com 32 caracteres hex (ex.: `"3f2a9c0e5b1d4e7f8a6b2c9d0e1f3a4b"`), não número. `GET /anexos/{id}` só aceita esse formato; outro formato dá 404 `nao_encontrado`. As Devoluções conferem o mesmo formato (`ID_ANEXO`) e recusam com 404 sem chamar o Bitbrain.
2. **Datas** em UTC, cortadas no segundo (`2026-12-15T18:30:42Z`). No filtro `desde`, mandar de volta o `atualizada_em` recebido pode repetir um pedido, mas nunca perde nenhum. O Bitbrain falso das Devoluções usa o mesmo formato.
3. Sem anexo, o POST também aceita `application/x-www-form-urlencoded`. Uma parte `anexos` vazia e sem nome é ignorada. As Devoluções mandam sempre multipart.
4. **Corpo acima de 41 MB** recebe 413 `arquivo_grande` antes de ser lido. O nginx da produção do Bitbrain corta em 25 MB e responde 413 em HTML. As Devoluções tratam 413 sem JSON como `arquivo_grande`. Na prática isso não acontece, porque o envio das Devoluções para em 6 MB.
5. Uma tentativa recusada (por exemplo, anexo com bytes inválidos) também gasta o limite da pessoa.
6. `referencia` ou `desde` em formato inválido na lista dão 400 `campo`. As Devoluções só mandam `referencia` no formato `DEV-…` ou `RF-…`.

Limites do Bitbrain: por pessoa, 10 mensagens por minuto e 5 pedidos novos por hora (429 `limite_pessoa`); por token, 60 por minuto só nestas rotas (429 `limite_token`). Os dois mandam `Retry-After` em segundos.

### Respostas às 4 perguntas

1. **Barreira de Origin:** a exceção foi posta para todo caminho que começa com `/integracao/devolucoes/suporte/`. Testado com Origin de outro site e `Sec-Fetch-Site: cross-site`: responde 201.
2. **Marcar como lidas:** acontece no próprio GET da conversa, que já devolve `nao_lidas` 0, e a lista seguinte também. Por isso as Devoluções limpam o cache do contador depois de abrir a conversa.
3. **Empresa:** vale o campo `empresa` se a pessoa participa dessa empresa do grupo do dono. Se não, vale a última empresa em que ela escreveu no Suporte. Se não houver, vale a 1ª empresa dela no grupo do dono. Empresa recusada não dá erro: passa para a opção seguinte.
4. **Filtro `referencia`:** compara o código exato.

### Ponto aberto (decidir junto)

O `usuario_id` vai na query dos GET, como o contrato manda. O registro do Bitbrain não grava esse campo, mas o log de acesso do nginx e do uvicorn grava a URL inteira. A proposta do Bitbrain é mandar a pessoa num cabeçalho (ex.: `X-Usuario-Id`) numa versão seguinte do contrato. Por ora o campo fica na query.
