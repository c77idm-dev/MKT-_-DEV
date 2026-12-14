import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Db, DbOuTx } from '@/db/client';
import { evidencias, itensRetiradaFull, retiradasFull, usuarios } from '@/db/schema';
import { ehUuid } from '@/lib/uuid';
import { pode } from '@/modules/auth/permissoes';
import { retiradaVisivel } from '@/modules/apagadas/filtro';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { resolverCodigoLido, type ProdutoCandidato } from '@/modules/catalogo/codigo-lido';
import { MENSAGEM_CODIGO_DESCONHECIDO, pareceEan } from '@/modules/catalogo/leitura-codigo';
import { ROTULO_DESTINO } from '@/modules/devolucoes/dominio';
import { codigoInterno, MENSAGEM_CODIGO_INTERNO } from '@/modules/devolucoes/codigo-interno';
import { exigirAcessoEmpresa, exigirAcessoRetirada } from '@/modules/empresas/acesso';
import { ErroEmpresa, MENSAGEM_RETIRADA_NAO_ENCONTRADA } from '@/modules/empresas/tipos';
import type { VendaML } from '@/conectores/marketplace/mercadolivre/tipos';
import { criarDevolucao } from '@/modules/devolucoes/criar';
import { ErroDevolucao, ErroDevolucaoDuplicada } from '@/modules/devolucoes/erros';
import { pedidosDoCodigo } from '@/modules/devolucoes/etiqueta-ml';
import { normalizarRastreio } from '@/modules/devolucoes/rastreio';
import { darChegadaPeloPedido, procurarPeloPedidoML, type ResultadoRecebimento } from '@/modules/devolucoes/recebimento';
import { registrarEvento } from '@/modules/historico/eventos';
import { armazenamentoDoProvedor } from '@/modules/midia/armazenamento';
import { FOTOS_DO_PACOTE_V2, type TipoEvidencia } from '@/modules/midia/dominio';
import { apagarTemporario } from '@/modules/midia/temporarios';
import {
  decidirLeitura,
  FLUXO_DAS_RETIRADAS,
  FLUXO_RETIRADA_ANTIGO,
  FLUXO_RETIRADA_E35,
  normalizarEan,
  novaQuantidade,
  QUANTIDADE_MAXIMA,
  pendenciasParaConcluir,
  TAMANHO_EAN,
  TAMANHO_ETIQUETA,
  validarDecisaoItem,
  validarDivisao,
  validarDescricao,
  type SituacaoRetirada,
} from './dominio';
import { contarChegadasEtiquetaAmarela } from './consultas';
import { ErroRetirada } from './erros';
import { finalizarRetirada } from './guardar';
import { MENSAGEM_NAO_E_PEDIDO, MENSAGEM_PEDIDO_VAZIO, reconhecerPedidoDaEtiqueta, type EmpresaDaRetiradaNova } from './empresa-da-sacola';
import { donaDoPedidoEntreAsOutras } from './empresa-pelo-pedido';
import { dadosDaDevolucaoDoPedido, lerPedidoNoML, pedidoInteiroDoCodigo, type LeituraPedidoML } from './pedido-ml';
import { exigirTransicaoRetirada } from './transicoes';

/** (extra, E35, R2) Cada caminho recusa o fluxo que não é o dele, com a mensagem pronta para a tela. */
export const MENSAGEM_FLUXO_ANTIGO = 'Esta retirada segue o fluxo antigo: decida o destino e conclua.';
export const MENSAGEM_FLUXO_NOVO = 'Esta retirada segue o fluxo novo: envie para o Gestor analisar.';

/** Spec §6.9: Operador e Gestor criam, conferem e concluem; o Fiscal só vê. */
function exigirOperador(usuario: UsuarioSessao): void {
  if (!pode(usuario.perfil, 'operar_devolucoes')) throw new ErroRetirada('Seu perfil não pode registrar retiradas do Full.');
}

function etiquetaOuErro(bruta: string): string {
  const etiqueta = bruta.replace(/\s+/g, '').toUpperCase();
  if (!etiqueta) throw new ErroRetirada('Leia ou digite o código da etiqueta.');
  if (etiqueta.length > TAMANHO_ETIQUETA) throw new ErroRetirada('Código da etiqueta longo demais.');
  // (extra, revisão da E29) O código do sistema (DEV-… ou RF-…) não é a etiqueta do armazém do ML.
  if (codigoInterno(etiqueta)) throw new ErroRetirada(MENSAGEM_CODIGO_INTERNO);
  return etiqueta;
}

/** (extra, E35) O que as escritas da retirada releem dentro da trava (R4). */
export type RetiradaTravada = {
  id: string;
  codigo: string;
  empresaId: string | null;
  situacao: SituacaoRetirada;
  fluxoVersao: number;
  dadosVersao: number;
  decisaoVersao: number;
  editadaAposDecisaoEm: Date | null;
  guardadaEm: Date | null;
};

/**
 * (extra, E35, D18) Fora do acesso à empresa, a retirada responde como inexistente ("Retirada não encontrada."), sem vazar
 * que existe. Embrulha `exigirAcessoRetirada` (chamada sempre dentro da trava, R4).
 */
export async function semAcessoComoNaoEncontrada<T>(acesso: Promise<T>): Promise<T> {
  try {
    return await acesso;
  } catch (erro) {
    if (erro instanceof ErroEmpresa) throw new ErroRetirada(MENSAGEM_RETIRADA_NAO_ENCONTRADA);
    throw erro;
  }
}

/**
 * (extra, E35, R4) Trava a retirada até o fim da transação (`FOR UPDATE`; `travar = false` só lê) e relê a situação, o fluxo e
 * as versões. (extra, E29) A apagada não é achada. (extra, E34/E35, D18) A empresa é conferida dentro da trava: fora do acesso,
 * "Retirada não encontrada." (igual à inexistente).
 */
export async function travarRetirada(tx: DbOuTx, retiradaId: string, usuario: UsuarioSessao, travar = true): Promise<RetiradaTravada> {
  if (!ehUuid(retiradaId)) throw new ErroRetirada(MENSAGEM_RETIRADA_NAO_ENCONTRADA);
  const consulta = tx
    .select({
      id: retiradasFull.id,
      codigo: retiradasFull.codigo,
      empresaId: retiradasFull.empresaId,
      situacao: retiradasFull.situacao,
      fluxoVersao: retiradasFull.fluxoVersao,
      dadosVersao: retiradasFull.dadosVersao,
      decisaoVersao: retiradasFull.decisaoVersao,
      editadaAposDecisaoEm: retiradasFull.editadaAposDecisaoEm,
      guardadaEm: retiradasFull.guardadaEm,
    })
    .from(retiradasFull)
    .where(and(eq(retiradasFull.id, retiradaId), retiradaVisivel));
  const [r] = travar ? await consulta.for('update') : await consulta;
  if (!r) throw new ErroRetirada(MENSAGEM_RETIRADA_NAO_ENCONTRADA);
  await semAcessoComoNaoEncontrada(exigirAcessoRetirada(tx, usuario, retiradaId));
  return r;
}

