# Andamento e como continuar (para qualquer sessão, em qualquer computador)

Atualizado em 04/12/2026 03:35 (**E36 NO AR na VPS em `4704eab`**; **E34 NO AR na VPS desde 03/12 17:04, em `c5a9c11`, 27 migrações, fluxo antigo; volta = tag `antes-e34` + dump**, ver "Onde paramos"; antes: E29 no ar na VPS em `ffe9c7b`, com 20 migrações; rollback `01499ff`; falta o teste do usuário no celular; E30 NO AR na VPS em `c40c553`, 22 migrações; rollback `ffe9c7b`). Retomado depois da queda da sessão de 19/11 (os fluxos pararam no limite de 5 horas). A integração pelo Bitbrain e a opção C estão no ar na VPS. Em paralelo: produtos do ML com foto, filtro de reputação, dossiê de provas em PDF e catálogo inteiro (esperando o Bitbrain). Mantenha este arquivo em dia ao fechar cada etapa e envie-o ao GitHub.

## Onde paramos
- **E36 NO AR NA VPS, 04/12 03:30** (imagem `4704eab7e41640673c5f87cbb8003199e31a9177`, `IMAGEM_TAG` fixado nesse hash no `.env.producao`): web e worker healthy, 27 migrações (a E36 não tem migração), `/api/saude` 200, logs sem erro. Volta: tag `antes-e36` (= E34 `c5a9c11`) + dump `~/backups-devolucoes/banco-antes-e36_20261204-0328.dump` (926 KB). Publicada do PC "JEFFERSON LIMA", passo a passo com o usuário. **Pendências da E34 fechadas (04/12, só testes e docs, no `main`):** os 3 grupos de teste desatualizados (ML: helper `esperarDevolucaoNaEmpresaDosE2e` tira do balde; Corrigir: "Motivo" procurado só no formulário de cancelar, e o teste cria a 2ª empresa; usuarios: o Operador sem empresa vê "Nenhuma empresa liberada"); `planilha:236` tratado como hidratação (`abrirMenuLinha` toca até `aria-expanded`); a "foto que demora 60 s" era do teste: o `page.reload()` volta no `load` com o esqueleto "Carregando…", e o helper novo `recarregar(page)` espera o conteúdo (aplicado em conferencia-detalhe, integracao-ml, mercado-livre, fiscal-etapa4; falta o `bitbrain-configuracoes.spec.ts`); contrato R2 (ativa = `disponivel OR recebe_devolucoes`, passo 4b, vínculo dos Operadores). Bateria: unidade 1557, integração 1064, e2e dos specs afetados 78 passaram, 0 falhas.
- **E36: a tela do Gestor só com gestão (03/12, decisão do usuário).** Pedido: "a parte de gestao deve ficar so coisas relacionado a gestao, o resto pode tirar, coisa relacionados a conferir ou algo do tipo nao deve aparecer, isso é so para o operador". Respostas: **"só esconder"** (a permissão `operar_devolucoes` continua com o Gestor; o link direto ainda abre) e **"Nova devolução" e "Importar planilha" ficam com o Gestor**.
  - Feito: `mostraOperacao(perfil)` em `permissoes.ts` (opera e não acompanha). Saíram da tela do Gestor: "Receber pacote" (topo da Planilha e menu do Fluxo), "Recebimento" e "Conferir pacote" das etapas 2 e 3, "Iniciar" e "Continuar conferência" no detalhe (o Gestor que ficou com a trava vê "Liberar trava"), o botão de abrir Retirada do Full e a tela de bipar/concluir da retirada aberta (o Gestor vê só leitura + Corrigir), e o link "Ir para Receber pacote" do Corrigir (ficou só o aviso).
  - Revisão independente: só o "Continuar conferência" (corrigido) e comentários velhos. Testes: unidade 1557; e2e dos specs afetados verdes (bancada, conferencia-detalhe, conferencia, devolucoes, menu-acoes-fluxo, retirada-full, retirada-destino, seguranca).
  - **Pendência achada (não é da E36):** `conferencia-detalhe` "o worker processa a foto" falha quando roda sozinho, **também na `c5a9c11`**: o worker processa a foto em 0,1 s, mas a imagem só aparece no detalhe perto de 60 s depois (recarregar não mostra). Investigar (passou na rodada com os outros specs).
- **E34 NO AR NA VPS, 03/12 17:04 (fluxo antigo, sem `FLUXO_DAS_NOVAS`).** Imagem `ghcr.io/c77idm-dev/devolucoes:c5a9c11980d15b4123d446303210ab57b87283fc` (id `1434b7b2f864`); web e worker healthy; 27 migrações; `/api/saude` ok (local e sslip.io); login 200; logs sem erro.
  - **Volta atrás:** tag local `antes-e34` (= E30 `c40c553`, id `964783bf7894`) + dump `/root/backups-devolucoes/banco-antes-e34_20261203-2004.dump` (874 KB, `pg_dump -Fc`, 306 entradas) + Passo 8 do roteiro. Cópia do env: `/root/backups-devolucoes/env.producao.antes-e34`. Lista do balde de antes: `/root/backups-devolucoes/pendentes-no-balde-antes-e34_*.txt`.
  - **ARMADILHA da VPS:** a sessão do terminal web exporta `IMAGEM_TAG=c40c553…` (não está em `~/.bashrc`, `~/.profile` nem `/etc/environment`), e variável do shell vale mais que o `--env-file`: o `pull` baixava a E30 de novo. Sempre `dc() { env -u IMAGEM_TAG docker compose --env-file .env.producao -f docker-compose.prod.yml "$@"; }` e conferir com `dc config --images` (só `--images`, sem segredo). O roteiro foi corrigido nos 4 pontos, inclusive na Parte 9 (sem isso, ligar o fluxo novo voltaria a imagem para a E30).
  - **Conferências:** 5 contas do ML = 5 empresas, todas ativas (IDMSHOP/`megadino` ativa por `recebe_devolucoes`, `disponivel` = f) + 1 balde. Devoluções: MEGADINO 625, GERAL 50, IDMSHOP 6, BIOCICLO 5, COMO 0, A classificar 2 (total 688). Relatório da 0023 num lote só: ambíguas 0, sem conta 2, retiradas no balde 8, `balde_para_empresa_unica` 0, operadores vinculados 1. O único Operador ativo tem as 5 empresas; os 3 Gestores têm 0 (veem todas pelo perfil); nenhum Fiscal. Todas em `fluxo_versao` 1; 0 nos status novos; gatilho `eventos_historico_imutavel` ok; chat vazio.
  - **Balde "A classificar", o Gestor precisa mover logo** (Corrigir › Mudar de empresa, com a pílula em "A classificar"; até lá não aparecem na Bancada): **DEV-000669** (AGUARDANDO_CONFERENCIA, manual, não identificada; rastreio `1000062327317`, o mesmo da etiqueta da RF-000007: talvez o mesmo pacote registrado duas vezes), **RF-000007** e **RF-000008** (ABERTA). Também no balde, sem urgência: DEV-000668 e RF-000001/2 (apagadas) e RF-000003 a RF-000006 (CONFERIDA; a 0023 põe todas as retiradas no balde).
  - **Backup automático NÃO está rodando:** o serviço `backup` nunca foi ligado (desde 15/11, espera o bucket do B2). Pendência importante: o banco de produção só tem os dumps feitos à mão antes de cada deploy.
  - Limpeza autorizada: só a tag `c40c553…` (mesma imagem da `antes-e34`). Manter `antes-e34` até o usuário testar.
- **E34 INTEGRADA, 03/12 16:00 (extra): pronta para publicar às 17:00.** Branch `e34-integracao` (worktree `C:/Users/idmpc/devolucoes-wt/e34i`, banco `devolucoes_test_e34i`, porta 3140), contém main `6ad1262` + E33 + E34 (frentes 0, A, B, C, D, E) + três equipes de correção (escopo nas telas do Gestor, planilha por empresa e cabeçalho no celular, backfill para dados reais) + ajustes finais. Revisão em 6 dimensões com céticos (30 achados, 11 verificados; os graves corrigidos). Bateria: typecheck, lint, unidade, integração (1053+) verdes; e2e dos specs afetados verdes.
  - **Decisão do usuário (03/12 15:25): publica com o FLUXO ANTIGO.** A chave `FLUXO_DAS_NOVAS` vem do ambiente do servidor (sem a linha = fluxo antigo; `FLUXO_DAS_NOVAS=2` liga 12 fotos, análise do Gestor e Guardei com foto). Ligar só depois de rodar a bateria e2e com a chave em 2 e adaptar os testes v1 (próximo passo). Roteiro: `C:/Users/idmpc/devolucoes-wt/pedidos-integrador/roteiro-deploy-e34.md` (Parte 9 liga a chave).
  - 0023 corrigida para dados reais: empresa ativa se `disponivel OR recebe_devolucoes`; com UMA empresa ativa, o balde "A classificar" vai todo para ela (chave `balde_para_empresa_unica`); conta nova do ML vincula os Operadores ativos. Contrato R2 ainda diz "ativa = disponivel": atualizar.
  - Pendências (não bloqueiam): busca livre de outras telas com caractere de controle; R8 soft-delete das fotos refeitas; default da coluna `fluxo_versao` 2 (risco só na volta de imagem); `entidadesComEventoRecente` aceita null; teste de contestação v2; teste e2e da apagada; nome da empresa curto em 360 px; selo de chat não lido na Bancada; e2e de "pacote de outra empresa"; chat na Retirada do Full.
  - **E35 decidida (03/12):** Retirada do Full no mesmo processo da devolução: 12 fotos POR ITEM, Gestor decide, Guardei com foto no mesmo dia, chat e histórico.
  - **No `main` desde 03/12 16:05: `c5a9c11`** (imagem `ghcr.io/c77idm-dev/devolucoes:c5a9c11980d15b4123d446303210ab57b87283fc`; o CI "Imagem de produção" precisa estar verde antes de colar o roteiro). Publicada na VPS em 03/12 17:04 (era a E30 `c40c553`, 22 migrações; foi a 27) (0022 a 0026 numa transação só, na subida do contêiner). A 0028 (empresa NOT NULL) fica fora, em `scripts/e34/`.
  - **e2e repetido sobre `c5a9c11` (03/12 16:38).** Foram os 44 specs que falharam na rodada cheia de `3c2ce39` (116 falhas; o rolamento horizontal no celular e o Histórico duplicado já tinham sido corrigidos), em 4 cópias (worktrees `e34`, `e34a`, `e34b`, `e34c`, portas 3134/3135/3136/3138). Resultado: **296 passaram, 28 falharam, 18 pulados.** Nenhuma falha é defeito de produção, por isso a **publicação foi liberada**. Saídas em `C:/Users/idmpc/devolucoes-wt/e2e-rerun-{1..4}.txt`. As 28 falhas:
    - **18, devoluções do ML** (`ficha-venda:19`, `mercado-livre:46/64/164`, `produtos-ml:29/68/79`, `integracao-ml:70/80`, computador e celular). A devolução do ML cai na empresa da conta do ML, e o Gestor do e2e está na "Empresa Teste", então vê "Página não encontrada". É o escopo por empresa funcionando; o teste precisa escolher a empresa da conta. **Melhoria (extra) a propor:** abrir pelo link uma devolução de outra empresa a que o usuário tem acesso dá "Página não encontrada"; poderia trocar a empresa sozinho ou avisar "está na empresa X".
    - **7, Corrigir (Gestor)** (`devolucoes:134/191/219/243/265`). `getByLabel('Motivo')` agora acha dois campos, porque o bloco novo "Mudar de empresa (extra)" também tem "Motivo". É teste desatualizado: limitar ao formulário "Cancelar ou marcar como".
    - **2, usuários** (`usuarios:5`). O Operador novo cai em `/empresa/sem-empresa`; é o desenho atual. Pendência: vincular a empresa ao criar o usuário.
    - **1, planilha** (`planilha:236`, computador). O menu ⋮ não abriu (0 itens) logo depois de voltar à planilha. A suspeita é a hidratação; rodar sozinho para confirmar. Abrir a linha continua funcionando.
  - **Próximos passos, em ordem:**
    1. ~~Publicar na VPS~~ (feito 03/12 17:04, ver acima). Agora: o usuário testa no celular (Operador e Gestor, pílula da empresa) e o Gestor tira DEV-000669, RF-000007 e RF-000008 do balde.
    2. Corrigir os 3 grupos de teste desatualizado acima e rodar `planilha:236` sozinho.
    3. Rodar a bateria e2e inteira com `FLUXO_DAS_NOVAS=2`, adaptar os testes do fluxo v1 e só então o usuário roda a Parte 9 (liga o fluxo novo, sem novo deploy).
    4. Atualizar o contrato R2 (ativa = `disponivel OR recebe_devolucoes`) e as pendências da lista acima.
    5. E35 (Retirada do Full no mesmo processo).
  - **Atenção nos worktrees:** em `e34`, `e34a`, `e34b` e `e34c` (todos em `c5a9c11`, HEAD solto) o `playwright.config.ts` tem o tempo do webServer em 900 000 ms **só localmente**; não fazer commit disso.
