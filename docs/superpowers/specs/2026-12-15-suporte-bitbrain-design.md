# Suporte do sistema pelo Bitbrain (E39, extra)

Data: 15/12/2026. Pedido do usuário: "vamos conectar o suporte no bitbrain para caso o usuario do devoluções veja alguma melhoria ou precise ajustar algo ele passe para nós". Caminho escolhido pelo usuário: ponte completa (opção 1). Propostas aceitas por ele: "pode seguir assim".

Tudo aqui é **(extra)**: a spec original não tem suporte. Ela é a emenda E39 da spec `2026-11-11-gestao-devolucoes-design.md`.

## 1. Intenção

Quem usa as Devoluções (Operador, Fiscal e Gestor) precisa de um jeito de mandar para a equipe uma ideia de melhoria, um problema ou uma dúvida sem sair do sistema. A pessoa também acompanha a resposta sem sair do sistema. A equipe já atende pelo Suporte do Bitbrain, num kanban só para desenvolvedores. O pedido vindo das Devoluções chega lá, com o código do registro (DEV-…, RF-…) e a tela de origem, para a equipe saber de onde ele veio.

## 2. Objetivos, não-objetivos e anti-objetivos

**Objetivos**
- Abrir um pedido de suporte de qualquer tela, pelo botão "Suporte" no cabeçalho.
- Abrir um pedido já ligado a um registro, pela aba "Suporte do sistema" da conversa da devolução e da Retirada do Full. Hoje essa aba está desligada, com "em breve".
- Ver a lista dos próprios pedidos abertos pelas Devoluções, com a situação e as respostas não lidas, e conversar em cada pedido: texto e fotos, ida e volta.
- Ver no cabeçalho quantas respostas novas existem.

**Não-objetivos**
- Tela da equipe nas Devoluções: a equipe responde no kanban do Bitbrain, como hoje.
- Mostrar nas Devoluções os pedidos abertos direto no Bitbrain.
- Aviso instantâneo (websocket, push): a consulta a cada 2 minutos basta.
- Guardar pedidos ou mensagens no banco das Devoluções: o Bitbrain é a única fonte.

**Anti-objetivos (seria um fracasso mesmo funcionando)**
- Dado pessoal de comprador (nome, CPF, endereço, telefone, e-mail) passar das Devoluções para o Bitbrain sem aviso. A tela avisa, sobretudo para os prints.
- Uma pessoa ver ou escrever no pedido de outra.
- O suporte fora do ar travar ou quebrar qualquer outra tela. Com o Bitbrain fora, só a tela do Suporte mostra o aviso; o resto segue normal.
- O botão aparecer antes de o Bitbrain ter as rotas (ver a chave na seção 6).

## 3. Restrições

- Mobile-first: o Operador usa celular no galpão (360 px). Os alvos de toque têm pelo menos 44 px, como no resto do sistema.
- O Next.js deste projeto tem mudanças em relação ao conhecido. Antes de escrever código, ler `node_modules/next/dist/docs/`.
- As chamadas ao Bitbrain saem só do servidor das Devoluções, com o `BITBRAIN_TOKEN` (Bearer) e o `BITBRAIN_URL` que já existem. O navegador nunca fala com o Bitbrain direto e nunca vê o token.
- A pessoa é identificada no Bitbrain pelo `usuarios.bitbrain_id`, que a entrada sem segunda senha já grava (o `sub` do passe). Quem não tem `bitbrain_id` vê o aviso "Entre pelo Bitbrain para falar com o suporte" e não abre pedido.
- O token é um só para o servidor inteiro. Por isso o servidor das Devoluções manda **sempre** o `bitbrain_id` da sessão, nunca um valor vindo do navegador. O Bitbrain confere `pode_entrar` e se o pedido é daquela pessoa.
- Segredos nunca vão para o git nem para o log. Do suporte, no log vão só o caminho, o código HTTP e o tempo: nunca o texto nem os anexos.
- A publicação só sai com o ok do Nathan, em dois passos na VPS (confere a imagem atual, copia o `.env.producao` e faz `docker pull`; depois troca a `IMAGEM_TAG` e sobe).
- O lado do Bitbrain é feito pela sessão do Claude do Bitbrain, a partir do pedido em `docs/integracao/pedido-bitbrain-suporte.md`, que sai junto com o plano.

## 4. Caminhos considerados