/**
 * Trava a retirada até o fim da transação e exige que ainda esteja Aberta. (extra, E35) Depois do envio ao Gestor, os itens e as
 * quantidades congelam (D10): para mudar, o Gestor pede correção ou reabre.
 */
async function travarAberta(tx: DbOuTx, retiradaId: string, usuario: UsuarioSessao, travar = true): Promise<RetiradaTravada> {
  const r = await travarRetirada(tx, retiradaId, usuario, travar);
  if (r.situacao === 'CONFERIDA') throw new ErroRetirada('Esta retirada já foi conferida.');
  if (r.situacao !== 'ABERTA') throw new ErroRetirada('Esta retirada foi enviada para o Gestor: os itens e as quantidades não mudam mais.');
  return r;
}

function exigirFluxo(r: RetiradaTravada, fluxo: typeof FLUXO_RETIRADA_ANTIGO | typeof FLUXO_RETIRADA_E35): void {
  if (r.fluxoVersao === fluxo) return;
  throw new ErroRetirada(fluxo === FLUXO_RETIRADA_ANTIGO ? MENSAGEM_FLUXO_NOVO : MENSAGEM_FLUXO_ANTIGO);
}

/**
 * (extra, 08/12) O que a etiqueta amarela responde além da busca do Recebimento, quando o pedido não está no sistema e foi
 * lido no ML pela conta da empresa da retirada: `pedido_no_ml` (a venda, para "Criar a devolução e dar chegada"), o
 * pedido que não é desta conta e o ML que não respondeu. Nada disso registra coisa alguma.
 */
export type ResultadoEtiquetaAmarelaML =
  | ResultadoRecebimento
  | { tipo: 'pedido_no_ml'; codigoLido: string; venda: VendaML }
  | { tipo: 'pedido_fora_da_conta'; pedido: string; empresa: string }
  /**
   * (extra, 11/12) O pedido não é da conta da empresa da retirada, mas é de outra empresa que a pessoa acessa: a retirada foi
   * aberta na empresa errada (o Gestor muda a empresa dela no Corrigir).
   */
  | { tipo: 'pedido_de_outra_empresa'; pedido: string; empresa: string; dona: EmpresaDaRetiradaNova }
  | { tipo: 'ml_indisponivel'; pedido: string };

/**
 * (extra, 08/12) A leitura no ML que não achou a venda, como resposta; sem conta do ML, a "não encontrada" de antes.
 * (extra, 11/12) O pedido que não é da conta da empresa da retirada é procurado nas outras empresas que a pessoa acessa: a
 * resposta diz de quem é.
 */
async function semVendaNoML(
  db: DbOuTx,
  usuario: UsuarioSessao,
  empresaId: string,
  leitura: Exclude<LeituraPedidoML, { tipo: 'achado' }>,
  codigo: string,
): Promise<ResultadoEtiquetaAmarelaML> {
  switch (leitura.tipo) {
    case 'sem_conta':
      return { tipo: 'nao_encontrada', rastreio: codigo };
    case 'fora_da_conta': {
      const dona = await donaDoPedidoEntreAsOutras(db, usuario, pedidoInteiroDoCodigo(codigo), empresaId);
      if (dona) return { tipo: 'pedido_de_outra_empresa', pedido: pedidoInteiroDoCodigo(codigo), empresa: leitura.empresa, dona };
      return { tipo: 'pedido_fora_da_conta', pedido: codigo, empresa: leitura.empresa };
    }
    case 'indisponivel':
      return { tipo: 'ml_indisponivel', pedido: codigo };
  }
}

/**
 * (extra, emenda E27) Etiqueta amarela: no meio da retirada vem um pacote com a etiqueta amarela do ML, que é devolução,
 * não estoque. A pessoa digita o número do pedido impresso nela; a busca é a mesma do Recebimento pelo pedido (regra 2
 * da E25, só nas devoluções do ML) e nada é registrado.
 * (extra, 08/12) Sem nenhuma devolução do pedido no sistema, o pedido é lido no ML pela conta da empresa da retirada
 * (`lerPedidoNoML`): achado, a resposta é `pedido_no_ml`. Continua sem registrar nada.
 */
export async function procurarPelaEtiquetaAmarela(db: DbOuTx, retiradaId: string, numeroBruto: string, usuario: UsuarioSessao): Promise<ResultadoEtiquetaAmarelaML> {
  exigirOperador(usuario);
  const { empresaId } = await travarAberta(db, retiradaId, usuario, false);
  // (extra, E34) A devolução da etiqueta amarela é procurada na empresa da retirada (e no balde dos dados antigos).
  const r = await procurarPeloPedidoML(db, numeroBruto, usuario, empresaId ? { ativaId: empresaId } : undefined);
  if (r.tipo !== 'nao_encontrada' || !empresaId) return r;
  const leitura = await lerPedidoNoML(db, empresaId, r.rastreio);
  return leitura.tipo === 'achado' ? { tipo: 'pedido_no_ml', codigoLido: r.rastreio, venda: leitura.venda } : semVendaNoML(db, usuario, empresaId, leitura, r.rastreio);
}

/**
 * (extra, 08/12) "Criar a devolução e dar chegada": a devolução do pedido que não está no sistema nasce pelo pedido relido
 * no ML agora (a tela manda só a retirada e o número; os itens vêm do ML) e chega pela retirada, como "Dar chegada nesta
 * devolução". Numa transação, com a retirada travada e Aberta:
 * 1. a busca de sempre de novo: se a devolução apareceu no sistema (a sincronização, outro celular), a resposta é a da busca
 *    e nada é criado;
 * 2. `criarDevolucao`: canal Mercado Livre, origem MANUAL, o pedido do ML, a empresa da retirada e as linhas com SKU; o evento
 *    `criada` guarda `pedidoML` (o pedido, o código da retirada e a situação do pedido no ML);
 * 3. `darChegadaPeloPedido`: Pendente de chegada → Aguardando conferência, evento `recebida` com `retiradaFull`.
 * Sem id externo e com o pedido em `pedidos_externos`, a reclamação que a sincronização trouxer depois se liga a ela
 * (`manualDoPedido`) em vez de criar outra.
 */