- **E34 FRENTE 0 (fundação), 03/12: pronta para revisão, sem push e sem deploy.** Branch `e34-contrato`, worktree `C:/Users/idmpc/devolucoes-wt/e34`, banco `devolucoes_test_e34`, porta 3134. Feito: contrato corrigido pelas revisões de banco, segurança e fluxo (regras R1 a R11 no início do plano); migrações **0022 a 0026** (empresas, dados do backfill, enums, análise, chat; a `0027` fica para os ajustes das frentes e a **NOT NULL é a `0028`, fora do journal**, em `scripts/e34/`); schema Drizzle; status `AGUARDANDO_ANALISE`/`AGUARDANDO_GUARDAR`, transições, permissões, 12 fotos + `GUARDADO` + `CHAT`; módulo `src/modules/empresas` (escopo obrigatório, acesso por id, empresa da conta do ML); despachante de upload com lista fechada de tipos; esqueletos para A a E; fábricas (`criarDevolucaoV2`, `criarEmpresaTeste`…); manifesto e teste de arquitetura do escopo; testes de vazamento e de migração. Respostas do usuário: tema claro mantido, empresa = conta do ML, Operador escolhe a empresa quando não há conta, 12 fotos por pacote, "Problema", resposta ao ML só no "Guardei", foto ao guardar, guardar no mesmo dia (cartão vermelho + alerta), retenção pelo Gestor, Operadores vinculados a todas as empresas no deploy. Bateria da Frente 0: unidade 1410, integração 884 (7 pulados), e2e 325 passam e 5 falham (login, planilha 2, retirada-full 2: da E33, ver relatório); typecheck e lint limpos. Interruptor `FLUXO_DAS_NOVAS` (dominio.ts) em 1 até a Frente A entregar a tela nova. Em aberto: edição do Operador depois da decisão (R10-d). Próximo: revisão da Frente 0, depois as frentes A a E em paralelo (plano §9).
- **E34 (03/12, extra): contrato e plano escritos.** Branch `e34-contrato` (a partir da `e33-planilha-gestor`), worktree `C:/Users/idmpc/devolucoes-wt/e34`. Operador fotografa 12 fotos, Gestor decide Bom/Problema, Operador guarda; empresas; chat. Plano: [plans/2026-12-03-e34-contrato.md](plans/2026-12-03-e34-contrato.md) (migrações 0022 a 0027, frentes 0, A a E, bancos `devolucoes_test_e34`, `e34a` a `e34e`, `e34i`, perguntas em aberto na §12). Pré-requisito: criar os bancos de teste (superusuário) e rodar a bateria da E33.
- **E34 (03/12, extra): contrato e plano escritos, nada construído.** Branch `e34-contrato` (a partir da `e33-planilha-gestor`), worktree `C:/Users/idmpc/devolucoes-wt/e34`. Operador fotografa 12 fotos, Gestor decide Bom/Problema, Operador guarda; empresas; chat. Plano: [plans/2026-12-03-e34-contrato.md](plans/2026-12-03-e34-contrato.md) (migrações 0022 a 0027, frentes 0, A a E, bancos `devolucoes_test_e34`, `e34a` a `e34e`, `e34i`, perguntas em aberto na §12). Pré-requisito: criar os bancos de teste (superusuário) e rodar a bateria da E33.
  - **Frente D (visual da entrada do Gestor), branch `e34d-visual-entrada`, worktree `C:/Users/idmpc/devolucoes-wt/e34d`: construída; e2e (44 passaram, 8 puladas) e capturas feitos em 03/12.** (extra) Tema claro mantido; tokens novos `--color-info` e `--color-info-suave` (azul) em `globals.css`. Título `Devoluções`; no computador, a Planilha ganha `Receber pacote` e `+ Nova devolução` (permissões da página) e o menu `O que você quer fazer?` vira secundário; 4 cartões com ícone; busca com ícone; `Filtros` com bolinha; calendário com atalhos em pílula, dias `D S T Q Q S S` e dias do mês vizinho apagados; tabela com cabeçalho claro, SKU em pílula azul com `+N`, NF monoespaçada e status com bolinha por grupo; rodapé `15 / página` com botões redondos; `PilulaEmpresa` (só apresentação) no cabeçalho do `AppShell`. Omitidos por não ter destino real: `Conhecer esta tela`, `FAQ`, botão de tema e perguntas frequentes. Typecheck, lint e 1350 testes de unidade verdes. **Pendências para a integração:** (E) passar `empresas`, `empresaAtiva` e `trocarEmpresa` ao `AppShell` (hoje mostra `Empresa ativa`, só no computador); (B) passar `paraDecidir` a `SecaoPlanilha` (a página passa `undefined`; o atalho leva a `/fluxo/analise`); Os testes antigos login:17, retirada-full:147 e planilha:59/158 falhavam por teste desatualizado (a Planilha é a visão padrão; o Quadro é `?visao=quadro`; nome do cartão com espaço; dia 5 casava 15 e 25) e foram corrigidos.
- **E33: Planilha do Gestor em /fluxo, no computador (02/12, extra). Branch `e33-planilha-gestor` (a partir do `main` `6ad1262`), PRONTA PARA REVISÃO, sem push e sem deploy.** Cartões (Total, Pendentes, Em andamento, Concluídas) que filtram; barra com busca, Período (calendário) e Filtros (N); tabela densa (Ref, Data, Tipo, Canal, NF, SKU +N, Qtd, Etapa, Status; sem Valor, que não existe no banco), ordenável por Data, paginada no servidor (15/30/50); menu ⋮ (Abrir; Corrigir e Apagar só do Gestor, levam ao Corrigir da E29). Devoluções e Retiradas do Full numa consulta só (`UNION ALL`, SQL parametrizado, apagadas fora); estado na URL. O quadro virou a aba `?visao=quadro`; o celular e a Bancada não mudaram. Sem migração (`0022` livre). Grupos de status e decisões: emenda E33 do plano. **Atenção: não há busca por cliente (o banco não guarda).** Resultados da bateria: ver o relatório da sessão (o banco `devolucoes_test_e33` precisa ser criado por quem tem superusuário: `create database devolucoes_test_e33 owner devolucoes;`).
- **E32: o Operador informa os produtos do pacote desconhecido e confere sozinho (01/12, extra). Branch `e32-operador-informa-produtos` (a partir de `e31-outros-marketplaces` `81c359b`), NÃO está no `main` nem na VPS; depende da E31.** Depois do marketplace (qualquer um, inclusive "Não sei"), "Quais produtos vieram?": EAN (câmera ou teclado, sem cadastro vale) e quantidade de 1 a 99; "Registrar chegada e conferir" cria a devolução com uma unidade por peça (evento `recebimento_sem_cadastro_produtos_informados`) e o Operador confere logo, sem o Gestor. Pedido opcional, só referência. "Identificar devolução" do Gestor continua: com unidades já criadas só liga o pedido (não recria; itens novos são recusados). Rastreio repetido e toque duplo não criam duas devoluções. O canal só se corrige antes da conclusão (pedido da revisão da E31). Sem migração (`0022` livre). Bateria final (01/12): typecheck e lint limpos; unidade 1299; integração 834 (7 pulados); e2e 334 (12 pulados de propósito, 0 falhas); e2e Bitbrain 16. Detalhes na emenda E32 do plano.
- **E31: pacote de outro marketplace no Recebimento (01/12, extra). Branch `e31-outros-marketplaces` (a partir do `main` `c5160f3`), NÃO está no `main` nem na VPS.** Em "De onde veio este pacote?", "Devolução de cliente" abre a escolha do marketplace (ML, Amazon, Shopee, Magalu, TikTok Shop, Shein, "Não sei"); a devolução criada leva o canal e segue não identificada até o Gestor ligar pedido e unidades (o formulário já traz o canal). Sem migração (a regra `devolucoes_canal_obrigatorio` já serve). O ML não roda fora do ML (só conferido; nada mudou). Corrigir (Gestor) ganhou a correção de canal. Bateria final (01/12): typecheck e lint limpos; unidade 1276; integração 812 (7 pulados); e2e 324 (12 pulados de propósito, 0 falhas); e2e Bitbrain 16. Detalhes na emenda E31 do plano `plans/2026-11-12-contrato-fases-2-6.md`.
- **E30: destino de cada item da Retirada do Full, Estoque Bom ou Estoque Problema (30/11, extra). NO `main` (`c40c553`), imagem do CI pronta; NO AR NA VPS desde 30/11 20:55 (22 migrações, saúde ok, logs limpos; backup `backup-antes-e30-20261130-2055.sql`). Revisada (revisão independente achou 3 pontos no "Juntar de volta", corrigidos) e bateria final verde: unit 1263, integração 793 (+7 pulados), e2e 304, Bitbrain 16. Inclui dividir/juntar item e as migrações `0020` e `0021` (22 no total). Falta: o teste do usuário no celular (Operador e Gestor); o usuário apaga RF-000001 e RF-000002.**
  - **Pedido do usuário (dono do produto, 30/11):** o Operador decide para onde vai a mercadoria; na Retirada do Full o item só tinha quantidade e os gestores não viam a decisão. **Decisão do usuário sobre o item ruim:** "só registrar e mostrar ao Gestor": o Problema da retirada não entra em lote nem em NF; fica marcado numa lista.
  - **Decidido no desenho:** `destino` nulo = "não decidido" (em vez de NOT NULL default BOM); migração `0020` marca BOM só os itens das retiradas já CONFERIDA, as abertas ficam sem destino; a retirada só conclui com todos decididos; só o Bom entra na planilha; a troca do Gestor (Bom ↔ Problema, na Conferida) grava `entrou_na_planilha_em` como na devolução; a "Foto do item" continua opcional; o `lock_timeout` curto não se aplica (a retirada não tem job do ML).
  - **Onde:** emenda E30 no fim do plano `plans/2026-11-12-contrato-fases-2-6.md`; linhas na spec §6.9; página `/fluxo/retiradas-full/problema`.
  - **Achados do e2e, já corrigidos:** o botão Concluir desabilitado durante o salvar do destino perdia o toque; o "Limpar" da lista do Problema deixava os campos antigos.
  - **Bateria (30/11):** typecheck e lint limpos; unidade 1255; integração 782 (7 pulados); e2e 302 (12 pulados de propósito, 0 falhas); e2e do modo Bitbrain 16 (antes da divisão do item; a bateria depois dela está abaixo). 22 migrações com a 0021.
  - **Revisão independente (30/11):** corrigida a data da planilha do item que deixou de ser Bom (a conclusão a zera); o formulário de trocar destino do Corrigir é refeito por chave. **Decisão do usuário: dividir o item (extra)** em duas linhas com destinos diferentes (5 → 4 Bom + 1 Problema), com "Juntar de volta"; migração `0021` (sem UNIQUE por produto/EAN na retirada). A foto não é copiada para a linha nova.
  - **Falta (usuário, no celular):** como Operador, decidir Bom e Problema numa retirada e concluir; como Gestor, ver a decisão, a lista "Estoque Problema das retiradas" e trocar um destino.