1. **Ponte completa (escolhido pelo usuário).** As Devoluções abrem, listam e conversam nos pedidos pelas rotas novas do Bitbrain. O pedido leva a origem, o código e a tela. Custa cerca de 1 dia no Bitbrain e 1 a 2 dias aqui. É o único que entrega o pedido do usuário inteiro: mandar e ver a resposta sem sair do sistema, com o contexto junto.
2. **Só um atalho.** O botão abre a tela de Suporte do Bitbrain. Fica pronto em minutos, mas perde o código do registro, tira a pessoa do sistema e mostra o painel do Bitbrain ao Operador. Descartado.
3. **Meio-termo.** As Devoluções só enviam e a resposta chega pelo sininho do Bitbrain. A conversa fica partida entre os dois sistemas. Descartado.

## 5. O que o usuário decidiu

- Caminho 1.
- Usam o suporte todos os perfis (Operador, Fiscal e Gestor) que entram com a conta do Bitbrain.
- Os pontos de entrada são o botão "Suporte" (lista e novo pedido) e a aba "Suporte do sistema" na conversa da devolução e da Retirada. A aba já manda o código.
- A lista das Devoluções mostra só os pedidos com origem Devoluções. Os abertos no Bitbrain continuam só lá.
- A resposta da equipe aparece nas Devoluções **e** no sininho do Bitbrain, que já funciona assim. Não se pede ao Bitbrain para tirar o sininho.
- As Devoluções consultam as respostas novas a cada 2 minutos, só com a tela visível.
- Os limites são 10 mensagens por pessoa por minuto e 5 pedidos novos por pessoa por hora (no Bitbrain), mais 60 por minuto no token.

## 6. Como fica

### 6.1 Telas (Devoluções)

**Botão "Suporte" no cabeçalho** (`AppShell`), ao lado de "Alertas", para todos os perfis:
- no celular, só o ícone com o rótulo acessível "Suporte"; do `sm` para cima, ícone e texto;
- um número no botão quando há respostas não lidas, com rótulo acessível "Suporte, 2 respostas novas";
- leva a `/suporte`.

**`/suporte`: lista dos meus pedidos**, do mais recente para o mais antigo. Cada linha mostra:
- o tipo e o título, que o Bitbrain tira da primeira mensagem;
- a situação: "Aberto", "Em andamento" ou "Resolvido";
- o código do registro, quando houver;
- quando o pedido mudou;
- o selo "N nova(s)".

No topo fica o botão "Novo pedido". Se não há pedido: "Você ainda não pediu nada ao suporte".

```
Suporte                         [+ Novo pedido]
┌───────────────────────────────────────────┐
│ Melhoria · Botão de filtrar...  Em andamento │
│ DEV-000874 · há 2 h           ● 1 nova       │
├───────────────────────────────────────────┤
│ Problema · Foto não abre...     Resolvido    │
└───────────────────────────────────────────┘
```

**Novo pedido** (na própria `/suporte` ou numa folha por cima, à escolha de quem constrói):
- o tipo, em três opções: Problema, Melhoria ou Dúvida, obrigatório;
- o texto, de 1 a 4000 caracteres;
- "Anexar foto", até 4;
- o aviso fixo: "Não mande dados de cliente (nome, CPF, endereço, telefone). Se mandar print, corte essas partes.";
- vindo da aba de um registro, a linha "Sobre DEV-000874" já vem preenchida e não se edita;
- vindo do botão do cabeçalho, sem código; a tela de origem vai sozinha (ver 6.2).

**`/suporte/[id]`: conversa do pedido.** É o mesmo visual da conversa interna (`ConversaInterna`): balões da pessoa e da equipe ("Suporte"), mensagens do sistema em cinza, fotos que abrem na janela por cima (`FotoAmpliada`), campo de texto e "Anexar foto". Pedido "Resolvido": o campo some e aparece "Pedido resolvido. Se precisar, abra um novo." (o Bitbrain responde 409 e só o desenvolvedor reabre). Abrir a conversa marca as respostas como lidas: o GET do Bitbrain faz isso.

**Aba "Suporte do sistema"** na conversa da devolução e da Retirada (`ConversaInterna`): deixa de estar desligada e perde o "em breve". Ao tocar, mostra:
- os pedidos desta pessoa com aquele código (filtro da lista pela `referencia`), com link para cada conversa;
- o botão "Novo pedido sobre DEV-000874".

Quem não pode conversar no registro (o Fiscal) também vê a aba onde vê a conversa. Se o Fiscal não vê a conversa daquele registro, usa o botão do cabeçalho; não se cria tela nova para isso.

**Estados de erro**, só na área do suporte:
- Bitbrain fora do ar ou demorando mais que 5 s: "O suporte não respondeu. Tente de novo em instantes."
- Sem `bitbrain_id`: "Entre pelo Bitbrain para falar com o suporte."
- 403 do Bitbrain (`pode_entrar` falso): "Sua conta no Bitbrain não está ativa para o suporte."
- 429: "Muitos envios. Espere um minuto." O texto digitado fica no campo.
- 413 ou foto inválida: a mensagem do item 6.4.

