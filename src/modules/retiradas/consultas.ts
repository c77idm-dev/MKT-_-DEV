import { and, asc, count, desc, eq, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { DbOuTx } from '@/db/client';
import { empresas, eventosHistorico, evidencias, itensRetiradaFull, produtos, retiradasFull, usuarios } from '@/db/schema';
import { retiradaVisivel } from '@/modules/apagadas/filtro';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { exigirAcessoRetirada } from '@/modules/empresas/acesso';
import { retiradaNoEscopo } from '@/modules/empresas/escopo';
import { ErroEmpresa, type Escopo } from '@/modules/empresas/tipos';
import type { SituacaoProcessamento, TipoEvidencia } from '@/modules/midia/dominio';
import type { DestinoItem, MotivoItem } from '@/modules/devolucoes/dominio';
import type { SituacaoRetirada } from './dominio';

export const POR_PAGINA_RETIRADAS = 20;

export type RetiradaLista = {
  id: string;
  codigo: string;
  codigoEtiqueta: string;
  situacao: SituacaoRetirada;
  recebidaEm: Date;
  concluidaEm: Date | null;
  recebidaPorNome: string | null;
  /** Soma das quantidades. */
  totalItens: number;
  /** (extra, 11/12) A empresa dona e o código da sacola dela ("GENERAL · sacola IDMS"); null = o balde (sem empresa). */
  empresaNome: string | null;
  codigoSacola: string | null;
};

const TOTAL_ITENS = sql<number>`coalesce((select sum(i."quantidade") from "itens_retirada_full" i where i."retirada_id" = "retiradas_full"."id"), 0)::int`;

const COLUNAS_LISTA = {
  id: retiradasFull.id,
  codigo: retiradasFull.codigo,
  codigoEtiqueta: retiradasFull.codigoEtiqueta,
  situacao: retiradasFull.situacao,
  recebidaEm: retiradasFull.recebidaEm,
  concluidaEm: retiradasFull.concluidaEm,
  recebidaPorNome: usuarios.nome,
  totalItens: TOTAL_ITENS,
  empresaNome: empresas.nome,
  codigoSacola: empresas.codigoSacola,
};

/**
 * Lista "Retiradas do Full": a mais nova primeiro. (extra, E29) Sem as apagadas. (extra, E34) Da empresa do escopo.
 * (extra, E35) Filtro opcional pela situação (inclusive as duas novas do fluxo 2).
 */
type OpcoesListaRetiradas = { pagina: number; porPagina?: number; situacao?: SituacaoRetirada | null };
export async function listarRetiradas(
  db: DbOuTx,
  escopo: Escopo,
  opcoes: OpcoesListaRetiradas,
): Promise<{ retiradas: RetiradaLista[]; total: number }> {
  const porPagina = opcoes.porPagina ?? POR_PAGINA_RETIRADAS;
  const pagina = Math.max(1, opcoes.pagina);
  const onde = and(retiradaNoEscopo(escopo), opcoes.situacao ? eq(retiradasFull.situacao, opcoes.situacao) : undefined);
  const [{ total }] = await db.select({ total: count() }).from(retiradasFull).where(onde);
  const retiradas = await db
    .select(COLUNAS_LISTA)
    .from(retiradasFull)
    .leftJoin(usuarios, eq(usuarios.id, retiradasFull.recebidaPor))
    .leftJoin(empresas, eq(empresas.id, retiradasFull.empresaId))
    .where(onde)
    .orderBy(desc(retiradasFull.numero))
    .limit(porPagina)
    .offset((pagina - 1) * porPagina);
  return { retiradas, total };
}

export type ItemRetiradaVista = {
  id: string;
  produtoId: string | null;
  sku: string | null;
  /** A do cadastro, ou a descrição curta do item "sem cadastro". */
  descricao: string;
  eanLido: string | null;
  quantidade: number;
  semCadastro: boolean;
  /** (extra, E30) Null = ainda não decidido. */
  destino: DestinoItem | null;
  motivo: MotivoItem | null;
  observacao: string | null;
  /** (extra, 14/12) O pedido da etiqueta amarela (fluxo 2); null = não informado. */
  pedidoMl: string | null;
};

export type EvidenciaRetirada = {
  id: string;
  tipo: TipoEvidencia;
  /** O item da retirada (foto opcional do item); null = foto da etiqueta. */
  itemId: string | null;
  situacao: SituacaoProcessamento;
  caminho: string | null;
  provedor: string | null;
  erro: string | null;
};

/** `chegadasEtiquetaAmarela` (extra, E27): as chegadas de devoluções do ML dadas pela etiqueta amarela nesta retirada. */
export type RetiradaDetalhe = RetiradaLista & {
  itens: ItemRetiradaVista[];
  evidencias: EvidenciaRetirada[];
  chegadasEtiquetaAmarela: number;
  /** (extra, E29) A marca de apagada (só vem preenchida quando o Gestor pede a apagada com `incluirApagada`). */
  apagadaEm: Date | null;
  apagadaPorNome: string | null;
  /** (extra, 11/12) A empresa dona (null = o balde "A classificar"), para o aviso de outra empresa e o "Mudar de empresa". */
  empresaId: string | null;
};

/**
 * (extra, emenda E27) Quantas chegadas de devolução do ML foram dadas pela etiqueta amarela nesta retirada: o evento
 * `recebida` da devolução guarda o código da retirada (`dados.retiradaFull`). Só conta a chegada registrada (o "já
 * chegou" não grava evento).
 */
export async function contarChegadasEtiquetaAmarela(db: DbOuTx, codigoRetirada: string): Promise<number> {
  const [{ total }] = await db
    .select({ total: count() })
    .from(eventosHistorico)
    .where(
      sql`${eventosHistorico.entidade} = 'devolucao' and ${eventosHistorico.acao} = 'recebida' and ${eventosHistorico.dados}->>'retiradaFull' = ${codigoRetirada}`,
    );
  return total;
}

export async function listarItensRetirada(db: DbOuTx, retiradaId: string): Promise<ItemRetiradaVista[]> {
  const linhas = await db
    .select({
      id: itensRetiradaFull.id,
      produtoId: itensRetiradaFull.produtoId,
      sku: produtos.sku,
      descricaoProduto: produtos.descricao,
      descricao: itensRetiradaFull.descricao,
      eanLido: itensRetiradaFull.eanLido,
      eanDoProduto: produtos.ean,
      quantidade: itensRetiradaFull.quantidade,
      destino: itensRetiradaFull.destino,
      motivo: itensRetiradaFull.motivo,
      observacao: itensRetiradaFull.observacao,
      pedidoMl: itensRetiradaFull.pedidoMl,
    })
    .from(itensRetiradaFull)
    .leftJoin(produtos, eq(produtos.id, itensRetiradaFull.produtoId))
    .where(eq(itensRetiradaFull.retiradaId, retiradaId))
    .orderBy(asc(itensRetiradaFull.criadoEm), asc(itensRetiradaFull.id));
  return linhas.map((l) => ({
    id: l.id,
    produtoId: l.produtoId,
    sku: l.sku,
    descricao: l.descricaoProduto ?? l.descricao ?? '',
    // (extra) Item criado pelo SKU não guarda EAN lido: mostra o do cadastro.
    eanLido: l.eanLido ?? l.eanDoProduto,
    quantidade: l.quantidade,
    semCadastro: l.produtoId === null,
    destino: l.destino,
    motivo: l.motivo,
    observacao: l.observacao,
    pedidoMl: l.pedidoMl,
  }));
}

/**
 * (extra, E29) A apagada não é achada; só o Gestor, pela lista Apagadas, pede o detalhe dela com `incluirApagada`.
 * (extra, E34) Com `usuario`, fora do acesso à empresa da retirada também não é achada (null, como a que não existe). A
 * tela da retirada (Frente A) passa o usuário; sem ele, quem chama já conferiu o acesso.
 */
export async function obterRetirada(
  db: DbOuTx,
  codigo: string,
  opcoes: { incluirApagada?: boolean; usuario?: UsuarioSessao } = {},
): Promise<RetiradaDetalhe | null> {
  const apagador = alias(usuarios, 'apagador');
  const [r] = await db
    .select({ ...COLUNAS_LISTA, apagadaEm: retiradasFull.apagadaEm, apagadaPorNome: apagador.nome, empresaId: retiradasFull.empresaId })
    .from(retiradasFull)
    .leftJoin(usuarios, eq(usuarios.id, retiradasFull.recebidaPor))
    .leftJoin(empresas, eq(empresas.id, retiradasFull.empresaId))
    .leftJoin(apagador, eq(apagador.id, retiradasFull.apagadaPor))
    .where(and(eq(retiradasFull.codigo, codigo), opcoes.incluirApagada ? undefined : retiradaVisivel));
  if (!r) return null;
  if (opcoes.usuario) {
    try {
      await exigirAcessoRetirada(db, opcoes.usuario, r.id);
    } catch (erro) {
      if (erro instanceof ErroEmpresa) return null;
      throw erro;
    }
  }
  const [itens, fotos, chegadasEtiquetaAmarela] = await Promise.all([
    listarItensRetirada(db, r.id),
    db
      .select({
        id: evidencias.id,
        tipo: evidencias.tipo,
        itemId: evidencias.itemRetiradaId,
        situacao: evidencias.situacaoProcessamento,
        caminho: evidencias.caminho,
        provedor: evidencias.provedor,
        erro: evidencias.erroProcessamento,
      })
      .from(evidencias)
      .where(eq(evidencias.retiradaId, r.id))
      .orderBy(asc(evidencias.enviadoEm)),
    contarChegadasEtiquetaAmarela(db, r.codigo),
  ]);
  return { ...r, itens, evidencias: fotos, chegadasEtiquetaAmarela };
}

export type ItemProblemaRetirada = {
  itemId: string;
  retiradaCodigo: string;
  retiradaSituacao: SituacaoRetirada;
  sku: string | null;
  descricao: string;
  eanLido: string | null;
  quantidade: number;
  motivo: MotivoItem;
  observacao: string | null;
  recebidaEm: Date;
};

/**
 * (extra, E30) "Estoque Problema das retiradas": os itens que o Operador mandou para o Estoque Problema numa retirada do
 * Full (Aberta ou Conferida; a apagada fica de fora), do mais novo ao mais antigo. Filtra por motivo e pelo código da
 * retirada (parte do RF-…). Só para os gestores decidirem depois: não vai a lote nem a NF.
 * (extra, E35; R8) No fluxo 2 quem decide é o Gestor e o item só entra depois do "Guardei" (Conferida): a decisão ainda
 * não guardada (ou desfeita ao reabrir) não aparece. O fluxo 1 segue como hoje (Aberta ou Conferida).
 */
export async function listarProblemasDeRetiradas(
  db: DbOuTx,
  escopo: Escopo,
  opcoes: { pagina: number; porPagina?: number; motivo?: MotivoItem | null; codigo?: string },
): Promise<{ itens: ItemProblemaRetirada[]; total: number }> {
  const porPagina = opcoes.porPagina ?? POR_PAGINA_RETIRADAS;
  const pagina = Math.max(1, opcoes.pagina);
  const codigo = (opcoes.codigo ?? '').trim().replace(/[\\%_]/g, (c) => `\\${c}`);
  const onde = and(
    eq(itensRetiradaFull.destino, 'PROBLEMA'),
    // (extra, E34) Só a empresa do escopo (o filtro central já embute o das apagadas).
    retiradaNoEscopo(escopo),
    or(eq(retiradasFull.fluxoVersao, 1), eq(retiradasFull.situacao, 'CONFERIDA')),
    opcoes.motivo ? eq(itensRetiradaFull.motivo, opcoes.motivo) : undefined,
    codigo ? sql`${retiradasFull.codigo} ilike ${`%${codigo}%`}` : undefined,
  );
  const [{ total }] = await db
    .select({ total: count() })
    .from(itensRetiradaFull)
    .innerJoin(retiradasFull, eq(retiradasFull.id, itensRetiradaFull.retiradaId))
    .where(onde);
  const linhas = await db
    .select({
      itemId: itensRetiradaFull.id,
      retiradaCodigo: retiradasFull.codigo,
      retiradaSituacao: retiradasFull.situacao,
      sku: produtos.sku,
      descricaoProduto: produtos.descricao,
      descricao: itensRetiradaFull.descricao,
      eanLido: itensRetiradaFull.eanLido,
      eanDoProduto: produtos.ean,
      quantidade: itensRetiradaFull.quantidade,
      motivo: itensRetiradaFull.motivo,
      observacao: itensRetiradaFull.observacao,
      recebidaEm: retiradasFull.recebidaEm,
    })
    .from(itensRetiradaFull)
    .innerJoin(retiradasFull, eq(retiradasFull.id, itensRetiradaFull.retiradaId))
    .leftJoin(produtos, eq(produtos.id, itensRetiradaFull.produtoId))
    .where(onde)
    .orderBy(desc(retiradasFull.numero), asc(itensRetiradaFull.criadoEm), asc(itensRetiradaFull.id))
    .limit(porPagina)
    .offset((pagina - 1) * porPagina);
  return {
    total,
    itens: linhas.map((l) => ({
      itemId: l.itemId,
      retiradaCodigo: l.retiradaCodigo,
      retiradaSituacao: l.retiradaSituacao,
      sku: l.sku,
      descricao: l.descricaoProduto ?? l.descricao ?? '',
      eanLido: l.eanLido ?? l.eanDoProduto,
      quantidade: l.quantidade,
      motivo: l.motivo!,
      observacao: l.observacao,
      recebidaEm: l.recebidaEm,
    })),
  };
}