- **E29: Bancada do Operador, Corrigir (Gestor) e Apagadas (27/11, extra). O desenho foi aprovado pelo usuário ("isso", "isso", "top") e está escrito na emenda E29, na branch `bancada-gestor`.**
  - **Pedido do usuário:** um funcionário só vai receber e conferir o dia todo, e os gestores acompanham. A tela dele precisa ser simples. A devolução e a volta do Full se misturavam. O Gestor precisa poder apagar e corrigir tudo, por exemplo trocar Bom por Problema.
  - **Decisões:**
    - o que o Gestor apaga some das telas e fica na lista "Apagadas", com "Restaurar", por 90 dias;
    - o funcionário só recebe e confere; a Nova devolução e a planilha ficam só com o Gestor;
    - a tela do funcionário é a opção A, com um botão só ("Chegou um pacote"). Código desconhecido leva à pergunta "De onde veio?".
  - **Teste na VPS em 27/11 (só leitura):** `/shipments/{id}` pela rota do Bitbrain deu 404 do ML, nas 5 contas, para os envios das retiradas `48609944489` e `48515208229`. Por isso o sistema não descobre sozinho que é Full e pergunta.
  - **O caso que levou ao pedido (26/11):** um saco do armazém do ML ("Ret. ID 1356164800-3", envio `48609944489`) não era achado no Receber pacote. Era retirada do Full, não devolução.
  - **Plano:** [plans/2026-11-27-bancada-corrigir-gestor.md](plans/2026-11-27-bancada-corrigir-gestor.md).
  - **Em construção desde 27/11, run `wf_6ffb47c1-390`:**
    - frente A (`bancada-operador`): worktree `reputacao`, porta 3108, banco `devolucoes_test_f8`;
    - frente B (`corrigir-gestor`, migração `0018`): worktree `dossie`, porta 3109, banco `devolucoes_test_f9`.
  - **Frente A pronta** (`5780486`): unidade 1122, integração 656, e2e 280, 0 falhas.
  - **Frente B pronta** (`d8ad0b0`): unidade 1159, integração 711, e2e 276. As 2 falhas no celular (`integracao-fiscal.spec.ts:74`, `lotes-remessa.spec.ts:21`, esperando o worker da NF) passaram 10 de 10 quando rodadas sozinhas. São instáveis e já existiam.
  - **Revisão e integração (27/11), run `wf_5dca7467-42b` e a continuação à mão:**
    - na branch `integracao-27-11` (worktree `bitbrain`, 3107, banco `devolucoes_test_f7`), a partir de `bancada-gestor` `6267b17`, com as duas frentes juntas e os itens de junção (filtro das apagadas na fila, links para `/bancada`, a tarefa de lotes ignora as apagadas, o Operador volta à Bancada ao concluir);
    - **1ª revisão (4 olhares + céticos):** 16 achados sérios, 14 confirmados e corrigidos (NF em devolução apagada; câmera trocando o cartão verde; desfazer a chegada apagando provas de contestação já enviada; "OK" e contestação do ML inconsistentes; trocar estoque com unidade de outra devolução; "Full" e "De cliente" juntos; Fotos 1/2 escondidas no celular; códigos DEV-/RF- caindo em "De onde veio"; testes de corrida);
    - **2ª revisão (só leitura), sem nada grave. Corrigidos:** "Ler outro código" lembra todos os descartados; o cartão verde não remonta a cada código; o Operador vê só "Urgente" (sem data); "Registrar chegada" travado durante o envio do Full; a tarefa do resultado do ML relê tudo com a devolução travada (sem deadlock, conferido); cancelar descarta a contestação e o "OK" ainda não enviados; `?ok=` só por chaves próprias;
    - **bateria completa final (30/11), sobre o código que vai ao `main`:** typecheck e lint limpos; unidade 1242; integração 765 (7 pulados); e2e 296 (12 pulados de propósito, 0 falhas); e2e do modo Bitbrain 16.
  - **Decidido pelo usuário (27/11):**
    - "pode": os alertas "Prazo do ML vencendo" e "Entregue sem leitura" ficam só no painel do Gestor; o funcionário vê só o selo "Urgente";
    - cancelar ou extraviar uma devolução já conferida (Aguardando NF) exige **reabrir a conferência antes** (o cancelamento direto sai dessa etapa);
    - reabrir e concluir de novo **mantém a data da primeira conferência** na planilha "Volta ao armazém" (o estoque não entra duas vezes).
  - **Última rodada de correção (feita e revisada por um terceiro olhar):**
    - o teste da câmera ajustado;
    - `lock_timeout` de 5 s nas ações do Gestor, com a mensagem "Esta devolução está enviando o resultado ao ML. Tente de novo em instantes.";
    - cancelar ou extraviar descarta a contestação com envio pedido e a que falhou, e avisa; a enviada fica. O envio recusa devolução cancelada;
    - cancelar depois de conferida (Aguardando NF) exige reabrir antes;
    - **migração `0019`** (`entrou_na_planilha_em`): reabrir e concluir de novo mantém a data da primeira conferência na planilha "Volta ao armazém". Unidade que sai de Bom na conclusão zera a data; a troca para Bom depois da conclusão guarda a data da conferência. Desfazer a chegada zera a coluna e avisa "lance só a diferença". Mudar a quantidade de item de retirada já lançado continua pedindo lançar só a diferença;
    - **corrida que sobrou, conhecida e rara:** se o job do ML já leu a devolução como não cancelada, o cancelamento pode confirmar antes de ele enviar. Só se fecha travando a linha no job.
  - **NO AR desde 30/11 (deploy feito pela sessão Claude web, sem voltar atrás):** imagem `ffe9c7b` (tag completa `ffe9c7b63ec51badc1472231214a750a062c26a3`), web e worker "Up (healthy)", **20 migrações** (`0018_apagadas`, `0019_data_da_planilha`), `/api/saude` ok, `/login` 200; conferido de fora (`/bancada` redireciona ao login).
    - **Backup antes:** `/opt/devolucoes/backup-antes-e29-20261130-1639.sql` (913 KB, chmod 600). É `pg_dump -Fc`, apesar do nome `.sql`: restaura com `pg_restore`, não com `psql`.
    - **Rollback:** `IMAGEM_TAG=01499ff12c480c2908680bbabde5116f947260a8` (precisa da tag completa; a curta não existe localmente). As colunas novas das migrações não atrapalham a versão antiga.
    - **Falta (usuário, no celular):** login de Operador (cai na Bancada; "Chegou um pacote"; conferir) e de Gestor (apagar e restaurar; trocar Bom ↔ Problema; reabrir e concluir mantendo a data da planilha). E o que já estava pendente: o link "Abrir a venda no ML" e o vídeo do dossiê num iPhone e num Android.
- **Integração de 24/11: E27 e E28 juntas no `main` em `01499ff` (branch `integracao-24-11`, worktree `bitbrain`, porta 3107, banco `devolucoes_test_f7`) e no ar.**
  - **Conferido de fora em 25/11:**
    - `/api/saude` ok (banco e fila);
    - a rota nova `/api/provas/arquivo` responde 403 ("Provas da devolução") a um link sem assinatura, ou seja, a versão nova está no ar.
  - **Falta a saída do roteiro da VPS:**
    - 18 migrações;
    - a tabela `vendas_ml` crescendo a cada varredura (15 min);
    - os erros nos registros;
    - o `git pull --ff-only` em `/opt/devolucoes`;
    - a imagem `a274ecb` removida, ficando `3f01630` para voltar atrás.
  - **Bateria final sobre o conjunto:**
    - typecheck e lint limpos;
    - unidade 1083; integração 653 (7 pulados);
    - e2e 268 (12 pulados de propósito, 0 falhas); e2e do modo Bitbrain 16.
  - **Conferir no celular:**
    - o link "Abrir a venda no ML" (`mercadolivre.com.br/vendas/<pedido>/detalhe`) abre a venda certa;
    - o "Assistir ao vídeo" do dossiê toca num **iPhone** e num **Android** reais (só o WebKit do Playwright foi testado);
    - se um PDF sair sem links, procurar `dossie_sem_links` no log do `web`.
  - **Decidido pelo usuário em 24/11:**
    - a Retirada do Full só com etiquetas amarelas pode ser concluída;
    - o aviso "ainda espera o pacote" no cartão verde fica;
    - a mesma proteção vale no amarelo "Este pacote já chegou";
    - a devolução do ML sem reclamação diz "Sem os dados da venda do ML (devolução sem reclamação no sistema)."
  - **Pendente de decisão do usuário:** o amarelo "Fale com o Gestor" (devolução cancelada ou extraviada) ainda não tem a proteção da câmera. Pela câmera, ler o pedido na mesma etiqueta mostra a ficha da outra devolução com "Dar chegada".
- **Dossiê mais enxuto (E28; pedido do administrador, aprovado pelo usuário em 24/11): ✅ no ar (integração de 24/11).** Branch `dossie-enxuto`, run `wf_dc62a57b-7a5`, revisão sem achado sério. Muda só o PDF:
  - saem o Histórico, a Integridade (SHA-256), a foto do anúncio com os avisos de "referência" e os nomes das pessoas;
  - as fotos novas ganham o carimbo só com a data e o DEV; as antigas ficam como estão;
  - cada foto e o quadro do vídeo viram link, e há um link "Assistir ao vídeo" que toca no navegador;
  - os links abrem **sem login** (escolha do usuário) e valem 90 dias; gerar o PDF de novo cria links novos.
  - Texto completo: emenda E28.