export async function criarPeloPedidoMLEDarChegada(
  db: Db,
  retiradaId: string,
  numeroBruto: string,
  usuario: UsuarioSessao,
  agora: Date = new Date(),
): Promise<ResultadoEtiquetaAmarelaML> {
  exigirOperador(usuario);
  const codigo = normalizarRastreio(numeroBruto);
  if (!codigo) throw new ErroDevolucao('Digite o número do pedido.');
  if (pedidosDoCodigo(codigo).length === 0) throw new ErroDevolucao('O número do pedido tem só algarismos.');
  // A leitura no ML fica fora da transação: a retirada não fica travada esperando a rede.
  const { empresaId } = await travarAberta(db, retiradaId, usuario, false);
  if (!empresaId) return { tipo: 'nao_encontrada', rastreio: codigo };
  const leitura = await lerPedidoNoML(db, empresaId, codigo);
  if (leitura.tipo !== 'achado') return semVendaNoML(db, usuario, empresaId, leitura, codigo);
  const { venda } = leitura;
  const dados = dadosDaDevolucaoDoPedido(venda);
  return db.transaction(async (tx): Promise<ResultadoEtiquetaAmarelaML> => {
    const r = await travarAberta(tx, retiradaId, usuario);
    if (r.empresaId !== empresaId) throw new ErroRetirada('A situação desta retirada mudou agora. Procure o pedido de novo.');
    const local = await procurarPeloPedidoML(tx, codigo, usuario, { ativaId: empresaId });
    if (local.tipo !== 'nao_encontrada') return local;
    let criada: { id: string };
    try {
      criada = await criarDevolucao(tx, dados, {
        origem: 'MANUAL',
        usuario,
        empresaId,
        agora,
        dadosEvento: { pedidoML: { pedido: venda.pedidoId, retiradaFull: r.codigo, situacao: venda.situacao } },
      });
    } catch (erro) {
      // A do mesmo pedido em outra empresa (fora do acesso da pessoa): o código dela não aparece.
      if (erro instanceof ErroDevolucaoDuplicada) throw new ErroRetirada(`Já existe uma devolução do pedido ${codigo} no sistema. Separe o pacote e avise o Gestor.`);
      throw erro;
    }
    return darChegadaPeloPedido(tx, { devolucaoId: criada.id, codigoLido: codigo, retiradaFull: r.codigo, empresaId }, usuario, agora);
  });
}

/**
 * (extra, emenda E27) "Dar chegada nesta devolução": registra a chegada da devolução escolhida como no Receber pacote
 * (Pendente de chegada ou No CD → Aguardando conferência, com as garantias da E25), e o histórico dela guarda o código
 * da retirada (`retiradaFull`). O produto não entra nos itens da retirada (não é estoque). A retirada fica travada na
 * transação e precisa estar Aberta.
 */
export async function darChegadaPelaEtiquetaAmarela(
  db: Db,
  retiradaId: string,
  p: { devolucaoId: string; codigoLido: string },
  usuario: UsuarioSessao,
  agora: Date = new Date(),
): Promise<ResultadoRecebimento> {
  exigirOperador(usuario);
  return db.transaction(async (tx) => {
    const { codigo, empresaId } = await travarAberta(tx, retiradaId, usuario);
    return darChegadaPeloPedido(tx, { ...p, retiradaFull: codigo, ...(empresaId ? { empresaId } : {}) }, usuario, agora);
  });
}

/**
 * Abre uma retirada para a etiqueta lida. Se a mesma etiqueta já tem uma retirada Aberta (toque duplo, o botão do
 * Recebimento e o atalho), devolve essa em vez de criar outra.
 */
export async function criarRetirada(
  db: Db,
  codigoEtiquetaBruto: string,
  usuario: UsuarioSessao,
  /** (extra, E34) A empresa dona da retirada, conferida por quem chama. */
  empresaId: string,
  agora: Date = new Date(),
): Promise<{ id: string; codigo: string; nova: boolean }> {
  exigirOperador(usuario);
  const etiqueta = etiquetaOuErro(codigoEtiquetaBruto);
  return db.transaction(async (tx) => {
    // (extra, E35, D18) A empresa do formulário tem de ser do acesso da pessoa e receber registro novo.
    await exigirAcessoEmpresa(tx, usuario, empresaId, { escrita: true });
    // Espaço 3 das travas por texto (1 = rastreio do Recebimento, 2 = gestão de usuários).
    await tx.execute(sql`select pg_advisory_xact_lock(3, hashtext(${etiqueta}))`);
    const [aberta] = await tx
      .select({ id: retiradasFull.id, codigo: retiradasFull.codigo })
      .from(retiradasFull)
      // (extra, E29) A Aberta apagada com a mesma etiqueta não é reaproveitada: nasce outra.
      // (extra, E34) Só a da mesma empresa: a etiqueta aberta em outra empresa não é reaproveitada.
      .where(and(eq(retiradasFull.codigoEtiqueta, etiqueta), eq(retiradasFull.situacao, 'ABERTA'), eq(retiradasFull.empresaId, empresaId), retiradaVisivel))
      .orderBy(desc(retiradasFull.numero))
      .limit(1);
    if (aberta) return { ...aberta, nova: false };
    const [criada] = await tx
      .insert(retiradasFull)
      // (extra, E35) Sempre o valor explícito da chave (o default do banco é 2 desde a 0027): sem a chave, nasce no fluxo antigo.
      .values({ codigoEtiqueta: etiqueta, recebidaPor: usuario.id, recebidaEm: agora, criadoEm: agora, empresaId, fluxoVersao: FLUXO_DAS_RETIRADAS })
      .returning({ id: retiradasFull.id, codigo: retiradasFull.codigo });
    await registrarEvento(tx, {
      entidade: 'retirada_full',
      entidadeId: criada.id,
      acao: 'retirada_full_criada',
      de: null,
      para: 'ABERTA',
      usuarioId: usuario.id,
      dados: { codigoEtiqueta: etiqueta },
      em: agora,
    });
    return { ...criada, nova: true };
  });
}

export type ResultadoBipe =
  | { tipo: 'somado'; itemId: string }
  | { tipo: 'pedir_descricao'; ean: string }
  /** (extra) O SKU lido casa com mais de um produto: a pessoa escolhe; nada foi registrado. */
  | { tipo: 'escolher'; codigo: string; candidatos: ProdutoCandidato[] };

/**
 * Bipar produto: o EAN do cadastro soma 1 no produto; fora do cadastro, soma no item "sem cadastro" do mesmo EAN ou,
 * na primeira vez, pede uma descrição curta (`descricao` null devolve `pedir_descricao`).
 *
 * (extra) O mesmo campo aceita o EAN ou o SKU (ver `resolverCodigoLido`): tenta o EAN e, só se não achar, procura o SKU no
 * cadastro. O SKU que casa com mais de um produto devolve a lista (`escolher`); a tela repete a leitura com `escolhidoId` e o
 * servidor confere de novo que ele é candidato daquele código. O evento guarda `codigoUsado` ('EAN' ou 'SKU').
 */
