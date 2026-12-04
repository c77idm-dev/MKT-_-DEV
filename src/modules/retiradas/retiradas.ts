import { and, asc, desc, eq, ne, sql } from 'drizzle-orm';
import type { Db, DbOuTx } from '@/db/client';
import { evidencias, itensRetiradaFull, produtos, retiradasFull } from '@/db/schema';
import { ehUuid } from '@/lib/uuid';
import { pode } from '@/modules/auth/permissoes';
import { retiradaVisivel } from '@/modules/apagadas/filtro';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { ROTULO_DESTINO } from '@/modules/devolucoes/dominio';
import { codigoInterno, MENSAGEM_CODIGO_INTERNO } from '@/modules/devolucoes/codigo-interno';
import { darChegadaPeloPedido, procurarPeloPedidoML, type ResultadoRecebimento } from '@/modules/devolucoes/recebimento';
import { registrarEvento } from '@/modules/historico/eventos';
import { armazenamentoDoProvedor } from '@/modules/midia/armazenamento';
import { apagarTemporario } from '@/modules/midia/temporarios';
import {
  decidirLeitura,
  FLUXO_DAS_RETIRADAS,
  normalizarEan,
  novaQuantidade,
  QUANTIDADE_MAXIMA,
  pendenciasParaConcluir,
  TAMANHO_EAN,
  TAMANHO_ETIQUETA,
  validarDecisaoItem,
  validarDivisao,
  validarDescricao,
} from './dominio';
import { contarChegadasEtiquetaAmarela } from './consultas';
import { ErroRetirada } from './erros';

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

/**
 * Trava a retirada até o fim da transação e exige que ainda esteja Aberta. Devolve o código (RF-…).
 * (extra, E29) A apagada não é achada: nada se grava nela.
 */
async function travarAberta(tx: DbOuTx, retiradaId: string, travar = true): Promise<string> {
  return (await travarAbertaComEmpresa(tx, retiradaId, travar)).codigo;
}

/** (extra, E34) O mesmo, com a empresa da retirada (a etiqueta amarela procura a devolução nela). */
async function travarAbertaComEmpresa(tx: DbOuTx, retiradaId: string, travar = true): Promise<{ codigo: string; empresaId: string | null }> {
  if (!ehUuid(retiradaId)) throw new ErroRetirada('Retirada não encontrada.');
  const consulta = tx
    .select({ situacao: retiradasFull.situacao, codigo: retiradasFull.codigo, empresaId: retiradasFull.empresaId })
    .from(retiradasFull)
    .where(and(eq(retiradasFull.id, retiradaId), retiradaVisivel));
  const [r] = travar ? await consulta.for('update') : await consulta;
  if (!r) throw new ErroRetirada('Retirada não encontrada.');
  if (r.situacao !== 'ABERTA') throw new ErroRetirada('Esta retirada já foi conferida.');
  return { codigo: r.codigo, empresaId: r.empresaId };
}

/**
 * (extra, emenda E27) Etiqueta amarela: no meio da retirada vem um pacote com a etiqueta amarela do ML, que é devolução,
 * não estoque. A pessoa digita o número do pedido impresso nela; a busca é a mesma do Recebimento pelo pedido (regra 2
 * da E25, só nas devoluções do ML) e nada é registrado.
 */