### 6.2 Servidor (Devoluções)

- **Módulo `src/modules/suporte/`**: o cliente das rotas de suporte do Bitbrain. Usa o mesmo `BITBRAIN_URL` e `BITBRAIN_TOKEN` e o mesmo tratamento de erro do `conectores/marketplace/bitbrain/cliente.ts`, com timeout de 5 s. Valida as respostas com zod.
- **Rotas das Devoluções** (Route Handlers autenticados, como `api/conversas/[codigo]/mensagens`):
  - `GET /api/suporte/pedidos?referencia=` lista os pedidos e o total de não lidas (o botão do cabeçalho e a aba usam);
  - `POST /api/suporte/pedidos` abre um pedido (multipart);
  - `GET /api/suporte/pedidos/[id]/mensagens` traz a conversa;
  - `POST /api/suporte/pedidos/[id]/mensagens` responde;
  - `GET /api/suporte/anexos/[id]` repassa a foto.

  Todas exigem sessão (401 sem ela) e recusam `sec-fetch-site: cross-site` (403). Põem o `bitbrain_id` da sessão como `usuario_id`. Repassam os códigos do Bitbrain como mensagens da seção 6.1. Usam o limite de consultas por pessoa no modelo de `chat/limite-consulta.ts`.
- **Tela de origem:** o servidor manda `tela` a partir do caminho de onde o pedido foi aberto, normalizado para `[a-z0-9_/-]` e até 60 caracteres (ex.: `fluxo/retiradas-full`). Os ids e códigos saem do caminho; o código vai na `referencia`.
- **Código do registro:** só passa se casar com `^(DEV|RF)-\d{1,9}$` **e** se a pessoa enxerga esse registro nas Devoluções (a mesma conferência de acesso da conversa). Assim ninguém manda o código de um registro de outra empresa.
- **Empresa:** o servidor manda a conta do Bitbrain da empresa ativa (`empresas.conta_bitbrain`), quando houver, como sugestão. A regra final é do Bitbrain (ver 7, pergunta 3).
- **Contador do cabeçalho:** o cliente consulta `GET /api/suporte/pedidos` a cada 2 minutos, só com a aba visível. O servidor guarda o resultado por pessoa por 60 s em memória, para não chamar o Bitbrain a cada tela.
- **Chave `SUPORTE_BITBRAIN`** (`0` ou `1`, padrão `0`) em `src/lib/env.ts`. Com `0`, o botão, a `/suporte` e a aba ficam como hoje: aba desligada com "em breve", sem botão. Com `1`, exige `BITBRAIN_URL` e `BITBRAIN_TOKEN`. Assim a imagem das Devoluções pode ser publicada antes das rotas do Bitbrain.
- **Bitbrain falso** dos testes (`conectores/marketplace/bitbrain/falso`): ganha as rotas de suporte em memória, para os testes de integração e e2e.

### 6.3 Contrato com o Bitbrain (a construir lá)

A proposta é a da sessão do Bitbrain (resposta de 15/12, commit `c5ef7ac` deles), com o mesmo `DEVOLUCOES_TOKEN` (token vazio dá 404, token errado dá 401).

| Rota | Entrada | Respostas |
|---|---|---|
| `POST /integracao/devolucoes/suporte/pedidos` (multipart) | `usuario_id` (só dígitos, até 12), `tipo` (`problema`\|`melhoria`\|`duvida`), `texto` (1–4000), `referencia` opcional (`^[A-Z]{2,5}-\d{1,9}$`), `tela` opcional (até 60, `[a-z0-9_/-]`), `empresa` opcional, `anexos[]` (até 4) | 201 `{pedido_id, mensagem}`; 400; 403 (`pode_entrar` falso); 413; 429 |
| `GET .../suporte/pedidos?usuario_id=&desde=&referencia=` | | 200: lista só com origem `devolucoes`: `id, tipo, titulo, status, referencia, tela, nao_lidas, atualizada_em` |
| `GET .../suporte/pedidos/{id}/mensagens?usuario_id=` | | 200: a conversa (autor `usuario`\|`suporte`\|`sistema`, texto, data, anexos com id, tipo e tamanho); marca como lidas as respostas do suporte; 404 se o pedido for de outra pessoa ou não existir |
| `POST .../suporte/pedidos/{id}/mensagens` (multipart) | `usuario_id`, `texto`, `anexos[]` | 201; 404; 409 (resolvido); 413; 429 |
| `GET .../suporte/anexos/{id}?usuario_id=` | | o arquivo, só se for de pedido daquela pessoa; senão 404 |