export async function biparProduto(
  db: Db,
  retiradaId: string,
  eanBruto: string,
  descricao: string | null,
  usuario: UsuarioSessao,
  escolhidoId?: string,
): Promise<ResultadoBipe> {
  exigirOperador(usuario);
  const ean = normalizarEan(eanBruto);
  if (ean.length === 0 || ean.length > TAMANHO_EAN) throw new ErroRetirada('Leia ou digite o código de barras (até 50 caracteres).');
  return db.transaction(async (tx) => {
    await travarAberta(tx, retiradaId, usuario);
    // Pelo EAN sem zeros à esquerda (como na conferência); o primeiro achado, em ordem fixa, vence. Só sem achar por EAN, pelo SKU.
    const lido = await resolverCodigoLido(tx, eanBruto, { tipo: 'catalogo' }, escolhidoId);
    if (lido.tipo === 'escolha_invalida') throw new ErroRetirada('Escolha um dos produtos da lista.');
    // (extra) Só é EAN o texto que é só dígitos: o que não é nem EAN nem SKU de ninguém (um SKU digitado errado) não vira item.
    if (lido.tipo === 'nao_achou' && !pareceEan(ean)) throw new ErroRetirada(MENSAGEM_CODIGO_DESCONHECIDO);
    if (lido.tipo === 'varios') return { tipo: 'escolher', codigo: eanBruto.trim().toUpperCase(), candidatos: lido.candidatos };
    const produto = lido.tipo === 'achou' ? lido.produto : null;
    const codigoUsado = lido.tipo === 'achou' ? lido.codigoUsado : 'EAN';
    // Com o SKU, o que foi lido é o SKU (não é um EAN): o item do produto não guarda "EAN lido" e o evento guarda o código.
    const codigoDoEvento = codigoUsado === 'SKU' ? { codigoUsado, codigo: eanBruto.trim().toUpperCase() } : { codigoUsado };
    const itens = await tx
      .select({
        id: itensRetiradaFull.id,
        produtoId: itensRetiradaFull.produtoId,
        eanLido: itensRetiradaFull.eanLido,
        quantidade: itensRetiradaFull.quantidade,
        destino: itensRetiradaFull.destino,
      })
      .from(itensRetiradaFull)
      .where(eq(itensRetiradaFull.retiradaId, retiradaId))
      .orderBy(asc(itensRetiradaFull.criadoEm), asc(itensRetiradaFull.id));
    const decisao = decidirLeitura(itens, ean, produto?.id ?? null);
    if (decisao.tipo === 'somar') {
      const atual = itens.find((i) => i.id === decisao.itemId)!;
      await mudarQuantidade(tx, retiradaId, decisao.itemId, atual.quantidade, novaQuantidade(atual.quantidade, 1), usuario, codigoDoEvento);
      return { tipo: 'somado', itemId: decisao.itemId };
    }
    let texto: string | null = null;
    if (decisao.tipo === 'pedir_descricao') {
      if (descricao === null) return { tipo: 'pedir_descricao', ean };
      texto = validarDescricao(descricao);
      if (!texto) throw new ErroRetirada('Escreva uma descrição curta do produto (até 120 caracteres).');
    }
    const [novo] = await tx
      .insert(itensRetiradaFull)
      .values({ retiradaId, produtoId: decisao.tipo === 'novo_produto' ? decisao.produtoId : null, eanLido: codigoUsado === 'SKU' ? null : ean, descricao: texto, quantidade: 1 })
      .returning({ id: itensRetiradaFull.id });
    await registrarEvento(tx, {
      entidade: 'retirada_full',
      entidadeId: retiradaId,
      acao: 'retirada_full_item_incluido',
      usuarioId: usuario.id,
      dados: {
        itemId: novo.id,
        produtoId: decisao.tipo === 'novo_produto' ? decisao.produtoId : null,
        ean: codigoUsado === 'SKU' ? null : ean,
        descricao: texto,
        ...codigoDoEvento,
      },
    });
    return { tipo: 'somado', itemId: novo.id };
  });
}

async function mudarQuantidade(
  tx: DbOuTx,
  retiradaId: string,
  itemId: string,
  de: number,
  para: number,
  usuario: UsuarioSessao,
  /** (extra) Só quando a soma vem de uma leitura (bipar): qual código foi usado. */
  leitura?: { codigoUsado: 'EAN' | 'SKU'; codigo?: string },
): Promise<void> {
  if (de === para) return;
  await tx.update(itensRetiradaFull).set({ quantidade: para }).where(eq(itensRetiradaFull.id, itemId));
  await registrarEvento(tx, {
    entidade: 'retirada_full',
    entidadeId: retiradaId,
    acao: 'retirada_full_quantidade_alterada',
    de: String(de),
    para: String(para),
    usuarioId: usuario.id,
    dados: { itemId, ...(leitura ?? {}) },
  });
}

async function itemDaRetirada(tx: DbOuTx, retiradaId: string, itemId: string) {
  if (!ehUuid(itemId)) throw new ErroRetirada('Item não encontrado nesta retirada.');
  const [item] = await tx
    .select({ id: itensRetiradaFull.id, quantidade: itensRetiradaFull.quantidade })
    .from(itensRetiradaFull)
    .where(and(eq(itensRetiradaFull.id, itemId), eq(itensRetiradaFull.retiradaId, retiradaId)));
  if (!item) throw new ErroRetirada('Item não encontrado nesta retirada.');
  return item;
}

/**
 * (extra, E30) O Operador decide para onde vai o item: Estoque Bom ou Estoque Problema (com motivo e observação). Grava ao
 * escolher; o histórico guarda quem decidiu e quando quando o destino ou o motivo muda. Só na retirada Aberta.
 */
export async function decidirDestinoItem(
  db: Db,
  retiradaId: string,
  itemId: string,
  escolha: { destino: unknown; motivo?: unknown; observacao?: unknown },
  usuario: UsuarioSessao,
  agora: Date = new Date(),
): Promise<void> {
  exigirOperador(usuario);
  const decisao = validarDecisaoItem(escolha);
  if ('erro' in decisao) throw new ErroRetirada(decisao.erro);
  await db.transaction(async (tx) => {
    // (extra, E35) No fluxo novo quem decide é o Gestor (D5).
    exigirFluxo(await travarAberta(tx, retiradaId, usuario), FLUXO_RETIRADA_ANTIGO);
    if (!ehUuid(itemId)) throw new ErroRetirada('Item não encontrado nesta retirada.');
    const [item] = await tx
      .select({ destino: itensRetiradaFull.destino, motivo: itensRetiradaFull.motivo, observacao: itensRetiradaFull.observacao })
      .from(itensRetiradaFull)
      .where(and(eq(itensRetiradaFull.id, itemId), eq(itensRetiradaFull.retiradaId, retiradaId)))
      .for('update');
    if (!item) throw new ErroRetirada('Item não encontrado nesta retirada.');
    if (item.destino === decisao.destino && item.motivo === decisao.motivo && item.observacao === decisao.observacao) return;
    await tx
      .update(itensRetiradaFull)
      .set({ destino: decisao.destino, motivo: decisao.motivo, observacao: decisao.observacao })
      .where(eq(itensRetiradaFull.id, itemId));
    // A observação sozinha não vira evento (seria um evento por letra salva); o destino e o motivo, sim.
    if (item.destino === decisao.destino && item.motivo === decisao.motivo) return;
    await registrarEvento(tx, {
      entidade: 'retirada_full',
      entidadeId: retiradaId,
      acao: 'retirada_full_destino_decidido',
      de: item.destino ? ROTULO_DESTINO[item.destino] : null,
      para: ROTULO_DESTINO[decisao.destino],
      usuarioId: usuario.id,
      em: agora,
      dados: { itemId, antes: { destino: item.destino, motivo: item.motivo }, depois: { destino: decisao.destino, motivo: decisao.motivo, observacao: decisao.observacao } },
    });
  });
}