- **Ficha da venda (E27, extra; o usuário aprovou em 24/11): ✅ no ar (integração de 24/11).** Branch `ficha-venda`, run `wf_9d1d29c4-05d`. A revisão achou 3 problemas sérios da câmera no Receber pacote (risco de dar chegada na devolução errada), todos corrigidos.
  - **O pedido do admin:** digitar ou ler o número do pedido do ML e ver os detalhes **básicos** da venda, ligados à reclamação. Só pedidos que já estão no sistema.
  - **A ficha mostra:**
    - pedido, data, conta e situação;
    - os itens com foto, SKU, quantidade e valor, e o total;
    - o motivo e a situação da reclamação;
    - o link "Abrir a venda no ML".
    - O valor aparece para todos que veem a devolução.
  - **Onde aparece:**
    - no detalhe;
    - no Receber pacote: pelo pedido, a chegada deixa de ser registrada sozinha; a tela mostra a ficha com "Dar chegada" ou a lista das devoluções do pedido;
    - no Conferir pacote, que passa a aceitar o pedido;
    - na Retirada do Full: a etiqueta amarela é lida pelo número do pedido impresso, com "Dar chegada nesta devolução".
  - **Dados:**
    - tabela `vendas_ml` (migração `0017`);
    - a sincronização grava o que já lê, sem chamada nova ao ML;
    - as 463 devoluções que já existem são preenchidas aos poucos, em segundo plano.
  - Texto completo: emenda E27 do contrato.
- **Integração de 23/11, à tarde: quatro frentes juntas no `main` em `c668ec7` e ✅ publicadas na VPS (imagem `3f01630`, 23/11, 19h57 UTC).** Branch `integracao-23-11`.
  - **Deploy:**
    - backup antes em `~/backups-devolucoes/banco-antes-integracao-23-11_20261123-1957.dump` (chmod 600);
    - web e worker healthy, `/api/saude` ok (banco e fila), 17 migrações;
    - **463 reclamações do ML, 0 sem ligação**, e o reparo não precisou rodar de novo; DEV-000068 e DEV-000071 ligadas (megadino-2);
    - 0 erros nos registros;
    - imagens guardadas: `3f01630` (atual) e `a274ecb` (para voltar atrás); a `0200335` saiu.
  - **Falta:** o `git pull --ff-only` em `/opt/devolucoes`. Só os containers subiram, e o compose e o nginx não mudaram de verdade. O `devolucoes.conf` ganhou as 2 linhas que a VPS já tinha.
  - Frentes da integração:
  - foto do anúncio no dossiê (E23);
  - cancelamento explícito (E24);
  - receber pelo pedido e pelo envio do ML e o que volta do armazém (E25);
  - as 87 reclamações religadas (E26, migração `0016`).
  - **Bateria completa** (worktree `dossie`, porta 3109, banco `devolucoes_test_f9`):
    - tipos, lint e `build:scripts` limpos;
    - unidade 1006; integração 591 (7 pulados);
    - e2e 242 (12 pulados, 0 falhas); e2e do modo Bitbrain 16.
  - **Conferências na VPS antes do deploy, todas limpas (só leitura):**
    - as 163 fotos de produtos vêm de `http2.mlstatic.com`, o único host do dossiê;
    - nenhuma não identificada com número no lugar do rastreio (coluna `criada_em`);
    - nenhum pedido do ML com duas devoluções e uma ainda esperando.
  - **Decisão (opção 1, consulta c vazia):** pelo pedido, as devoluções do mesmo pedido chegam juntas. Quando houver mais de uma esperando, a tela vai mostrar as devoluções para tocar na que chegou. Isso entra junto com a Retirada do Full (item 7 abaixo), que usa a mesma tela de "Dar chegada nesta devolução".
  - **Depois do deploy:** conferir que `registro_sem_ligacao` deu 0. Se sobrar alguma, rodar de novo o SQL da `0016`, que é idempotente: o worker antigo pode ter sincronizado durante a troca.
  - **Pendências menores das revisões (não bloqueiam):**
    - `FOR UPDATE` no recebimento poderia ser `FOR NO KEY UPDATE`;
    - o e2e do toque duplo pode falhar à toa numa máquina muito lenta;
    - nenhum teste cobre a 0016 com `devolucao_externa_id` nulo.