**O contrato exato é definido deste lado (decisão de quem desenhou).** Ele vai escrito no pedido `docs/integracao/pedido-bitbrain-suporte.md`, e o Bitbrain constrói por ele. Assim o Bitbrain falso dos testes e o real seguem o mesmo texto. O pedido fixa:
- os nomes dos campos JSON das respostas (lista, conversa e 201), em snake_case como acima;
- `status` com só três valores, `aberta`, `andamento` e `resolvida` (os do `service.py:47` deles), mostrados como "Aberto", "Em andamento" e "Resolvido";
- todo erro com o corpo `{"erro": "<texto>", "motivo": "<código>"}`. Os códigos são:
  - `campo` (400);
  - `conta_inativa` (403, `pode_entrar` falso);
  - `origem` (403, barreira de Origin; não deve acontecer);
  - `nao_encontrado` (404);
  - `resolvido` (409);
  - `arquivo_grande` (413);
  - `limite_pessoa` e `limite_token` (429, com `Retry-After`).
  
  As Devoluções escolhem a mensagem da tela pelo `motivo`, nunca só pelo código HTTP. `limite_token` aparece como "O suporte está ocupado. Tente de novo em instantes.", porque a pessoa não enviou demais.
- **O limite do token para o suporte é separado do `DEVOLUCOES_RPM`**, que já serve a sincronização do ML e a importação do catálogo (essa roda a 60 por minuto). Sem isso, uma importação travaria o suporte e o suporte comeria a cota da sincronização. O pedido pede um limite próprio para `/integracao/devolucoes/suporte/`: 60 por minuto.

Do lado do Bitbrain:
- 3 colunas novas em `SugestaoCartao`: `origem`, `referencia` e `tela`. A origem `devolucoes` é posta pelo próprio Bitbrain, não vem do chamador.
- A etiqueta "Devoluções · DEV-000874" no kanban do desenvolvedor.
- Os limites: 10 mensagens por pessoa por minuto, 5 pedidos novos por pessoa por hora e 60 por minuto no token.
- A exceção na barreira de Origin e no Sombra.
- Os testes e o contrato em `docs/integracao-devolucoes.md` deles.

O sininho do Bitbrain continua avisando como hoje. As datas vêm em UTC (ISO 8601); as Devoluções mostram em horário de Brasília.

### 6.4 Anexos

- As Devoluções aceitam só foto (JPEG, PNG ou WebP), até 4 por mensagem. Isso é decisão de quem constrói: o Bitbrain também aceita PDF e planilha, mas a pessoa no galpão manda foto ou print.
- O Bitbrain aceita até 5 MB por foto. Foto de celular passa disso. O navegador reduz cada foto antes de enviar com o `comprimirFoto` que o sistema já usa (`src/components/midia/comprimirFoto.ts`: JPEG, lado maior 1600 px). O servidor recusa foto acima de 5 MB com "Foto grande demais (até 5 MB)".
- O nginx da VPS aceita até 6 MB por pedido (`client_max_body_size 6m`). Por isso o envio inteiro (texto e as até 4 fotos) tem de caber em 6 MB, e o nginx não muda. Com as fotos reduzidas, isso sobra. Se passar, o servidor recusa com "As fotos passam de 6 MB juntas. Mande menos fotos." e o texto fica no campo.
- (extra, E41) Além do "Anexar foto", um print colado (Ctrl+V) na caixa de texto vira anexo pelo mesmo caminho. Ver a seção 8.
- O servidor das Devoluções não grava os anexos (nem em disco nem no armazenamento de mídia): repassa ao Bitbrain no mesmo pedido.
- Na leitura, `GET /api/suporte/anexos/[id]` repassa o anexo com `cache-control: private, no-store` e `x-content-type-options: nosniff`, e com o `content-type` conferido por uma lista fechada:
  - foto (JPEG, PNG, WebP): mostrada na conversa e aberta na `FotoAmpliada`;
  - arquivo que a equipe mandou do kanban (PDF, XLSX, XLSM, XLS, CSV): na conversa aparece como link "Baixar <nome> (PDF, 1,2 MB)", servido com `content-disposition: attachment`; nunca abre dentro da página;
  - qualquer outro tipo: "Anexo disponível só no Bitbrain", sem link.

  Essa lista é decisão de quem desenhou. A resposta da equipe com planilha não pode parecer quebrada.

## 7. O que fica para quem constrói