/** O mesmo produto na retirada: o do cadastro, ou o "sem cadastro" com o mesmo EAN. */
function mesmoProduto(a: { produtoId: string | null; eanLido: string | null }, b: { produtoId: string | null; eanLido: string | null }): boolean {
  return a.produtoId !== null ? a.produtoId === b.produtoId : b.produtoId === null && a.eanLido === b.eanLido;
}

/**
 * (extra, E30) Dividir o item: de um item com 2 ou mais unidades sai uma 2ª linha do mesmo produto (mesmo EAN e
 * descrição), com a quantidade pedida, Estoque Problema, motivo e observação. A original perde essas unidades e fica com o
 * destino que tinha. A soma das quantidades não muda. Uma transação, com a retirada travada (some junto de concluir).
 * A foto do item fica na original; a nova linha tem a sua, opcional.
 */
export async function dividirItem(
  db: Db,
  retiradaId: string,
  itemId: string,
  p: { quantidade: unknown; motivo: unknown; observacao?: unknown },
  usuario: UsuarioSessao,
  agora: Date = new Date(),
): Promise<{ novoItemId: string }> {
  exigirOperador(usuario);
  const decisao = validarDecisaoItem({ destino: 'PROBLEMA', motivo: p.motivo, observacao: p.observacao });
  if ('erro' in decisao) throw new ErroRetirada(decisao.erro);
  return db.transaction(async (tx) => {
    // (extra, E35) No fluxo novo, "Separar unidades" (`separarItem`): a linha nova nasce sem destino.
    exigirFluxo(await travarAberta(tx, retiradaId, usuario), FLUXO_RETIRADA_ANTIGO);
    if (!ehUuid(itemId)) throw new ErroRetirada('Item não encontrado nesta retirada.');
    const [item] = await tx
      .select()
      .from(itensRetiradaFull)
      .where(and(eq(itensRetiradaFull.id, itemId), eq(itensRetiradaFull.retiradaId, retiradaId)))
      .for('update');
    if (!item) throw new ErroRetirada('Item não encontrado nesta retirada.');
    const q = validarDivisao(item.quantidade, p.quantidade);
    if (typeof q !== 'number') throw new ErroRetirada(q.erro);
    await tx.update(itensRetiradaFull).set({ quantidade: item.quantidade - q }).where(eq(itensRetiradaFull.id, item.id));
    const [novo] = await tx
      .insert(itensRetiradaFull)
      .values({
        retiradaId,
        produtoId: item.produtoId,
        eanLido: item.eanLido,
        descricao: item.descricao,
        quantidade: q,
        destino: 'PROBLEMA',
        motivo: decisao.motivo,
        observacao: decisao.observacao,
      })
      .returning({ id: itensRetiradaFull.id });
    await registrarEvento(tx, {
      entidade: 'retirada_full',
      entidadeId: retiradaId,
      acao: 'retirada_full_item_dividido',
      usuarioId: usuario.id,
      em: agora,
      dados: {
        itemId: item.id,
        novoItemId: novo.id,
        antes: { quantidade: item.quantidade, destino: item.destino },
        depois: { quantidade: item.quantidade - q, destino: item.destino },
        novaLinha: { quantidade: q, destino: 'PROBLEMA', motivo: decisao.motivo, observacao: decisao.observacao },
      },
    });
    return { novoItemId: novo.id };
  });
}

/**
 * (extra, E30) Desfaz a divisão: junta esta linha na outra linha do mesmo produto (a mais antiga), somando as
 * quantidades (até 9999). A foto da linha que sai passa para a que fica se esta não tiver foto; se tiver, a da linha que sai
 * é apagada (nunca se perde a única foto). Se o destino, o motivo ou a observação eram diferentes, a linha que fica volta a
 * "não decidido" (sem motivo, observação nem data da planilha) e o Operador decide de novo; se eram iguais, fica como estava.
 */
export async function juntarItem(db: Db, retiradaId: string, itemId: string, usuario: UsuarioSessao, agora: Date = new Date()): Promise<void> {
  exigirOperador(usuario);
  const arquivos = await db.transaction(async (tx) => {
    const r = await travarAberta(tx, retiradaId, usuario);
    if (!ehUuid(itemId)) throw new ErroRetirada('Item não encontrado nesta retirada.');
    const linhas = await tx
      .select()
      .from(itensRetiradaFull)
      .where(eq(itensRetiradaFull.retiradaId, retiradaId))
      .orderBy(asc(itensRetiradaFull.criadoEm), asc(itensRetiradaFull.id))
      .for('update');
    const saindo = linhas.find((l) => l.id === itemId);
    if (!saindo) throw new ErroRetirada('Item não encontrado nesta retirada.');
    const ficando = linhas.find((l) => l.id !== saindo.id && mesmoProduto(l, saindo));
    if (!ficando) throw new ErroRetirada('Não há outra linha deste produto para juntar.');
    const soma = ficando.quantidade + saindo.quantidade;
    if (soma > QUANTIDADE_MAXIMA) throw new ErroRetirada(`A soma passaria de ${QUANTIDADE_MAXIMA} unidades.`);
    const igual = ficando.destino === saindo.destino && ficando.motivo === saindo.motivo && ficando.observacao === saindo.observacao;
    const fotos =
      r.fluxoVersao === FLUXO_RETIRADA_E35 ? await juntarFotosPorTipo(tx, ficando.id, saindo.id) : await juntarFotoDoItem(tx, ficando.id, saindo.id);
    await tx.delete(itensRetiradaFull).where(eq(itensRetiradaFull.id, saindo.id));
    await tx
      .update(itensRetiradaFull)
      .set({
        quantidade: soma,
        ...(igual ? {} : { destino: null, motivo: null, observacao: null, entrouNaPlanilhaEm: null }),
        // (extra, E35, §3.3) Só fica "Sem defeito" se as duas linhas eram.
        semDefeito: ficando.semDefeito && saindo.semDefeito,
        // (extra, 14/12) O pedido da etiqueta amarela não se perde: fica o da linha que fica, senão o da que sai.
        pedidoMl: ficando.pedidoMl ?? saindo.pedidoMl,
      })
      .where(eq(itensRetiradaFull.id, ficando.id));
    await registrarEvento(tx, {
      entidade: 'retirada_full',
      entidadeId: retiradaId,
      acao: 'retirada_full_itens_juntados',
      usuarioId: usuario.id,
      em: agora,
      dados: {
        itemId: ficando.id,
        removidoId: saindo.id,
        antes: { quantidade: ficando.quantidade, destino: ficando.destino, removida: { quantidade: saindo.quantidade, destino: saindo.destino, motivo: saindo.motivo } },
        depois: { quantidade: soma, destino: igual ? ficando.destino : null },
      },
    });
    return fotos;
  });
  await apagarArquivos(arquivos);
}