- **Integração pelo Bitbrain: no `main` desde 19/11.** Spec [specs/2026-11-18-integracao-bitbrain-design.md](specs/2026-11-18-integracao-bitbrain-design.md) e plano [plans/2026-11-18-integracao-bitbrain.md](plans/2026-11-18-integracao-bitbrain.md).
  - **Revisão final aprovada** (run `wf_b85dc797-2e1`), com 10 itens corrigidos e nenhuma rodada extra. Os principais:
    - o nome longo da conta não alarga mais o cartão no celular;
    - o "Urgentes do ML primeiro (extra)" ficou marcado nas etapas 2 e 3;
    - o "Responda no ML" manda abrir a venda e a reclamação, não o código interno;
    - os dois e2e instáveis ficaram determinísticos: `estoque-bom.spec.ts:32`, que já falhava antes desta branch, e `bitbrain-devolucoes`;
    - o adendo do `logistic` entrou no texto para colar no Bitbrain;
    - o atalho `dc` ficou definido no `deploy-vps.md`.
  - **O que ficou de propósito** (riscos pequenos, cada um com o motivo) está no fim de `.superpowers/sdd/fases-2-6/progress-bb.md`, que é local e fica fora do git.
  - **O que entregou:**
    - `ML_CONECTOR=bitbrain`, com `BITBRAIN_URL` e `BITBRAIN_TOKEN`;
    - tabela `contas_bitbrain` e migração `0014_bitbrain_contas_extras`;
    - varredura conta por conta;
    - 5 extras nos dois modos;
    - respostas ao ML à mão: "Responda no ML" e "OK para responder no ML".
  - **Testes (19/11):** unidade 823; integração 497 (7 pulados); e2e do modo `api`/falso 214 (8 pulados); e2e do modo Bitbrain 12 (6 testes nos projetos `computador` e `celular`). O e2e do modo Bitbrain roda à parte, com `npm run test:e2e:bitbrain`. Typecheck, lint e `build:scripts` limpos.
  - **Falta:**
    - a rota do Bitbrain já foi construída e confere com o contrato (base `https://app.bitbrain.com.br`, limite `DEVOLUCOES_RPM` de 120/min por empresa). Falta mandar a ela o adendo do `logistic.type` ([../integracao/bitbrain-rota-devolucoes.md](../integracao/bitbrain-rota-devolucoes.md)) e publicá-la, se ainda não estiver no ar;
    - ✅ **Ligado na VPS em 19/11, às 16h45:**
      - imagem `e578f6b`; `ML_CONECTOR=bitbrain`, com o token lido do `/home/bitbrain/bitbrain/.env` sem aparecer na tela;
      - a rota respondeu 200, as migrações foram aplicadas e o `/api/saude` está ok;
      - backup antes da atualização: `/root/backups-devolucoes/banco-antes-bitbrain_20261119-1945.dump`, e cópia do env em `.env.producao.antes-bitbrain_20261119-1945`.
      - ✅ **As 5 contas foram marcadas e sincronizadas.** Na primeira tentativa a busca deu 400 em todas, porque o ML não aceita `players.user_id`/`players.role`. Corrigido para `player_user_id`/`player_role` (`2aafd82`, no ar às 17h10).
      - **Às 17h15:** 61 reclamações lidas, 13 devoluções do ML criadas, e cerca de 1.100 leituras ainda na fila, que vai andando sozinha.
      - Na VPS: opção C no ar (`1901f0d`). DEV-000002 a 000005, que eram de teste, foram apagadas; backup antes em `/root/backups-devolucoes/banco-antes-apagar-testes_20261119-1957.dump`. Sobrou só a DEV-000001, cancelada.
      - **Depois da entrega (19/11):**
        1. O ML devolve 401 em `/post-purchase/v2/claims/5614557128/returns` (conta general), numa reclamação só. **O usuário mandou deixar assim (23/11).** Ela fica em Falhas.
        2. Pedir o adendo do `logistic` à sessão do Bitbrain, para o selo Full funcionar. Vai junto no texto do catálogo, que o usuário vai colar (23/11).
        3. **Feito em 23/11:**
           - a DEV-000001 (manual e cancelada) foi apagada, com backup antes em `~/backups-devolucoes/banco-antes-apagar-dev1_20261123-1652.dump`;
           - as 2 pastas de evidências sem dono foram apagadas, com cópia em `~/backups-devolucoes/midias-sem-dono_20261123-1652.tar.gz`;
           - o backup solto de 12/11 foi para `~/backups-devolucoes`;
           - a imagem `97f1fdb` saiu.
           Ficam as imagens `a274ecb` (atual) e `0200335` (para voltar atrás). Havia 454 devoluções no banco: 108 pendentes de chegada, 345 "No CD do marketplace" e 1 cancelada.
        4. **Ocorrido em 23/11, 13h49: a DEV-000437 (Wahl Home Cut, SKU 101708, rastreio `AP616030620BR`) foi cancelada por engano.**
           - **O que aconteceu:** o usuário tentou dar a chegada pelo detalhe da devolução. O quadro "Encerrar sem chegada" vinha com "Cancelada" marcada e um botão verde "Registrar".
           - **O código bipado:** `000018992531744` não é rastreio de nenhuma devolução; deve ser outro código da etiqueta.
           - **Correção na VPS às 17h07:** a devolução voltou a `PENDENTE_CHEGADA`, com o evento `cancelamento_desfeito`. Backup antes em `~/backups-devolucoes/banco-antes-reabrir-dev437_20261123-1707.dump`.
           - **Lição para roteiros de VPS:** o INSERT do histórico deve depender do UPDATE ter mudado a linha (usar CTE com `RETURNING`), não rodar solto na mesma transação.
           - **A correção da tela (opção "b" do usuário)** roda no run `wf_a18edbd3-238`, branch `cancelar-explicito` no worktree `reputacao` (porta 3108, banco `devolucoes_test_f8`). Ela traz:
             - o quadro fechado em "Mais ações do Gestor";
             - nenhuma opção marcada;
             - o botão vermelho "Cancelar devolução" ou "Marcar como extraviada";
             - um passo de confirmação;
             - o rótulo `cancelamento_desfeito`;
             - a emenda E24.
           - **O usuário recusou** o botão "Registrar chegada" no detalhe e o "Procurar pelo produto" no Recebimento.
           - ✅ **Pronta (23/11, à tarde):** revisada, com uma rodada de correções e re-revisão aprovada. A branch `cancelar-explicito` (`746a079`) está no GitHub, falta juntar no `main`.
             - A revisão achou e a rodada corrigiu: o toque duplo cancelava (o "Sim" aparecia embaixo do dedo; agora só vale depois de 700 ms) e o Enter numa opção também cancelava.
             - Testes: unidade 925; integração 557 (7 pulados); e2e 234 (12 pulados), sem instáveis.
             - Ressalva menor da re-revisão: o e2e do toque duplo pode falhar à toa numa máquina muito lenta (mais de 700 ms entre os toques).
        6. **Pacotes que voltam do armazém do ML (23/11, aprovado: "blz"):**
           - **Achado:** das 454 devoluções, 345 estão "No CD do marketplace", e o ML está mandando esses pacotes de volta à loja. Eles falhavam por dois motivos:
             - o leitor pega da etiqueta o número do pedido do ML ou o número do envio, e não o rastreio. Exemplo: o Wahl era a DEV-000071, pedido `2000018992531744`, e a etiqueta dava `000018992531744`;
             - a chegada de "No CD do marketplace" era bloqueada.
           - **Correção** no run `wf_3edf03c1-3f8`, branch `recebimento-ml` no worktree `bitbrain` (porta 3107):
             - **A:** o Receber pacote acha também pelo pedido do ML (exato, ou "2" + 15 dígitos) e pelo número do envio dentro do rastreio (`MM…BR…`, `MEL…FM…`);
             - **B:** qualquer pessoa que opera pode dar chegada numa "No CD do marketplace", que vai para a etapa 2 com "voltou do armazém do ML (extra)". Emenda E25.
           - **Segurado, não feito (C):** buscar 120 dias para trás traria centenas de devoluções antigas que já chegaram antes do sistema.
           - **O pacote da JBL** (Reparo Driver RPD220Ti, envio `48515208229`) não está no sistema. Caminho atual: "Registrar pacote não identificado" e depois o Gestor identifica.
        7. **Etiqueta amarela da triagem do Full (23/11):**
           - **Ideia do usuário, aprovada ("2- sim"):** bipar a etiqueta dentro da Retirada do Full para mostrar o pós-venda e o botão "Dar chegada nesta devolução".
           - **O que o QR traz:** só o ID do item da triagem (ex.: `1000063685755`), não o pedido.
           - **O que a VPS mostrou (leitura):** a revisão do ML (`/post-purchase/v1/returns/{id}/reviews`) identifica a triagem pelo pedido (`resource: order`, `resource_id` = pedido) e não traz esse ID.
           - A consulta da devolução (`/post-purchase/v2/claims/{id}/returns`) deu 429. É o limite por minuto da rota do Bitbrain, dividido com a sincronização; não insistir.
           - **Decisão:** na Retirada do Full, a etiqueta amarela é lida pelo **ID do pedido impresso** (digitado). Construir depois que a `recebimento-ml` entrar no `main`, reaproveitando a busca pelo pedido.
           - **DEV-000068** (pedido `2000019107957008`, conta megadino-2, "No CD do marketplace"): a triagem do ML de 09/11 deu "não vendável, danificado", a favor do comprador, e a análise do vendedor está pendente no ML. O usuário foi avisado.
        8. **Defeito achado em 23/11 (E26; o usuário disse "sim" à correção): 87 de 460 linhas de `reclamacoes_ml` desligadas da devolução** (`devolucao_id` e `return_id` nulos).
           - **Efeito:** a devolução saía do filtro "Afetam a reputação", da urgência e da triagem no detalhe, das "Respostas para dar no ML" e da busca por conta, e perdia a conta do Bitbrain (`contaDaDevolucao`). O dossiê não era afetado, porque também liga pelo `claim_id`.
           - **Causa:** a reclamação lida sem a parte da devolução fazia o upsert gravar nulos por cima da ligação.
           - **Correção** na branch `religar-reclamacoes` (`8d9b47a`, `ad2b929`, no GitHub):
             - `coalesce` nas 4 colunas;
             - migração `0016_religar_reclamacoes`, só de dados e idempotente, que religa pela `devolucoes.reclamacao_id` quando há exatamente uma devolução do ML;
             - testes: unidade 909; integração 561 (7 pulados).
           - Em revisão independente. Entra no deploy único.
           - **Depois do deploy, conferir na VPS** (só leitura): `registro_sem_ligacao` deve dar 0, ou só os casos ambíguos.
        5. **Foto do anúncio no dossiê (o usuário disse "sim" em 23/11):** roda no run `wf_5ca65cea-604`, branch `dossie-foto-anuncio` no worktree `dossie` (porta 3109). O servidor baixa a foto do CDN do ML com lista de hosts, prazo de 5 s e teto de 3 MB; ela entra como referência ("o que foi vendido"), sem SHA-256.
      - **Produtos do ML com foto (extra), aprovado em 19/11:** construído na branch `produtos-do-ml` (`ae1ebf3` até `70801df`). **Revisado em equipe, junto no `main` e publicado na VPS em 23/11 (`97f1fdb`).**
        - **Testes:**
          - unidade: 853;
          - integração: 513 (7 pulados);
          - typecheck e lint limpos;
          - e2e novo `produtos-ml.spec.ts`: 6 de 6;
          - e2e do modo Bitbrain: 14 de 14.
        - **Bateria e2e completa:** 221 passaram e 1 falhou (`texto-longo` no celular: a foto alargava o detalhe). Corrigido em `f2f5595` (lista dos itens com coluna fixa e quebra de texto); o reteste deu 7 de 7.
        - **Prints (23/11):** `scratchpad\produtos-ml\etapa-1-cartoes-com-foto.png` e `conferencia-unidade-com-foto.png`.
        - **Revisão final (run `wf_61044862-f3c`): aprovada.** Corrigiu um IMPORTANTE em `a178e64`: o produto criado pelo ML ligava só a devolução sincronizada, e outra devolução com o mesmo SKU dava divergência falsa na bancada. Agora liga os itens de todas as devoluções ainda não lidas, dentro do savepoint. Também: o EAN livre ignora zeros à esquerda, há um teste provando que um erro no cadastro do produto não trava a sincronização, e a E22 lista o detalhe. Os menores ficaram para o adendo do catálogo: alt repetido no leitor de tela, não dá para trocar a foto pela tela, a foto de 64 px não amplia com um toque.
        - **Aviso das revisões:** e2e e `test:int` não podem rodar ao mesmo tempo no mesmo worktree e banco, porque o `limparTabelas` apaga os usuários do e2e.
        - **Na VPS (23/11, 13h50 UTC):**
          - imagem `97f1fdb`, 16 migrações, web e worker healthy, `/api/saude` ok;
          - backup antes em `~/backups-devolucoes/banco-antes-produtos-ml_20261123-1350.dump`; a imagem anterior `2aafd82` ficou para voltar atrás;
          - **reprocessamento:** a sincronização só busca o que mudou desde a última vez, então as devoluções antigas não criavam produto. Foi zerado `contas_bitbrain.ultima_sincronizacao_em` das 5 contas e pedido "Sincronizar agora": a varredura voltou 30 dias, com 176 tarefas certas e **36 produtos criados, todos com foto**;
          - erros: a reclamação 5614557128 (conta general) segue dando 401 em `/returns` e foi para Falhas; houve dois 429 do ML, que voltam sozinhos na nova tentativa.
        - **O que se desviou do pedido, de propósito:**
          - a foto aparece só no passo da unidade da conferência, não na legenda do destino;
          - o GTIN só vale se passar no `normalizarEan`, que confere o dígito verificador;
          - a criação do produto roda num savepoint: se falhar, a devolução sincroniza do mesmo jeito;
          - eventos novos: `ml_produto_criado` e `ml_produto_completado`;
          - a emenda E22 está no contrato.
        - **Sem `include_attributes=all` por enquanto.** A rota do Bitbrain ainda recusa esse parâmetro. Ele entra quando o adendo do catálogo for publicado; até lá, o GTIN da variação nem sempre vem.
        - O que faz:
          - quando chega uma devolução do ML com um SKU não cadastrado, cria o produto com o título, o EAN (GTIN) e a foto principal do anúncio, sem fornecedor;
          - se o produto já existe, só preenche o que estiver vazio;
          - liga os itens das devoluções antigas na próxima atualização delas;
          - migração `0015` (`produtos.foto_url` e `produtos.ml_item_id`);
          - a fotinha aparece no cartão, na conferência, no detalhe e em Cadastros.
        - Só os produtos que aparecem nas devoluções. O catálogo inteiro é a frente abaixo.
      - **Frentes em paralelo (19/11, depois da entrega), cada uma no seu worktree:**

        | Frente | Branch | Worktree | Bancos | Porta |
        |---|---|---|---|---|
        | Produtos do ML com foto (extra) | `produtos-do-ml` | `C:/Users/idmpc/devolucoes-wt/bitbrain` | `devolucoes_test_f7` | 3107 |
        | Catálogo inteiro do ML (extra) | `catalogo-ml` | `C:/Users/idmpc/devolucoes-wt/catalogo` | só documentos por enquanto | — |
        | Filtro "Afetam a reputação" (extra) | `filtro-reputacao` | `C:/Users/idmpc/devolucoes-wt/reputacao` | `devolucoes_f8` e `devolucoes_test_f8` | 3108 |
        | Dossiê de provas (PDF) (extra) | `dossie-provas` | `C:/Users/idmpc/devolucoes-wt/dossie` | `devolucoes_f9` e `devolucoes_test_f9` | 3109 |

        - **Catálogo inteiro:**
          - primeiro saem o texto para a sessão do Bitbrain e o desenho e o plano do nosso lado, em `docs/integracao/bitbrain-rota-catalogo.md`, `specs/2026-11-19-catalogo-ml-design.md` e `plans/2026-11-19-catalogo-ml.md`;
          - **o texto foi conferido em equipe e entregue ao usuário em 19/11** (run `wf_436d321e-291`, branch `catalogo-ml` em `fd542a4`). A versão final pede:
            - o `logistic` no `/shipments`, para o selo Full;
            - o `include_attributes=all` no `/items/MLB…`;
            - o caminho 13, `/users/{seller}/items/search` com scan e `scroll_id`;
            - o caminho 14, `/items/bulk`, que substitui o `/items?ids=` que o ML desligou;
            - o limite de 2.000 caracteres;
            - os testes;
            - uma conferência ao vivo, as perguntas (a) e (b).
          - **Correções da conferência:** a leitura esgota o scroll antes dos lotes, porque o `scroll_id` vence em 5 minutos; a trava de páginas não corta mais o catálogo; a conferência (b) testa a chamada exata, com 20 ids e os 8 campos.
          - **Esperando:** o usuário colar o texto na sessão do Bitbrain e devolver as respostas (a) e (b), e o Nathan publicar. Depois, ajustar a spec e o plano com as respostas e construir, com `produtos-do-ml` já no `main`;
          - **decisões do usuário (19/11):** reimportação toda segunda às 4h, só nas contas já importadas; descrição com o nome da variação ("Título — Azul / M"), regra que vale também para `produtos-do-ml`; só anúncios ativos e pausados, sem os encerrados.
        - **Filtro de reputação:** o usuário escolheu o botão vermelho "Afetam a reputação · N" ao lado de Filtros, que só aparece quando há alguma, mais uma opção dentro de Filtros.
          - **Construído** na branch `filtro-reputacao` (`1a8b165` até `91707ce`, no GitHub).
          - **Testes:** unidade 837; integração 501; typecheck e lint limpos; e2e dos specs afetados nos dois projetos.
          - Corrigiu de quebra um bug antigo: depois de tirar um filtro pela etiqueta, o próximo "Buscar" trazia o filtro de volta. A correção foi um `key` no formulário.
          - **Filtro de "Urgentes": o usuário dispensou por agora (23/11).** As urgentes do ML já aparecem primeiro nas etapas 2 e 3 e têm o selo "Urgente · até DD/MM". Se ele pedir depois, o desenho é o mesmo da reputação: botão "Urgentes · N" e opção em Filtros.
          - **Decisão do usuário (19/11):** contar e listar também as devoluções "No CD do marketplace" (armazém do ML). Ficam de fora só as concluídas, canceladas e extraviadas.
          - **Revisão final** no run `wf_1c1d7469-b37` (`fase-final.js`, `pref` `rep`, `base` `c58aea0`), com essa decisão como correção obrigatória. Parou em 19/11 depois da metade do servidor (`.superpowers/sdd/fases-2-6/rep-final-servidor.md`); retomada em 23/11 no mesmo run.
          - **Revisão final aprovada (23/11, `a618f5f`)** e **junto no `main` em `0200335`**. Antes, o `main` (com os produtos do ML) foi juntado na branch (`69af444`, sem conflito) e a bateria completa passou com as duas frentes juntas: unidade 860, integração 521 (7 pulados), e2e 224 (8 pulados), e2e Bitbrain 14, tipos e lint limpos. **Publicado na VPS em 23/11** (imagem `0200335`, 16 migrações, saúde ok): 26 devoluções em aberto afetam a reputação. Imagens guardadas: `97f1fdb` (para voltar atrás) e `2aafd82` (pode sair com `docker rmi` pelo nome).
        - **Ordem de junção no `main`:** `produtos-do-ml` primeiro, depois `filtro-reputacao` e por último `dossie-provas`. As duas primeiras mexem em `busca.ts`, mas em partes diferentes; o dossiê mexe no detalhe e no "Responda no ML". **O dossiê de provas foi aprovado em 19/11.** O primeiro fluxo (`wf_56f87cc3-2eb`) parou no limite de 5 horas com 3 commits locais (`823136e`, `fb831d0`, `696ebad`, ainda fora do GitHub) e os e2e pela metade. Retomado em 23/11 no run `wf_5f9f5de2-57b`, que continua a construção, revisa por 3 olhares com verificação cética, corrige e envia. A foto do anúncio entra no dossiê depois de `produtos-do-ml`.
        - **Dossiê de provas (PDF) (extra):** o usuário precisa apresentar provas ao ML nas contestações.
          - **Conteúdo do PDF:** capa (DEV, venda e reclamação do ML, rastreio, motivos, chegada e conferência), fotos do pacote, cada unidade (código de barras, nº de série, Fotos 3 e 4, avarias, destino), um quadro do vídeo, o histórico e um rodapé com o SHA-256 de cada arquivo.
          - **Onde baixar:** botão "Baixar dossiê de provas (PDF)" no detalhe, depois da conferência, e no "Responda no ML".
          - **Regras:** o vídeo vai à parte, porque o ML não aceita vídeo no PDF. Nenhum dado do comprador entra no documento. O PDF fica abaixo de 8 MB, reduzindo as fotos.
          - **Pronto em 23/11.** A revisão por 3 olhares (run `wf_5f9f5de2-57b`) achou 1 CRITICO e 5 IMPORTANTES, todos corrigidos e re-revisados (`31729e1` até `2cb4125`):
            - uma foto que falhava no meio da leitura pendurava a fila de dossiês;
            - um erro na cópia do vídeo derrubava o PDF inteiro;
            - saía "Confere" sem EAN de referência;
            - o custo de gerar não tinha limite: agora há fila de 1, junção de pedidos iguais, teto de fotos, prazo de 100 s e 503 com `Retry-After`;
            - com o login vencido, o `<a download>` salvava a tela de login como .pdf.
          - **Junção:** o `main` foi juntado na branch (`42733b7`); a emenda do dossiê virou **E23** porque a E22 é dos produtos do ML. A bateria com as três frentes passou: unidade 909, integração 557, e2e 227 (9 pulados), Bitbrain 16.
          - **O usuário viu o PDF de exemplo e aprovou ("ficou bom demais"). Junto no `main` em `a274ecb`.** Sem migração nem variável nova.
          - **Publicado na VPS em 23/11, 16h30** (imagem `a274ecb`, saúde ok; a rota sem sessão dá 307):
            - o nginx ganhou o bloco de 120 s só no `server` 443 de `/etc/nginx/sites-available/devolucoes`, antes do `location /`, com as linhas `Upgrade`/`Connection` copiadas do `location /`, agora também no modelo `docker/nginx/devolucoes.conf`;
            - cópia de antes em `~/backups-devolucoes/nginx-devolucoes-antes-dossie_20261123-1630.conf`;
            - imagens guardadas: `a274ecb` (atual), `0200335` (para voltar atrás); a `97f1fdb` pode sair.
          - **Pergunta aberta ao usuário:** pôr a foto do anúncio do ML no dossiê, ao lado do produto esperado. É um passo à parte: o servidor teria que baixar a imagem do CDN do ML, com lista de hosts, prazo e teto de tamanho, e precisa de revisão própria.
      - **Se esta sessão cair:**
        - os fluxos e agentes em segundo plano param, mas as branches estão no GitHub;
        - confira `git log` de cada branch da tabela acima e os arquivos `.superpowers/sdd/fases-2-6/progress-rep.md` e `progress-prod.md`;
        - retome com `resumeFromRunId` usando os ids dos runs acima;
        - nunca rode duas baterias e2e na mesma porta e no mesmo banco ao mesmo tempo.