- A ordem das tarefas, os nomes de arquivos e componentes, e se o "Novo pedido" é folha ou tela.
- O ícone do botão "Suporte" (no padrão de `IconeApp`).
- O formato exato do cache de 60 s e do limite de consultas.
- Os testes: unidade (validação, normalização da `tela`, conferência do código, mapeamento de erros), integração com o Bitbrain falso (uma pessoa não vê o pedido de outra; sem `bitbrain_id`; Bitbrain fora; 409; 429; nada do texto no log) e e2e no celular e no computador das telas tocadas (`/suporte`, a conversa, a aba na devolução e na Retirada, o botão com o contador). O e2e de `chat.spec.ts` que espera a aba desligada passa a rodar com `SUPORTE_BITBRAIN=0` ou é atualizado.

**Perguntas para a sessão do Bitbrain, no pedido (não mudam o lado das Devoluções):**
1. A barreira de Origin recusa um POST de servidor sem o cabeçalho Origin? Se sim, as rotas novas entram na lista de exceções.
2. Confirmar que o GET de mensagens marca as respostas como lidas na hora.
3. A empresa (`account_key`) do pedido vindo das Devoluções: aceitar o campo `empresa` quando a pessoa tem acesso a ela, senão usar a regra de `_empresa_da_pessoa`.
4. Incluir o filtro `referencia` no GET da lista.

## 8. Emenda E41 (extra): colar o print na mensagem (Suporte nº 133, 16/12/2026)

Pedido do Josias (Gestor), pelo Suporte do sistema, nº 133, tipo melhoria, aberto da tela "fluxo": "Poder colcar o print direto na mensagem para anexear no suporte". Hoje, para mandar um print, a pessoa salva o arquivo e escolhe em "Anexar foto".

**Como fica (extra), copiando o Suporte do Bitbrain:**
- Nas duas caixas de texto do suporte, "Seu pedido" (novo pedido) e "Sua mensagem" (conversa do pedido, também a que se abre pela aba "Suporte do sistema"), colar um print (Ctrl+V) faz o print virar anexo, com a prévia embaixo, como a foto escolhida.
- O print segue o mesmo caminho do "Anexar foto": as mesmas checagens (até 4 por mensagem, só JPEG, PNG ou WebP), a mesma redução no aparelho (`comprimirFoto`: JPEG, lado maior 1600 px) e as mesmas mensagens ("Até 4 fotos por mensagem.", "Só fotos JPEG, PNG ou WebP.", "Não consegui preparar a foto. Tente outra.", "As fotos passam de 6 MB juntas. Mande menos fotos."). A mensagem de tipo é a mesma do servidor (`MENSAGEM_TIPO_FOTO`).
- Se o que foi copiado também tem texto, o texto entra na caixa normalmente e a imagem vira anexo (como no Bitbrain; copiar células do Excel, por exemplo, traz o texto e uma imagem das células, que se tira no ×). Colar só texto continua igual. Arquivo copiado que não é imagem (um PDF copiado no Windows) não muda a colagem.
- Enquanto uma foto está sendo preparada, ou durante o envio, colar outra imagem não faz nada, como o "Anexar foto", que fica desligado nesses momentos.
- A caixa ganha a dica: "Escreva seu pedido. Pode colar um print aqui (Ctrl+V)." e "Escreva sua mensagem. Pode colar um print aqui (Ctrl+V).".
- **Print grande:** o print não vai como foi copiado. Um print de tela 4K (PNG que passa de 5 MB) sai do aparelho com 1600 px no maior lado, em JPEG, e cabe com folga no limite de 5 MB por foto e de 6 MB por envio. Medido no Chromium (16/12): prints de tela de 1920×1080 a 3840×2160 viram JPEG de 1600×900 com 130 a 200 KB; o pior caso, um 4K todo em ruído (PNG de 27 MB), 521 KB; no e2e, um PNG 4K de 8,3 MB chegou ao suporte com cerca de 180 KB. Num print de tela 4K o texto fica com cerca de 40% do tamanho (num de 1920 px, cerca de 83%).
- O "Anexar foto" também passa a conferir o tipo do arquivo (antes só o filtro do seletor): um GIF escolhido em "Todos os arquivos" é recusado com a mesma mensagem, em vez de virar JPEG. Arquivo sem tipo (alguns seletores do Android) continua indo para a compressão, como antes, e os nomes antigos que alguns computadores e aparelhos dão a JPEG e PNG (`image/jpg`, `image/pjpeg`, `image/x-png`, que vêm do registro do Windows ou do aparelho) continuam aceitos.
- Sem mudança de regra no servidor (a mensagem de tipo só passou a vir do `contrato.ts`), nas rotas ou no contrato com o Bitbrain; sem migração.