type ArquivoDaFoto = { caminho: string | null; provedor: string | null; temporario: string | null };

async function apagarArquivos(arquivos: ArquivoDaFoto[]): Promise<void> {
  for (const a of arquivos) {
    if (a.caminho && a.provedor) await armazenamentoDoProvedor(a.provedor).apagar(a.caminho).catch(() => undefined);
    if (a.temporario) await apagarTemporario(a.temporario);
  }
}

/**
 * (extra, E30) Fluxo antigo: a foto da linha que sai passa para a que fica se esta não tiver foto; se tiver, as da linha que sai
 * são apagadas com ela (cascata). Devolve os arquivos a apagar depois da transação.
 */
async function juntarFotoDoItem(tx: DbOuTx, ficandoId: string, saindoId: string): Promise<ArquivoDaFoto[]> {
  const [fotoDaQueFica] = await tx.select({ id: evidencias.id }).from(evidencias).where(eq(evidencias.itemRetiradaId, ficandoId)).limit(1);
  if (!fotoDaQueFica) {
    await tx.update(evidencias).set({ itemRetiradaId: ficandoId }).where(eq(evidencias.itemRetiradaId, saindoId));
    return [];
  }
  return tx
    .select({ caminho: evidencias.caminho, provedor: evidencias.provedor, temporario: evidencias.caminhoTemporario })
    .from(evidencias)
    .where(eq(evidencias.itemRetiradaId, saindoId));
}

/**
 * (extra, E35) As fotos do item no fluxo novo (as 12) e a foto opcional do fluxo antigo (que uma retirada reaberta pode ter).
 * (extra, 11/12) E o Vídeo de Prova do item: segue a mesma regra (um por item), sem sumir em cascata com a linha que sai.
 */
const FOTOS_DO_ITEM_JUNTAVEIS: readonly TipoEvidencia[] = [...FOTOS_DO_PACOTE_V2, 'FOTO_3_PRODUTO', 'VIDEO_PROVA'];

/**
 * (extra, E35, §3.3) Fluxo novo: para cada tipo de foto, a da linha que fica vence; a que falta é movida da linha que sai; as
 * repetidas da que sai são apagadas (linha agora; arquivo depois da transação). Nunca se perde a única foto de um tipo.
 */
async function juntarFotosPorTipo(tx: DbOuTx, ficandoId: string, saindoId: string): Promise<ArquivoDaFoto[]> {
  const fotos = await tx
    .select({
      id: evidencias.id,
      itemId: evidencias.itemRetiradaId,
      tipo: evidencias.tipo,
      caminho: evidencias.caminho,
      provedor: evidencias.provedor,
      temporario: evidencias.caminhoTemporario,
      situacao: evidencias.situacaoProcessamento,
    })
    .from(evidencias)
    .where(and(inArray(evidencias.itemRetiradaId, [ficandoId, saindoId]), inArray(evidencias.tipo, [...FOTOS_DO_ITEM_JUNTAVEIS])));
  // (revisão da integração) Só a foto que vale (nem falhou nem foi apagada) vence: a boa da linha que sai não se perde por
  // causa de uma que falhou na linha que fica (essa sai, e a boa é movida; uma por tipo e item, índice único).
  const vale = (f: (typeof fotos)[number]) => f.situacao !== 'FALHOU' && f.situacao !== 'APAGADA';
  const daQueFica = new Map(fotos.filter((f) => f.itemId === ficandoId).map((f) => [f.tipo, f]));
  const apagar: typeof fotos = [];
  const mover: typeof fotos = [];
  for (const f of fotos.filter((x) => x.itemId === saindoId)) {
    const ficando = daQueFica.get(f.tipo);
    if (!ficando) mover.push(f);
    else if (vale(ficando) || !vale(f)) apagar.push(f);
    else {
      apagar.push(ficando);
      mover.push(f);
    }
  }
  if (apagar.length > 0)
    await tx.delete(evidencias).where(
      inArray(
        evidencias.id,
        apagar.map((f) => f.id),
      ),
    );
  if (mover.length > 0)
    await tx
      .update(evidencias)
      .set({ itemRetiradaId: ficandoId })
      .where(
        inArray(
          evidencias.id,
          mover.map((f) => f.id),
        ),
      );
  return apagar.map((f) => ({ caminho: f.caminho, provedor: f.provedor, temporario: f.temporario }));
}

/** "−" e "+" do item: a quantidade fica entre 1 e 9999 (para tirar o item, "Remover"). */
export async function alterarQuantidade(db: Db, retiradaId: string, itemId: string, delta: 1 | -1, usuario: UsuarioSessao): Promise<void> {
  exigirOperador(usuario);
  await db.transaction(async (tx) => {
    await travarAberta(tx, retiradaId, usuario);
    const item = await itemDaRetirada(tx, retiradaId, itemId);
    await mudarQuantidade(tx, retiradaId, itemId, item.quantidade, novaQuantidade(item.quantidade, delta), usuario);
  });
}

/** Tira o item; a foto dele sai junto (linha em cascata, arquivo apagado depois da transação). */
export async function removerItem(db: Db, retiradaId: string, itemId: string, usuario: UsuarioSessao): Promise<void> {
  exigirOperador(usuario);
  const arquivos = await db.transaction(async (tx) => {
    await travarAberta(tx, retiradaId, usuario);
    const item = await itemDaRetirada(tx, retiradaId, itemId);
    const fotos = await tx
      .select({ caminho: evidencias.caminho, provedor: evidencias.provedor, temporario: evidencias.caminhoTemporario })
      .from(evidencias)
      .where(eq(evidencias.itemRetiradaId, itemId));
    await tx.delete(itensRetiradaFull).where(eq(itensRetiradaFull.id, itemId));
    await registrarEvento(tx, {
      entidade: 'retirada_full',
      entidadeId: retiradaId,
      acao: 'retirada_full_item_removido',
      usuarioId: usuario.id,
      dados: { itemId, quantidade: item.quantidade },
    });
    return fotos;
  });
  await apagarArquivos(arquivos);
}

/**
 * "Concluir retirada": exige a foto da etiqueta (que não falhou no servidor) e pelo menos 1 item, ou (extra, E27) pelo
 * menos 1 chegada dada pela etiqueta amarela nesta retirada. Depois, só leitura.
 * (extra, E35) Fluxo antigo. No fluxo novo, só a retirada sem item bipado e com chegadas da etiqueta amarela conclui direto
 * (D19: nada a analisar nem a guardar); com item, ela vai ao Gestor ("Enviar para o Gestor analisar").
 */