- **Mudança de rumo (16/11): integração pelo Bitbrain, não direto com o ML.** O usuário decidiu que, por enquanto, o sistema puxa devoluções, notas e o que precisar do **Bitbrain** (hub que já está ligado ao ML), em vez de ligar o app do ML. A configuração do app do ML foi interrompida antes de gravar as chaves na VPS (`ML_CLIENT_SECRET` não foi gravada). Plano: um **conector Bitbrain** no mesmo encaixe `MarketplaceConnector` (`src/conectores/marketplace/tipos.ts`), sem mexer nas telas.
  - **Conector "Bitbrain" do claude.ai: autorizado e explorado em 18/11.**
    - **O que é:** o painel das lojas no ML, só de leitura.
    - **O que traz:** anúncios e análise, vendas por SKU, curva ABC, compras e reposição, o que mandar para o Full, Mercado Ads, Buy Box, catálogo, e o estado das integrações.
    - **O que NÃO traz:** reclamações e devoluções, pedidos um a um e XML de NF. Sem isso, as devoluções não chegam ao sistema por ele.
    - **Ele serve só às conversas com o Claude.** O sistema (o servidor na VPS) não consegue usar um conector do claude.ai.
  - **O Bitbrain tem o app do ML ligado em 5 contas de vendedor** (biociclo, general, how, megadino/IDMSHOP e megadino-2/MEGADINO).
    - Os tokens ficam válidos sozinhos: ele os renova a cada 6 h.
    - O escopo inclui `orders-shipments` e `invoices`, de leitura e escrita.
    - O Bitbrain recebe os avisos (webhook) do ML.
  - **Conclusão:** para o sistema puxar as devoluções pelo Bitbrain, o **Bitbrain precisa expor uma API** para o sistema. Seria uma rota interna com token, com:
    - as reclamações e devoluções de cada conta;
    - o pedido, com itens e SKU e sem dados pessoais;
    - o XML da NF de venda.
    - O conector Bitbrain do sistema chama essa API.
  - **Decidido com o usuário (18/11):**
    - **"Não toque no código do Bitbrain."**
      - O Bitbrain fica em `C:\Users\idmpc\bitbrain`, repositório `josiasdreher/bitbrain`, em Python com FastAPI. Só o Nathan publica.
      - A aba Devoluções de lá consulta a API de pós-venda do ML na hora.
      - A rota nova é **pedida por texto** a uma sessão do Claude Code aberta na pasta do Bitbrain.
    - **Só leitura.** A resposta ao ML (OK e contestação) fica à mão por enquanto, com o texto e as fotos prontos no sistema.
    - **Várias contas.** O Gestor marca quais mandam devoluções.
    - **Cinco extras já no primeiro passo:** urgente e prazo, afeta a reputação, Full, triagem do ML e dinheiro.
  - **Desenho (B1, espelho com lista fechada).** A rota do Bitbrain repassa ao ML só as 12 leituras que o nosso `ConectorML` faz e tira os dados pessoais. O nosso lado troca só o transporte (`ClienteViaBitbrain`) e reaproveita o mapeamento já testado.
    - Spec: `docs/superpowers/specs/2026-11-18-integracao-bitbrain-design.md`.
    - Contrato da rota, com o texto para colar na sessão do Bitbrain: `docs/integracao/bitbrain-rota-devolucoes.md`.
    - A branch `integracao-bitbrain` foi juntada no `main` em 19/11.
  - **Como foi construída:** 14 tarefas pelo fluxo [workflows/fase-sdd.js](workflows/fase-sdd.js) (run `wf_064982fb-f9b`), todas aprovadas de primeira, e a revisão final pelo [workflows/fase-final.js](workflows/fase-final.js) (run `wf_b85dc797-2e1`).
  - **Próximos passos:**
    1. **Pendente na tela Fluxo (pedido do usuário em 19/11):** o topo do Fluxo no celular, com Recebimento, Nova devolução, Retiradas do Full e Planilha Volta ao armazém, está confuso. As opções foram desenhadas em https://claude.ai/artifact/2szY5un7T73PeLAHZ3Si6D. **O usuário escolheu a C** ("gostei a C"): um botão "O que você quer fazer?" abre um painel que sobe de baixo. O painel tem: Receber pacote; Nova devolução; Retiradas do Full; Planilha Volta ao armazém. Cada linha diz quando usar, e o painel só mostra o que o perfil pode fazer. ✅ **No `main` desde 19/11 (`1901f0d`)**: 830 testes de unidade e os e2e das telas mexidas passaram, e a imagem foi publicada. Texto para a VPS entregue ao usuário às 16h55, junto com a remoção das devoluções de teste DEV-000002 a DEV-000005, que só acontece se elas não tiverem NF, não estiverem em lote e não tiverem vindo do ML. O guia ilustrado (versão 2) já mostra o menu novo.
    2. **Guia ilustrado etapa por etapa (19/11):** https://claude.ai/artifact/31b76FEK2BWz7tbuB5z4wG, com 45 telas reais do celular e dados de exemplo. Se a tela Fluxo mudar, as capturas precisam ser refeitas.
    3. ✅ **A rota do Bitbrain está publicada** (Bitbrain `50afdf8`, https://app.bitbrain.com.br): devolve `401` sem token, e com token lista as 5 contas.
       - O token já está no `.env` do Bitbrain na VPS.
       - **Falta o adendo do Full na sessão do Bitbrain:** manter `logistic` (`mode`, `type`, `direction`) no filtro de `/shipments` e publicar de novo.
       - Quem publica o Bitbrain é o usuário, com `cd ~/bitbrain-publicar && git pull --ff-only && scripts/deploy.sh` neste computador. Pela regra do Bitbrain, nenhuma sessão publica.
       - Quando o nosso lado estiver publicado:
       - na VPS: `ML_CONECTOR=bitbrain`, `BITBRAIN_URL` e `BITBRAIN_TOKEN`;
       - no sistema, em Configurações › Mercado Livre: marcar as contas e "Sincronizar agora".
- **Melhorias dos vídeos do adm (16/11), no `main` (`514add1`):** vieram da transcrição de 3 vídeos que o adm mandou. Cada uma tem spec e plano em `docs/superpowers/specs|plans/2026-11-16-*`, revisão independente aprovada e suíte inteira verde (762 de unidade, 453 de integração, 210 e2e).
  1. **Motivo da reclamação do ML** no cartão e no "Motivo do cliente" (consulta `/post-purchase/v1/claims/reasons/{id}` com cache; nunca sobrescreve motivo manual). Migração `0011`. Suposição A15 do formato da resposta, a confirmar com a conta real.
  2. **Fotos da avaria** na conferência: até 6 por unidade, com "Remover" (segundo toque). Migração `0012` (índice único ignora EXTRA).
  3. **Retirada do Full** (mercadoria voltando do armazém do ML, não é devolução): botão no "Rastreio não encontrado", atalho no Recebimento, tela RF-000001 com bipar EAN e foto da etiqueta, lista "Retiradas do Full". Fotos na tabela `evidencias` com dono único (devolução ou retirada). Migração `0013`. As fotos das retiradas não entram no prazo de guarda.
  4. **Planilha "Volta ao armazém"** em `/fluxo/estoque-bom`: unidades do Estoque Bom (pela data da conferência, sem depender da NF) e itens das retiradas conferidas; "Baixar planilha" (.xlsx). Sem migração.
  5. **Buscar o pedido no ML ao bipar:** adiada (depende da conta do ML).
  - **Teste no navegador da produção (16/11):** as 4 melhorias passaram (login, motivo pelo cartão e detalhe via planilha, fotos da avaria, retirada do Full, planilha baixada e relida). Prints e scripts só neste PC (scratchpad `teste-prod/`). Pontos menores achados: a tela "Nova devolução" não tem o campo "Motivo do cliente" (só planilha e ML gravam); miniatura mostra só o ícone enquanto a foto processa; SKU/EAN longos quebram no meio; "← Etapa 4" no Estoque Bom mesmo vindo do Painel.
  - **Dados apagados na VPS (16/11, 19h48), a pedido do usuário (era tudo inventado):** movimento, produtos, fornecedores, importações e mídias; numeração zerada (DEV/LOT/RF recomeçam em 000001). Ficaram os usuários (3), as configurações e as regras fiscais. O usuário de teste `teste.claude@exemplo.com.br` foi apagado. Cópia de antes: `~/backups-devolucoes/banco-antes-limpeza_2026-11-16_*.dump`.
  - **Publicadas na VPS em 16/11, 19h20** (imagem `6f084c8`): web e worker healthy, 14 migrações, `/api/saude` 200. Cópia de antes: `~/backups-devolucoes/banco-antes-melhorias_2026-11-16_1914.dump`; imagem anterior com a tag `antes-melhorias`.
  - **Visão do usuário (16/11):** por enquanto o sistema é **controle em tempo real**, sem integrações. Fluxo: o produto volta do e-commerce → chega no armazém MTC → vem para a bancada → bom volta ao armazém para venda; ruim fica agrupado com fotos e o processo aberto. O estoque fica no **AnyMarket** e no **ERP**, lançado à mão. O **Bitbrain** é só um hub que puxa dados do ML; o sistema não depende dele.
  - **Perguntas em aberto para o fim (o usuário não sabe responder agora):** (a) quem emite a NF de devolução hoje e onde; sem a Focus ligada as devoluções param na etapa 4 (a planilha da melhoria 4 já contorna isso); propostas: "NF emitida fora do sistema" (digitar o número) ou "Seguir sem NF". (b) Inscrição Estadual ou "ISENTO".
- **Resolvido (16/11): o celular do usuário não abria o site.** Era o **DNS privado** do Android, e o usuário arrumou. Fica de lição: quem tiver DNS com filtro (AdGuard, NextDNS etc.) pode cair no mesmo erro com `sslip.io`; um domínio próprio evita isso.
  - Sintoma: no Chrome do Android, "Não foi possível estabelecer uma conexão segura com este site … enviou uma resposta inválida", `ERR_SSL_PROTOCOL_ERROR`. Acontece no Wi-Fi e também só no 5G.
  - No PC do usuário o site abre normalmente.
  - Conferido pelo PC de desenvolvimento em 16/11: `/api/saude` 200 (banco e fila ok), `/login` 200 com a tela nova, certificado Let's Encrypt válido (12/11/2026 a 10/02/2027), TLS 1.2 e 1.3 funcionando, DNS `devolucoes.179-199-128-100.sslip.io` → `179.199.128.100`, sem registro IPv6, arquivos do PWA e os JS com 200. GitHub Actions verde nas 3 últimas imagens.
  - Conclusão até aqui: o servidor está bem; a causa está no próprio celular. Suspeita principal: **DNS privado** do Android (filtros como AdGuard/NextDNS bloqueiam domínios `sslip.io` e mandam o celular para um servidor de bloqueio, o que dá exatamente esse erro).
  - Próximos passos da investigação: (1) o usuário diz o que está marcado em Configurações › "DNS privado"; (2) se precisar, logo depois de tentar no celular, rodar na VPS `tail -n 20 /var/log/nginx/error.log | grep -i -E "ssl|handshake"; tail -n 5 /var/log/nginx/access.log` para ver se o celular chega na VPS; (3) solução definitiva possível: um domínio próprio no lugar do `sslip.io` (já previsto na "Ligação das contas reais").
  - Nada foi mudado no servidor por causa disso.
- **Fases 0 a 6:** prontas, no `main` e **publicadas na VPS em 15/11/2026** (https://devolucoes.179-199-128-100.sslip.io), imagem do commit `0fd1dc3`/`37f25e7`.
  - **Login novo (15/11):** faixa verde da marca com código de barras "DEV · CONFERÊNCIA · NF", mostrar a senha e "Lembrar de mim" (extras). Spec [specs/2026-11-15-login-design.md](specs/2026-11-15-login-design.md), plano [plans/2026-11-15-login-faixa-verde.md](plans/2026-11-15-login-faixa-verde.md). No `main` (`da56cee`) e publicado na VPS no mesmo dia. A imagem anterior ficou com a tag local `antes-login`. O componente `src/components/FaixaCodigoBarras.tsx` (tom claro ou escuro) pode ser usado em outras telas; o usuário ainda vai dizer onde.
  - Publicação feita passo a passo com o usuário (ele prefere receber um passo de cada vez e devolver a saída, em vez de um texto inteiro para a Claude web). Roteiro: [../operacao/publicar-fases-2-6.md](../operacao/publicar-fases-2-6.md).
  - Cópias de antes, na VPS em `~/backups-devolucoes/`: dump do banco (`banco-antes-fases2-6_2026-11-15_1139.dump`), commit anterior, nginx e `.env`. A imagem da Fase 1 ficou com a tag local `ghcr.io/c77idm-dev/devolucoes:fase1-antes`.
  - No ar: `web` e `worker` (healthy), 11 migrações, `/api/midia` no nginx, cabeçalhos de segurança, mídias no disco (`ARMAZENAMENTO=disco`, volume `/data`). O serviço `backup` **não** foi ligado (falta o bucket do B2); use sempre `dc up -d web worker`, nunca `dc up -d` sem nomes.
  - Na VPS, o `.env.producao` tem `ML_*`/`FOCUS_*`/`S3_*` vazias e o `.env.backup` está criado e vazio, à espera da "Ligação das contas reais". A `CHAVE_CRIPTOGRAFIA` foi gerada na VPS; o usuário guarda a cópia.
  - Observação: o nginx da VPS (configuração global, compartilhada) também manda `X-Frame-Options: SAMEORIGIN` e outros cabeçalhos, que saem duplicados com os do sistema (`DENY`). A CSP `frame-ancestors 'none'` vale por cima; não mexa no nginx global por causa disso.
- **Fases 2, 3 e 4:** prontas, com revisão final aprovada e **juntadas no `main`** em 14/11, na ordem 2 → 3 → 4 (`6abdf46`).
  - Suíte do `main` depois da junção: 566 de unidade, 314 de integração, 145 e2e (7 pulados de propósito), nos projetos `computador` e `celular`.
  - Migrações: `0006_fundacao`, `0007_fase3_mercado_livre`, `0008_fase4_fiscal`.
  - Testes entre fases criados: `tests/e2e/integracao-ml.spec.ts` (Fase 3) e `tests/e2e/integracao-fiscal.spec.ts` (Fase 4).
  - Publicadas na VPS em 15/11, junto com as Fases 5 e 6 (o ML e a NF-e só funcionam depois da "Ligação das contas reais").
- **Fase 5 (Remessas):** pronta, com revisão final aprovada e **juntada no `main`** em 14/11 (merge `6f19451`).
  - Suíte do `main` depois da junção: 610 de unidade, 369 de integração, 163 e2e (7 pulados de propósito), nos projetos `computador` e `celular`. O `conferencia.spec.ts:96` falhou e passou ao repetir.
  - Migração: `0009_fase5_remessas` (sem SQL escrito à mão). Dependência nova: `pdf-lib@1.17.1`.
  - Teste entre fases criado: `tests/e2e/integracao-remessas.spec.ts`.
  - A NF de remessa real em homologação fica para a "Ligação das contas reais". Publicada na VPS em 15/11.
- **Fase 6 (Acabamento):** pronta, com revisão final aprovada e **juntada no `main`** em 15/11 (merge `cf19052`). É a última fase: **as Fases 0 a 6 estão todas no `main`.**
  - Entregou: alertas no topo do Fluxo e a página `/fluxo/alertas` (extra), tela Falhas com "Tentar de novo" e "Dispensar" (extra), `midia.retencao` (prazo de guarda) e a limpeza LGPD das planilhas, limite de login por IP, cabeçalhos de segurança com CSP e sem `X-Powered-By`, `/api/saude` com 503, logs JSON do `web`, healthcheck do `web` e do `worker`, serviço `backup` (cifrado, bucket só de backup, 30 dias) com a restauração documentada.
  - Suíte do `main` depois da junção: 685 de unidade, 415 de integração, 187 e2e (7 pulados de propósito), nos projetos `computador` e `celular`. Na 1ª execução o PC dormiu no meio e dois testes de `cadastros.spec.ts` falharam em cascata (o 2º depende do mapeamento salvo pelo 1º); a 2ª execução passou inteira.
  - Migração: `0010_fase6_acabamento` (sem SQL escrito à mão). Nenhuma dependência npm nova.
  - Correção extra na integração (emenda **E20**): as variáveis `BACKUP_S3_*` e `BACKUP_SENHA` saíram do `.env.producao` e foram para o `.env.backup` (modelo `.env.backup.example`), lido só pelo serviço `backup`. Assim o `web` e o `worker` não enxergam a chave do bucket de backup nem a senha da cifra. O `scripts/infra.test.ts` garante isso.
  - Publicada na VPS em 15/11 (sem o serviço `backup`, que espera o B2). O critério de pronto da spec §14 ("restauração de backup testada; NF em produção aprovada pelo contador") acontece na VPS e com o contador.
- **Planos e contrato:**
  - Contrato (obrigatório para as Fases 2 a 6): [plans/2026-11-12-contrato-fases-2-6.md](plans/2026-11-12-contrato-fases-2-6.md). A §10 tem as emendas E1–E20.
  - Fases 2 a 6: planos de 12/11 e 14/11 (todos executados). O plano da Fase 6 termina com a seção **"Depois da fase"**: o texto pronto para publicar na VPS, a passagem da NF-e para produção, as conferências manuais que sobraram e a pergunta da Inscrição Estadual.
- **Pendências deixadas pela junção (14/11):**
  - Teste instável da Fase 2 `tests/e2e/conferencia.spec.ts:96` ("desistir"): corrigido no `main` em 15/11 (`986e889`, o teste espera o "Continuar" trocar de passo). Se voltar a falhar sozinho, repita antes de suspeitar de outra coisa.
  - O npm 11.6.1 deste PC tira os campos `libc` e as entradas `@emnapi` do `package-lock.json` ao rodar `npm install`. Revise o diff do lockfile antes de commitar.
  - UX (extra possível): se o Gestor envia a contestação enquanto as fotos ainda estão sendo processadas, ela fica em "Enviando ao ML" até a próxima tentativa (30 s ou mais). É o desenho do contrato §5.4.
  - A pasta vazia `C:\Users\JEFFERSON LIMA\devolucoes-wt\fase-4` ficou presa por outro processo. Apague-a à mão depois de fechar o VS Code.
  - A conferência à mão no DevTools (tamanho do `.mp4`, modo avião) e o teste da câmera em Android e iPhone ficam com o usuário.
- **Decisões tomadas no caminho:**
  - Citar o ERP **Bitbrain** nas telas está certo (spec §8 e §8.7): a NF de venda é baixada dele, o ZIP de XMLs é importado nele, e a série não pode colidir com a dele. A regra é só não usar domínio nem marca bitbrain no sistema.
  - O usuário aceitou as decisões dos planos das Fases 5 e 6 como estão (14/11).
- **Pergunta em aberto para o usuário (fica para o fim do sistema, a pedido dele em 14/11):** a empresa tem Inscrição Estadual ou é isenta? Hoje a configuração fiscal só aceita o número. Se for isenta, é preciso aceitar "ISENTO".
- **Segundo PC (usuário Windows "JEFFERSON LIMA"), preparado em 14/11** (o PostgreSQL da porta 5433 foi religado em 16/11 depois de o PC reiniciar):
  - Worktrees em `/c/Users/JEFFERSON LIMA/devolucoes-wt/`, cada uma com `.env` próprio.
  - PostgreSQL 18 numa instância só do projeto, na **porta 5433**, com os dados em `C:\Users\JEFFERSON LIMA\pg-devolucoes\data`. A senha do `postgres` fica em `C:\Users\JEFFERSON LIMA\.postgres-superusuario.txt`. O PostgreSQL 18 da porta 5432 é de outra coisa: não mexa.
  - A instância não é serviço: depois de reiniciar o PC, suba com `"/c/Program Files/PostgreSQL/18/bin/pg_ctl.exe" -D "/c/Users/JEFFERSON LIMA/pg-devolucoes/data" -l "/c/Users/JEFFERSON LIMA/pg-devolucoes/postgres.log" start`.
  - Nos fluxos, passe também `"raiz":"/c/Users/JEFFERSON LIMA/MKT-_-DEV"` e a `pasta` deste PC.
- **Para rodar um time:** use o fluxo [workflows/fase-sdd.js](workflows/fase-sdd.js). Para cada tarefa, ele faz: implementar, revisar, até 2 rodadas de correção, enviar ao GitHub. Argumentos (exemplo da Fase 5 neste PC): `{"fase":5,"raiz":"/c/Users/JEFFERSON LIMA/MKT-_-DEV","pasta":"/c/Users/JEFFERSON LIMA/devolucoes-wt/fase-5","branch":"fase-5-remessas","pref":"f5","tarefas":[1,…,14],"porta":3105,"bancoTeste":"devolucoes_test_f5"}`.
  - O fluxo lê os resumos de cada tarefa e as regras comuns em `.superpowers/sdd/fases-2-6/`, que não vão para o git. Em outro computador, recrie esses resumos a partir dos planos: cada resumo é o trecho de uma tarefa `### Tarefa N:`, salvo em `fN-task-N-brief.md`. Recrie também o `contexto-comum.md`: pasta, banco e porta de cada time, regras de celular, TDD, relatório.
  - Se uma tarefa já tiver sido concluída, ela aparece no registro `progress-fN.md` e na branch. Retome a partir da seguinte.
  - A tarefa de Integração fica fora do fluxo dos times.
  - Quando o time termina as tarefas, rode o fluxo [workflows/fase-final.js](workflows/fase-final.js) na fase. Ele faz a revisão final (servidor e telas), as correções, a re-revisão e o push. Argumentos: os mesmos do outro fluxo, mais `"base":"<commit do main de onde a fase partiu>"`, `"plano":"docs/superpowers/plans/<plano da fase>.md"` e, se precisar, `"decisoes"`.
- **Atenção ao publicar na VPS:** antes de atualizar a imagem, acrescente `SEGREDO_LINKS` ao `.env.producao` (contrato E17). Sem isso, o sistema dá erro 500. As variáveis do backup vão num arquivo **separado**, o `.env.backup` (contrato E20), nunca no `.env.producao`.
- **Próximos passos, em ordem:**
  0. Ligar o modo Bitbrain na VPS depois que o Bitbrain publicar a rota; testar com uma conta marcada e conferir A16–A19 com dados reais.
  1. ~~Publicação na VPS~~ **feita em 15/11.** Falta o usuário testar no celular (câmera real no Android e no iPhone, Foto 1, Falhas, Alertas). Texto antigo: **Publicação na VPS de tudo de uma vez** (Fases 2 a 6; decisão do usuário em 14/11). Passe ao usuário o texto pronto para colar, que está no plano da Fase 6, seção "Depois da fase", item 1. Passos novos desde a Fase 1: `SEGREDO_LINKS` (E17), serviço `worker`, volume `/data`, `location /api/midia/` no nginx (só `nginx -t && systemctl reload nginx`), o `.env.backup` com as variáveis `BACKUP_*` (E20) e o serviço `backup`, mais um backup e uma restauração de teste (critério de pronto da spec §14). Antes, o usuário cria no B2 o bucket só de backup e a chave restrita a ele.
  2. Etapa **"Ligação das contas reais"**: ML, Focus NFe em homologação (certificado A1), B2 e domínio. O usuário deve separar o certificado A1, a conta da Focus e o app do ML. Depois, a passagem da NF-e para produção com a aprovação do contador (plano da Fase 6, "Depois da fase", item 2) e as conferências manuais que sobraram (item 3).
  3. A pergunta da Inscrição Estadual.
- O andamento resumido para o usuário fica no [README](../../README.md#andamento).

## Como trabalhamos
- **Usuário:**
  - Fala português do Brasil. Prefere respostas curtas e pede agilidade.
  - Gosta de usar agentes ("ative agentes para te ajudar"; "pode fazer com os times"; "pode meter marcha").
  - Pediu para construir tudo agora e ligar as contas reais no fim ("constroi ele inteiro e deixa para conectarmos no final").
- **Seguir o PDF e a spec à risca:**
  - Use os nomes exatos das etapas, das evidências e dos filtros.
  - Marque como "(extra)" tudo o que for além do PDF.
  - A spec manda: [specs/2026-11-11-gestao-devolucoes-design.md](specs/2026-11-11-gestao-devolucoes-design.md).
- **Celular primeiro, em todas as telas** ("esse sistema é focado para celular, então ele tem que ficar perfeito para o usuário final"):
  - Desenhe primeiro para 390×844, sem rolagem lateral.
  - Use cartões em vez de tabelas e a barra de abas embaixo.
  - Formulários em uma coluna, com o rodapé preso.
  - Alvos de toque de 44 px ou mais; contraste de 4,5:1 ou mais.
  - Escreva e2e nos projetos `computador` e `celular`.
- **Processo (desenvolvimento guiado por subagentes):**
  - O e2e tem duas rodadas: `npm run test:e2e` (modo `api`/falso) e `npm run test:e2e:bitbrain` (modo Bitbrain, arquivos `tests/e2e/bitbrain-*.spec.ts`).
  - Para cada tarefa do plano: um implementador; depois uma revisão da tarefa; depois rodadas de correção até a revisão ficar limpa.
  - No fim da fase: uma revisão final dividida em servidor e telas; depois uma onda de correções; depois o merge no `main` e o push.
  - Use TDD.
  - Cada commit termina com a linha `Co-Authored-By`.
- **O sistema não tem nada a ver com o bitbrain.** Nunca use domínio ou marca bitbrain.
- **A VPS é compartilhada:**
  - Não mexa em outros sites ou containers.
  - No nginx, use só `nginx -t && systemctl reload nginx`, nunca restart.
  - Nunca rode `docker image prune` global.
  - O usuário opera a VPS por uma sessão da Claude web. Passe a ele textos prontos para colar.
- **Segredos nunca vão para o git.** O ML Client Secret e as senhas ficam só no `.env` local ou da VPS.
- **Push frequente:** o usuário precisa poder continuar de outro computador.
  - Ao fechar cada passo (plano pronto, tarefa revisada), envie ao GitHub a branch em que está trabalhando: `fase-N-...`, `planos-fases-2-6`.
  - O `main` só recebe o que já foi juntado e revisado. Cada push no `main` faz o GitHub Actions gerar a imagem; a imagem não é publicada sozinha.
  - Atualize este arquivo antes de cada push.

## Ambiente de desenvolvimento
- O Windows não tem Docker (VT-x desligado na BIOS). Não insista nisso.
- Use o PostgreSQL 17 instalado direto no Windows. Usuário/senha `devolucoes`/`devolucoes`. Bancos: `devolucoes`, `devolucoes_test`, `devolucoes_f2/f3/f4` e `devolucoes_test_f2/f3/f4`.
- Em outro computador:
  1. Instale o Node 24 e o PostgreSQL 17.
  2. Crie os bancos acima.
  3. Rode `cp .env.example .env`, `npm install` e `npm run db:migrar`.
  4. Rode `npx playwright install chromium`.
- Os registros de progresso dos agentes (`.superpowers/`) **não** vão para o git. O que importa deles está resumido aqui.

## Pendências conhecidas, a resolver nas próximas fases
- **Fase 2:**
  - Fotos 1 e 2 do pacote não identificado;
  - testar a câmera real no Android e no iPhone;
  - `focus-visible`.
- **Fase 3:**
  - zod na resposta do token do ML;
  - não registrar o corpo cru dos erros;
  - tokens criptografados;
  - `state` no OAuth;
  - limite de requisições nas rotas públicas;
  - confirmar no ML real o formato do número do pedido (16 ou mais dígitos).
- **Fase 6:** nada pendente no código. O limite de login por IP, os cabeçalhos de segurança com `poweredByHeader: false`, o `/api/saude` com 503, o healthcheck dos containers e a limpeza dos uploads de planilha (LGPD) entraram na Fase 6. Falta só o que acontece na VPS e com o contador (ver "Próximos passos").
- **Riscos aceitos (não "corrigir" sem motivo):**
  - pedido duplicado e rastreio de pacote não identificado são conferidos com leitura antes da gravação, sem trava;
  - a checagem do ZIP da planilha confia nos tamanhos declarados.
