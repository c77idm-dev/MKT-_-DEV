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
 "mensagens": [{"id": 456, "autor": "usuario", "texto": "…", "criada_em": "…", "anexos": [{"id": 789, "nome": "print.jpg", "tipo": "image/jpeg", "tamanho": 183422}]}]}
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