export async function procurarPelaEtiquetaAmarela(db: DbOuTx, retiradaId: string, numeroBruto: string, usuario: UsuarioSessao): Promise<ResultadoRecebimento> {
  exigirOperador(usuario);
  const { empresaId } = await travarAbertaComEmpresa(db, retiradaId, false);
  // (extra, E34) A devolução da etiqueta amarela é procurada na empresa da retirada (e no balde dos dados antigos).
  return procurarPeloPedidoML(db, numeroBruto, usuario, empresaId ? { ativaId: empresaId } : undefined);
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
    const { codigo, empresaId } = await travarAbertaComEmpresa(tx, retiradaId);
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

export type ResultadoBipe = { tipo: 'somado'; itemId: string } | { tipo: 'pedir_descricao'; ean: string };

/**
 * Bipar produto: o EAN do cadastro soma 1 no produto; fora do cadastro, soma no item "sem cadastro" do mesmo EAN ou,
 * na primeira vez, pede uma descrição curta (`descricao` null devolve `pedir_descricao`).
 */
export async function biparProduto(
  db: Db,
  retiradaId: string,
  eanBruto: string,
  descricao: string | null,
  usuario: UsuarioSessao,
): Promise<ResultadoBipe> {
  exigirOperador(usuario);
  const ean = normalizarEan(eanBruto);
  if (ean.length === 0 || ean.length > TAMANHO_EAN) throw new ErroRetirada('Leia ou digite o código de barras (até 50 caracteres).');
  return db.transaction(async (tx) => {
    await travarAberta(tx, retiradaId);
    // Pelo EAN sem zeros à esquerda (como na conferência); o primeiro achado, em ordem fixa, vence.
    const [produto] = /^\d+$/.test(ean)
      ? await tx
          .select({ id: produtos.id })
          .from(produtos)
          .where(sql`ltrim(${produtos.ean}, '0') = ltrim(${ean}, '0')`)
          .orderBy(produtos.sku)
          .limit(1)
      : [];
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
      await mudarQuantidade(tx, retiradaId, decisao.itemId, atual.quantidade, novaQuantidade(atual.quantidade, 1), usuario);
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
      .values({ retiradaId, produtoId: decisao.tipo === 'novo_produto' ? decisao.produtoId : null, eanLido: ean, descricao: texto, quantidade: 1 })
      .returning({ id: itensRetiradaFull.id });
    await registrarEvento(tx, {
      entidade: 'retirada_full',
      entidadeId: retiradaId,
      acao: 'retirada_full_item_incluido',
      usuarioId: usuario.id,
      dados: { itemId: novo.id, produtoId: decisao.tipo === 'novo_produto' ? decisao.produtoId : null, ean, descricao: texto },
    });
    return { tipo: 'somado', itemId: novo.id };
  });
}

async function mudarQuantidade(tx: DbOuTx, retiradaId: string, itemId: string, de: number, para: number, usuario: UsuarioSessao): Promise<void> {
  if (de === para) return;
  await tx.update(itensRetiradaFull).set({ quantidade: para }).where(eq(itensRetiradaFull.id, itemId));
  await registrarEvento(tx, {
    entidade: 'retirada_full',
    entidadeId: retiradaId,
    acao: 'retirada_full_quantidade_alterada',
    de: String(de),
    para: String(para),
    usuarioId: usuario.id,
    dados: { itemId },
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
    await travarAberta(tx, retiradaId);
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
    await travarAberta(tx, retiradaId);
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
    await travarAberta(tx, retiradaId);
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
    const [fotoDaQueFica] = await tx.select({ id: evidencias.id }).from(evidencias).where(eq(evidencias.itemRetiradaId, ficando.id)).limit(1);
    let fotos: { caminho: string | null; provedor: string | null; temporario: string | null }[] = [];
    if (fotoDaQueFica) {
      fotos = await tx
        .select({ caminho: evidencias.caminho, provedor: evidencias.provedor, temporario: evidencias.caminhoTemporario })
        .from(evidencias)
        .where(eq(evidencias.itemRetiradaId, saindo.id));
    } else {
      await tx.update(evidencias).set({ itemRetiradaId: ficando.id }).where(eq(evidencias.itemRetiradaId, saindo.id));
    }
    await tx.delete(itensRetiradaFull).where(eq(itensRetiradaFull.id, saindo.id));
    await tx
      .update(itensRetiradaFull)
      .set({ quantidade: soma, ...(igual ? {} : { destino: null, motivo: null, observacao: null, entrouNaPlanilhaEm: null }) })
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
  for (const a of arquivos) {
    if (a.caminho && a.provedor) await armazenamentoDoProvedor(a.provedor).apagar(a.caminho).catch(() => undefined);
    if (a.temporario) await apagarTemporario(a.temporario);
  }
}

/** "−" e "+" do item: a quantidade fica entre 1 e 9999 (para tirar o item, "Remover"). */
export async function alterarQuantidade(db: Db, retiradaId: string, itemId: string, delta: 1 | -1, usuario: UsuarioSessao): Promise<void> {
  exigirOperador(usuario);
  await db.transaction(async (tx) => {
    await travarAberta(tx, retiradaId);
    const item = await itemDaRetirada(tx, retiradaId, itemId);
    await mudarQuantidade(tx, retiradaId, itemId, item.quantidade, novaQuantidade(item.quantidade, delta), usuario);
  });
}

/** Tira o item; a foto dele sai junto (linha em cascata, arquivo apagado depois da transação). */
export async function removerItem(db: Db, retiradaId: string, itemId: string, usuario: UsuarioSessao): Promise<void> {
  exigirOperador(usuario);
  const arquivos = await db.transaction(async (tx) => {
    await travarAberta(tx, retiradaId);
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
  for (const a of arquivos) {
    if (a.caminho && a.provedor) await armazenamentoDoProvedor(a.provedor).apagar(a.caminho).catch(() => undefined);
    if (a.temporario) await apagarTemporario(a.temporario);
  }
}

/**
 * "Concluir retirada": exige a foto da etiqueta (que não falhou no servidor) e pelo menos 1 item, ou (extra, E27) pelo
 * menos 1 chegada dada pela etiqueta amarela nesta retirada. Depois, só leitura.
 */
export async function concluirRetirada(db: Db, retiradaId: string, usuario: UsuarioSessao, agora: Date = new Date()): Promise<void> {
  exigirOperador(usuario);
  await db.transaction(async (tx) => {
    const codigo = await travarAberta(tx, retiradaId);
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
    // (extra, E30) Todo item precisa estar decidido (Bom ou Problema).
    const [{ semDestino }] = await tx
      .select({ semDestino: sql<number>`count(*)::int` })
      .from(itensRetiradaFull)
      .where(and(eq(itensRetiradaFull.retiradaId, retiradaId), sql`${itensRetiradaFull.destino} is null`));
    // A trava da retirada também segura "Dar chegada nesta devolução" (darChegadaPelaEtiquetaAmarela) até aqui.
    const chegadasEtiquetaAmarela = total > 0 ? 0 : await contarChegadasEtiquetaAmarela(tx, codigo);
    const faltas = pendenciasParaConcluir({ fotoEtiqueta: Boolean(foto), itens: total, chegadasEtiquetaAmarela, semDestino });
    if (faltas.length > 0) throw new ErroRetirada(faltas.join(' '));
    // (extra, E29, revisão) O item que já estava na planilha Volta ao armazém (retirada reaberta e concluída de novo) mantém a
    // primeira data; o item novo entra com a desta conclusão.
    // (extra, E30) Só o item Bom entra na planilha; o Problema fica sem data (como na devolução).
    await tx
      .update(itensRetiradaFull)
      .set({ entrouNaPlanilhaEm: sql`coalesce(${itensRetiradaFull.entrouNaPlanilhaEm}, ${agora.toISOString()}::timestamptz)` })
      .where(and(eq(itensRetiradaFull.retiradaId, retiradaId), eq(itensRetiradaFull.destino, 'BOM')));
    // (extra, E30, revisão) O item que deixou de ser Bom (reaberta e mudado para Problema) perde a data: se o Gestor o trocar
    // para Bom depois, ele entra na data da troca, não na da primeira conclusão.
    await tx
      .update(itensRetiradaFull)
      .set({ entrouNaPlanilhaEm: null })
      .where(and(eq(itensRetiradaFull.retiradaId, retiradaId), ne(itensRetiradaFull.destino, 'BOM')));
    await tx.update(retiradasFull).set({ situacao: 'CONFERIDA', concluidaEm: agora }).where(eq(retiradasFull.id, retiradaId));
    await registrarEvento(tx, {
      entidade: 'retirada_full',
      entidadeId: retiradaId,
      acao: 'retirada_full_concluida',
      de: 'ABERTA',
      para: 'CONFERIDA',
      usuarioId: usuario.id,
      em: agora,
    });
  });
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