export async function concluirRetirada(db: Db, retiradaId: string, usuario: UsuarioSessao, agora: Date = new Date()): Promise<void> {
  exigirOperador(usuario);
  exigirTransicaoRetirada({ de: 'ABERTA', para: 'CONFERIDA', ator: usuario.perfil }, 'Seu perfil não pode registrar retiradas do Full.');
  await db.transaction(async (tx) => {
    const r = await travarAberta(tx, retiradaId, usuario);
    const [foto] = await tx
      .select({ id: evidencias.id })
      .from(evidencias)
      .where(
        and(
          eq(evidencias.retiradaId, retiradaId),
          eq(evidencias.tipo, 'FOTO_1_ETIQUETA'),
          sql`${evidencias.itemRetiradaId} is null`,
          ne(evidencias.situacaoProcessamento, 'FALHOU'),
          ne(evidencias.situacaoProcessamento, 'APAGADA'),
        ),
      )
      .limit(1);
    const [{ total }] = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(itensRetiradaFull)
      .where(eq(itensRetiradaFull.retiradaId, retiradaId));
    if (r.fluxoVersao === FLUXO_RETIRADA_E35 && total > 0) throw new ErroRetirada(MENSAGEM_FLUXO_NOVO);
    // (extra, E30) Todo item precisa estar decidido (Bom ou Problema).
    const [{ semDestino }] = await tx
      .select({ semDestino: sql<number>`count(*)::int` })
      .from(itensRetiradaFull)
      .where(and(eq(itensRetiradaFull.retiradaId, retiradaId), sql`${itensRetiradaFull.destino} is null`));
    // A trava da retirada também segura "Dar chegada nesta devolução" (darChegadaPelaEtiquetaAmarela) até aqui.
    const chegadasEtiquetaAmarela = total > 0 ? 0 : await contarChegadasEtiquetaAmarela(tx, r.codigo);
    const faltas = pendenciasParaConcluir({ fotoEtiqueta: Boolean(foto), itens: total, chegadasEtiquetaAmarela, semDestino });
    if (faltas.length > 0) throw new ErroRetirada(faltas.join(' '));
    // (extra, E29, revisão) O item que já estava na planilha Volta ao armazém (retirada reaberta e concluída de novo) mantém a
    // primeira data; o item novo entra com a desta conclusão. (extra, E30) Só o item Bom entra na planilha.
    await finalizarRetirada(tx, { retiradaId, usuario, agora, de: 'ABERTA', evento: { acao: 'retirada_full_concluida' } });
  });
}

/**
 * (extra, E35, §3.3) "Separar unidades" no fluxo novo: de um item com 2 ou mais unidades sai uma 2ª linha do mesmo produto, com a
 * quantidade pedida, SEM destino (o Gestor decide cada linha) e SEM fotos (a linha nova precisa das suas 12). A soma das
 * quantidades não muda. Só na retirada Aberta.
 */
export async function separarItem(
  db: Db,
  retiradaId: string,
  itemId: string,
  p: { quantidade: unknown },
  usuario: UsuarioSessao,
  agora: Date = new Date(),
): Promise<{ novoItemId: string }> {
  exigirOperador(usuario);
  return db.transaction(async (tx) => {
    exigirFluxo(await travarAberta(tx, retiradaId, usuario), FLUXO_RETIRADA_E35);
    if (!ehUuid(itemId)) throw new ErroRetirada('Item não encontrado nesta retirada.');
    const [item] = await tx
      .select()
      .from(itensRetiradaFull)
      .where(and(eq(itensRetiradaFull.id, itemId), eq(itensRetiradaFull.retiradaId, retiradaId)))
      .for('update');
    if (!item) throw new ErroRetirada('Item não encontrado nesta retirada.');
    if (item.quantidade < 2) throw new ErroRetirada('Só dá para separar um item com 2 ou mais unidades.');
    const q = validarDivisao(item.quantidade, p.quantidade);
    if (typeof q !== 'number') throw new ErroRetirada(`Diga quantas unidades vão para a linha nova: de 1 até ${item.quantidade - 1}.`);
    await tx
      .update(itensRetiradaFull)
      .set({ quantidade: item.quantidade - q })
      .where(eq(itensRetiradaFull.id, item.id));
    const [novo] = await tx
      .insert(itensRetiradaFull)
      .values({ retiradaId, produtoId: item.produtoId, eanLido: item.eanLido, descricao: item.descricao, quantidade: q })
      .returning({ id: itensRetiradaFull.id });
    await registrarEvento(tx, {
      entidade: 'retirada_full',
      entidadeId: retiradaId,
      acao: 'retirada_full_item_dividido',
      usuarioId: usuario.id,
      em: agora,
      dados: {
        itemId: item.id,
        novoItemId: novo.id,
        antes: { quantidade: item.quantidade, destino: item.destino },
        depois: { quantidade: item.quantidade - q, destino: item.destino },
        novaLinha: { quantidade: q, destino: null, motivo: null, observacao: null },
      },
    });
    return { novoItemId: novo.id };
  });
}

/**
 * (extra, E35, §3.1) "Sem defeito" do item (fluxo novo, retirada Aberta): dispensa a foto do Defeito daquele item. Fica gravado
 * (`itens_retirada_full.sem_defeito`) para sobreviver a recarregar e para o Gestor ver. O item que já tem a foto do Defeito
 * não é marcado (a foto tirada depois desmarca, `aoMudarRetirada`).
 */
export async function marcarSemDefeito(db: Db, p: { retiradaId: string; itemId: string; semDefeito: boolean }, usuario: UsuarioSessao): Promise<void> {
  exigirOperador(usuario);
  await db.transaction(async (tx) => {
    exigirFluxo(await travarAberta(tx, p.retiradaId, usuario), FLUXO_RETIRADA_E35);
    await itemDaRetirada(tx, p.retiradaId, p.itemId);
    if (p.semDefeito) {
      const [defeito] = await tx
        .select({ id: evidencias.id })
        .from(evidencias)
        .where(
          and(
            eq(evidencias.itemRetiradaId, p.itemId),
            eq(evidencias.tipo, 'PROD_DEFEITO'),
            ne(evidencias.situacaoProcessamento, 'FALHOU'),
            ne(evidencias.situacaoProcessamento, 'APAGADA'),
          ),
        )
        .limit(1);
      if (defeito) throw new ErroRetirada('Este item já tem a foto do Defeito.');
    }
    await tx
      .update(itensRetiradaFull)
      .set({ semDefeito: p.semDefeito === true })
      .where(eq(itensRetiradaFull.id, p.itemId));
  });
}

/**
 * (extra, 14/12) O pedido da etiqueta amarela informado para um item: vazio (ou null) = tirar o pedido; o número do QR (o
 * triage) e qualquer outro texto são recusados com a mesma explicação da empresa pelo pedido. Também usado pelo Gestor
 * (`pedido-gestor.ts`).
 */
export function lerPedidoInformado(informado: string | null): string | null {
  const bruto = (informado ?? '').trim();
  if (bruto === '') return null;
  const lido = reconhecerPedidoDaEtiqueta(bruto);
  if (lido.tipo === 'vazio') throw new ErroRetirada(MENSAGEM_PEDIDO_VAZIO);
  if (lido.tipo === 'nao_e_pedido') throw new ErroRetirada(MENSAGEM_NAO_E_PEDIDO);
  return lido.pedido;
}

/**
 * (extra, 14/12) Grava o pedido do item (a retirada já travada e conferida por quem chama). Muda só se for diferente; o
 * histórico guarda o antes e o depois (`retirada_full_pedido_ml_alterado`), com quem mudou. Devolve se mudou.
 */
export async function gravarPedidoDoItem(
  tx: DbOuTx,
  p: { retiradaId: string; itemId: string; pedido: string | null },
  usuario: UsuarioSessao,
  agora: Date,
  extra: Record<string, unknown> = {},
): Promise<boolean> {
  await itemDaRetirada(tx, p.retiradaId, p.itemId);
  const [atual] = await tx.select({ pedidoMl: itensRetiradaFull.pedidoMl }).from(itensRetiradaFull).where(eq(itensRetiradaFull.id, p.itemId));
  const antes = atual?.pedidoMl ?? null;
  if (antes === p.pedido) return false;
  await tx.update(itensRetiradaFull).set({ pedidoMl: p.pedido }).where(eq(itensRetiradaFull.id, p.itemId));
  await registrarEvento(tx, {
    entidade: 'retirada_full',
    entidadeId: p.retiradaId,
    acao: 'retirada_full_pedido_ml_alterado',
    de: antes,
    para: p.pedido,
    usuarioId: usuario.id,
    em: agora,
    dados: { itemId: p.itemId, antes, depois: p.pedido, ...extra },
  });
  return true;
}

/**
 * (extra, 14/12) "Pedido da etiqueta amarela" do item pelo Operador (fluxo novo, retirada Aberta): o ID do pedido do ML impresso
 * na etiqueta amarela do produto (2000 + 12 dígitos), para mostrar o que o cliente reclamou. `pedido` null (ou vazio) tira o
 * pedido. Depois da Aberta, só o Gestor muda (`corrigirPedidoDoItem`). Devolve se mudou.
 */
export async function informarPedidoDoItem(
  db: Db,
  p: { retiradaId: string; itemId: string; pedido: string | null },
  usuario: UsuarioSessao,
  agora: Date = new Date(),
): Promise<boolean> {
  exigirOperador(usuario);
  const pedido = lerPedidoInformado(p.pedido);
  return db.transaction(async (tx) => {
    exigirFluxo(await travarAberta(tx, p.retiradaId, usuario), FLUXO_RETIRADA_E35);
    return gravarPedidoDoItem(tx, { retiradaId: p.retiradaId, itemId: p.itemId, pedido }, usuario, agora);
  });
}

/** (extra, E35) Os itens marcados "Sem defeito" (a tela do fluxo novo recebe junto com os itens). */
export async function itensSemDefeito(db: DbOuTx, retiradaId: string): Promise<string[]> {
  const linhas = await db
    .select({ id: itensRetiradaFull.id })
    .from(itensRetiradaFull)
    .where(and(eq(itensRetiradaFull.retiradaId, retiradaId), eq(itensRetiradaFull.semDefeito, true)));
  return linhas.map((l) => l.id);
}

/** (extra, E35) O processo do fluxo novo da retirada, para a tela do Operador (a página já conferiu o acesso). */
export type ProcessoRetirada = {
  fluxoVersao: number;
  empresaId: string | null;
  dadosVersao: number;
  decisaoVersao: number;
  enviadaAnaliseEm: Date | null;
  analisadaEm: Date | null;
  analisadaPorNome: string | null;
  analiseObservacao: string | null;
  editadaAposDecisaoEm: Date | null;
  guardadaEm: Date | null;
  guardadaPorNome: string | null;
  correcaoPedidaMotivo: string | null;
  semDefeito: string[];
};

export async function processoDaRetirada(db: DbOuTx, usuario: UsuarioSessao, retiradaId: string): Promise<ProcessoRetirada | null> {
  if (!ehUuid(retiradaId)) return null;
  try {
    await exigirAcessoRetirada(db, usuario, retiradaId);
  } catch (erro) {
    if (erro instanceof ErroEmpresa) return null;
    throw erro;
  }
  const analista = alias(usuarios, 'analista');
  const guardador = alias(usuarios, 'guardador');
  const [r] = await db
    .select({
      fluxoVersao: retiradasFull.fluxoVersao,
      empresaId: retiradasFull.empresaId,
      dadosVersao: retiradasFull.dadosVersao,
      decisaoVersao: retiradasFull.decisaoVersao,
      enviadaAnaliseEm: retiradasFull.enviadaAnaliseEm,
      analisadaEm: retiradasFull.analisadaEm,
      analisadaPorNome: analista.nome,
      analiseObservacao: retiradasFull.analiseObservacao,
      editadaAposDecisaoEm: retiradasFull.editadaAposDecisaoEm,
      guardadaEm: retiradasFull.guardadaEm,
      guardadaPorNome: guardador.nome,
      correcaoPedidaMotivo: retiradasFull.correcaoPedidaMotivo,
    })
    .from(retiradasFull)
    .leftJoin(analista, eq(analista.id, retiradasFull.analisadaPor))
    .leftJoin(guardador, eq(guardador.id, retiradasFull.guardadaPor))
    .where(eq(retiradasFull.id, retiradaId));
  if (!r) return null;
  return { ...r, semDefeito: await itensSemDefeito(db, retiradaId) };
}

/** Para a recepção das fotos (src/modules/midia/recepcao.ts): a retirada existe, está Aberta e o item é dela. */
export async function situacaoParaEnvio(
  db: DbOuTx,
  retiradaId: string,
  itemId: string | null,
): Promise<{ existe: boolean; aberta: boolean; itemDaRetirada: boolean }> {
  const [r] = await db
    .select({ situacao: retiradasFull.situacao })
    .from(retiradasFull)
    .where(and(eq(retiradasFull.id, retiradaId), retiradaVisivel));
  if (!r) return { existe: false, aberta: false, itemDaRetirada: false };
  const itens = itemId
    ? await db
        .select({ id: itensRetiradaFull.id })
        .from(itensRetiradaFull)
        .where(and(eq(itensRetiradaFull.id, itemId), eq(itensRetiradaFull.retiradaId, retiradaId)))
    : [];
  return { existe: true, aberta: r.situacao === 'ABERTA', itemDaRetirada: itens.length > 0 };
}
