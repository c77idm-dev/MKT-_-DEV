import { and, asc, count, eq, inArray, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { DbOuTx } from '@/db/client';
import { evidencias, itensRetiradaFull, produtos, retiradasFull, usuarios } from '@/db/schema';
import { retiradaVisivel } from '@/modules/apagadas/filtro';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { guardaVencida, type DestinoItem, type MotivoItem } from '@/modules/devolucoes/dominio';
import { exigirAcessoRetirada } from '@/modules/empresas/acesso';
import { retiradaNoEscopo } from '@/modules/empresas/escopo';
import { ErroEmpresa, MENSAGEM_RETIRADA_NAO_ENCONTRADA, type Escopo } from '@/modules/empresas/tipos';
import { FOTOS_DO_PACOTE_V2, ROTULO_EVIDENCIA, type TipoEvidencia } from '@/modules/midia/dominio';
import { linksDasEvidencias } from '@/modules/midia/links-evidencias';
import type { SituacaoRetirada } from '@/modules/retiradas/dominio';
import { fotosExigidasDoItem } from '@/modules/retiradas/regras-v2';
import type { FotoAnalise } from './consultas';
import { resumoDaDecisao, type ResumoDecisao } from './dominio';

/**
 * (extra, E35) Consultas da análise do Gestor para a Retirada do Full do fluxo 2 (plano §5 e §11.3). Listas e contagens sempre
 * pelo Escopo da empresa (`retiradaNoEscopo`, que já tira as apagadas); o detalhe, pelo acesso à retirada.
 *
 * Cartão de uma retirada na fila do Gestor (`/fluxo/analise`, selo "Retirada do Full"). Os campos da Frente 0 ficam (`id` é o
 * que o teste de vazamento lê); a Frente B acrescentou `fotosProntas`, `fotosEsperadas` e `observacao`.
 */
export type CartaoAnaliseRetirada = {
  id: string;
  codigo: string;
  situacao: SituacaoRetirada;
  recebidaEm: Date;
  enviadaAnaliseEm: Date | null;
  /** (extra) Quem enviou para análise (o Operador), para o filtro e o selo do cartão. */
  enviadaPorId: string | null;
  enviadaPorNome: string | null;
  analisadaEm: Date | null;
  /** (extra) Quem decidiu (o Gestor), para o cartão "Esperando o operador" da aba Operador. */
  analisadaPorId: string | null;
  analisadaPorNome: string | null;
  /** "N itens" do cartão. */
  itens: number;
  unidades: number;
  /** Foto refeita depois do envio (Para decidir) ou da decisão (Revisar). */
  editada: boolean;
  /** Decidida e não guardada no dia da decisão (cartão vermelho, primeiro da lista). */
  guardaVencida: boolean;
  decisao: ResumoDecisao | null;
  dadosVersao: number;
  decisaoVersao: number;
  /** Das fotos exigidas dos itens (12 por item, 11 no "Sem defeito"), quantas estão prontas. */
  fotosProntas: number;
  fotosEsperadas: number;
  /** A observação do Gestor (só nas decididas). */
  observacao: string | null;
};

export type FilaAnaliseRetiradas = {
  /** AGUARDANDO_ANALISE, a mais antiga enviada primeiro. */
  paraDecidir: CartaoAnaliseRetirada[];
  /** AGUARDANDO_GUARDAR com `editada_apos_decisao_em`. */
  revisar: CartaoAnaliseRetirada[];
  /** AGUARDANDO_GUARDAR, vencidas primeiro. */
  aguardandoGuardar: CartaoAnaliseRetirada[];
};

const SITUACOES_DA_FILA: SituacaoRetirada[] = ['AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR'];
const TIPOS_V2_SQL = sql.join(
  FOTOS_DO_PACOTE_V2.map((t) => sql`${t}`),
  sql`, `,
);
const COM_DEFEITO = FOTOS_DO_PACOTE_V2.length;
const SEM_DEFEITO = FOTOS_DO_PACOTE_V2.length - 1;

async function cartoes(db: DbOuTx, escopo: Escopo, agora: Date): Promise<CartaoAnaliseRetirada[]> {
  const enviou = alias(usuarios, 'enviou');
  // (extra) Quem decidiu: outro apelido da mesma tabela, na mesma consulta do escopo.
  const decidido = alias(usuarios, 'decidiu');
  const linhas = await db
    .select({
      id: retiradasFull.id,
      codigo: retiradasFull.codigo,
      situacao: retiradasFull.situacao,
      recebidaEm: retiradasFull.recebidaEm,
      enviadaAnaliseEm: retiradasFull.enviadaAnaliseEm,
      enviadaPorId: retiradasFull.enviadaAnalisePor,
      enviadaPorNome: enviou.nome,
      analisadaEm: retiradasFull.analisadaEm,
      analisadaPorId: retiradasFull.analisadaPor,
      analisadaPorNome: decidido.nome,
      analiseObservacao: retiradasFull.analiseObservacao,
      editadaAposDecisaoEm: retiradasFull.editadaAposDecisaoEm,
      dadosVersao: retiradasFull.dadosVersao,
      decisaoVersao: retiradasFull.decisaoVersao,
      itens: sql<number>`(select count(*)::int from "itens_retirada_full" i where i."retirada_id" = "retiradas_full"."id")`,
      unidades: sql<number>`(select coalesce(sum(i."quantidade"), 0)::int from "itens_retirada_full" i where i."retirada_id" = "retiradas_full"."id")`,
      bom: sql<number>`(select count(*)::int from "itens_retirada_full" i where i."retirada_id" = "retiradas_full"."id" and i."destino" = 'BOM')`,
      problema: sql<number>`(select count(*)::int from "itens_retirada_full" i where i."retirada_id" = "retiradas_full"."id" and i."destino" = 'PROBLEMA')`,
      fotosEsperadas: sql<number>`(select coalesce(sum(case when i."sem_defeito" then ${SEM_DEFEITO}::int else ${COM_DEFEITO}::int end), 0)::int from "itens_retirada_full" i where i."retirada_id" = "retiradas_full"."id")`,
      fotosProntas: sql<number>`(select count(*)::int from (select distinct e."item_retirada_id", e."tipo" from "evidencias" e join "itens_retirada_full" i on i."id" = e."item_retirada_id" and i."retirada_id" = "retiradas_full"."id" where e."retirada_id" = "retiradas_full"."id" and e."situacao_processamento" = 'PRONTA' and e."tipo"::text in (${TIPOS_V2_SQL}) and not (e."tipo" = 'PROD_DEFEITO' and i."sem_defeito")) f)`,
      editadaAposEnvio: sql<boolean>`exists (select 1 from "eventos_historico" h where h."entidade" = 'retirada_full' and h."entidade_id" = "retiradas_full"."id"::text and h."acao" = 'retirada_full_editada_pelo_operador' and h."em" > "retiradas_full"."enviada_analise_em")`,
    })
    .from(retiradasFull)
    .leftJoin(enviou, eq(enviou.id, retiradasFull.enviadaAnalisePor))
    .leftJoin(decidido, eq(decidido.id, retiradasFull.analisadaPor))
    .where(and(retiradaNoEscopo(escopo), eq(retiradasFull.fluxoVersao, 2), inArray(retiradasFull.situacao, SITUACOES_DA_FILA)));
  return linhas.map((l) => {
    const decidida = l.situacao === 'AGUARDANDO_GUARDAR';
    const destinos: DestinoItem[] = [...Array<DestinoItem>(l.bom).fill('BOM'), ...Array<DestinoItem>(l.problema).fill('PROBLEMA')];
    return {
      id: l.id,
      codigo: l.codigo,
      situacao: l.situacao,
      recebidaEm: l.recebidaEm,
      enviadaAnaliseEm: l.enviadaAnaliseEm,
      enviadaPorId: l.enviadaPorId,
      enviadaPorNome: l.enviadaPorNome,
      analisadaEm: l.analisadaEm,
      analisadaPorId: l.analisadaPorId,
      analisadaPorNome: l.analisadaPorNome,
      itens: l.itens,
      unidades: l.unidades,
      editada: decidida ? l.editadaAposDecisaoEm !== null : l.editadaAposEnvio,
      guardaVencida: decidida && guardaVencida(l.analisadaEm, agora),
      decisao: decidida ? resumoDaDecisao(destinos) : null,
      dadosVersao: l.dadosVersao,
      decisaoVersao: l.decisaoVersao,
      fotosProntas: l.fotosProntas,
      fotosEsperadas: l.fotosEsperadas,
      observacao: decidida ? l.analiseObservacao : null,
    };
  });
}

const tempo = (d: Date | null) => d?.getTime() ?? Number.MAX_SAFE_INTEGER;
function ordemParaDecidir(a: CartaoAnaliseRetirada, b: CartaoAnaliseRetirada): number {
  return tempo(a.enviadaAnaliseEm) - tempo(b.enviadaAnaliseEm);
}
function ordemDecididas(a: CartaoAnaliseRetirada, b: CartaoAnaliseRetirada): number {
  return Number(b.guardaVencida) - Number(a.guardaVencida) || tempo(a.analisadaEm) - tempo(b.analisadaEm);
}

/** A fila de análise das retiradas, só do escopo. `agora` decide a guarda vencida (fim do dia da decisão em São Paulo). */
export async function filaDeAnaliseRetiradas(db: DbOuTx, escopo: Escopo, agora: Date = new Date()): Promise<FilaAnaliseRetiradas> {
  const todos = await cartoes(db, escopo, agora);
  return {
    paraDecidir: todos.filter((c) => c.situacao === 'AGUARDANDO_ANALISE').sort(ordemParaDecidir),
    revisar: todos.filter((c) => c.situacao === 'AGUARDANDO_GUARDAR' && c.editada).sort(ordemDecididas),
    aguardandoGuardar: todos.filter((c) => c.situacao === 'AGUARDANDO_GUARDAR' && !c.editada).sort(ordemDecididas),
  };
}

/** Quantas retiradas esperam a decisão do Gestor no escopo (somada em `contagemParaDecidir`). */
export async function contagemParaDecidirRetiradas(db: DbOuTx, escopo: Escopo): Promise<number> {
  const [r] = await db
    .select({ n: count() })
    .from(retiradasFull)
    .where(and(retiradaNoEscopo(escopo), eq(retiradasFull.situacao, 'AGUARDANDO_ANALISE')));
  return r?.n ?? 0;
}

/**
 * O id da retirada pelo código RF-… (o `?codigo=` da análise e o `?linha=` do Histórico), com o acesso conferido. Inexistente,
 * apagada ou de outra empresa: ErroEmpresa "Retirada não encontrada." (a mesma resposta).
 */
export async function retiradaPorCodigoComAcesso(db: DbOuTx, usuario: UsuarioSessao, codigo: string): Promise<{ retiradaId: string }> {
  const [r] = await db
    .select({ id: retiradasFull.id })
    .from(retiradasFull)
    .where(and(eq(retiradasFull.codigo, codigo), retiradaVisivel));
  if (!r) throw new ErroEmpresa(MENSAGEM_RETIRADA_NAO_ENCONTRADA);
  await exigirAcessoRetirada(db, usuario, r.id);
  return { retiradaId: r.id };
}

// --- Detalhe da análise (painel de decisão). ---

export type ItemAnaliseRetirada = {
  id: string;
  /** 1, 2, 3… na ordem dos itens da retirada. */
  numero: number;
  /** "Item 2 (SKU 123)": como a tela e a lista do que falta chamam o item. */
  rotulo: string;
  sku: string | null;
  descricao: string;
  eanLido: string | null;
  quantidade: number;
  semCadastro: boolean;
  semDefeito: boolean;
  /** A observação do Operador no item. */
  observacao: string | null;
  destino: DestinoItem | null;
  motivo: MotivoItem | null;
  /** As 12, na ordem da grade (sem foto: `id` nulo). */
  fotos: FotoAnalise[];
  /** (extra, 11/12) O Vídeo de Prova do item (sem vídeo: `id` nulo). Não conta nas fotos prontas. */
  video: FotoAnalise;
  /** Quantas das exigidas do item (12, ou 11 no "Sem defeito") estão prontas. */
  fotosProntas: number;
  fotosExigidas: number;
};

export type DetalheAnaliseRetirada = {
  id: string;
  codigo: string;
  codigoEtiqueta: string;
  situacao: SituacaoRetirada;
  fluxoVersao: number;
  recebidaEm: Date;
  recebidaPorNome: string | null;
  enviadaAnaliseEm: Date | null;
  enviadaPorNome: string | null;
  analisadaEm: Date | null;
  analisadaPorNome: string | null;
  analiseObservacao: string | null;
  editadaAposDecisaoEm: Date | null;
  correcaoPedidaMotivo: string | null;
  correcaoPedidaEm: Date | null;
  guardadaEm: Date | null;
  guardadaPorNome: string | null;
  dadosVersao: number;
  decisaoVersao: number;
  decisao: ResumoDecisao | null;
  /** A foto da etiqueta da retirada (o saco do armazém). */
  etiqueta: FotoAnalise;
  guardado: FotoAnalise | null;
  itens: ItemAnaliseRetirada[];
};

/** "Item 2 (SKU 123)", ou "Item 2 (EAN 789…)" sem cadastro. */
export function rotuloDoItemRetirada(numero: number, i: { sku: string | null; eanLido: string | null }): string {
  const referencia = i.sku ? `SKU ${i.sku}` : i.eanLido ? `EAN ${i.eanLido}` : null;
  return referencia ? `Item ${numero} (${referencia})` : `Item ${numero}`;
}

/**
 * O painel do Gestor: a etiqueta da retirada, as 12 fotos e (extra, 11/12) o Vídeo de Prova de cada item (links temporários), os itens com o que o Operador
 * informou, a decisão e as versões. Fora do acesso (outra empresa), apagada ou inexistente: ErroEmpresa "não encontrada".
 */
export async function detalheDaAnaliseRetirada(db: DbOuTx, usuario: UsuarioSessao, retiradaId: string): Promise<DetalheAnaliseRetirada> {
  await exigirAcessoRetirada(db, usuario, retiradaId);
  const recebeu = alias(usuarios, 'recebeu');
  const enviou = alias(usuarios, 'enviou');
  const analisou = alias(usuarios, 'analisou');
  const guardou = alias(usuarios, 'guardou');
  const [r] = await db
    .select({
      id: retiradasFull.id,
      codigo: retiradasFull.codigo,
      codigoEtiqueta: retiradasFull.codigoEtiqueta,
      situacao: retiradasFull.situacao,
      fluxoVersao: retiradasFull.fluxoVersao,
      recebidaEm: retiradasFull.recebidaEm,
      recebidaPorNome: recebeu.nome,
      enviadaAnaliseEm: retiradasFull.enviadaAnaliseEm,
      enviadaPorNome: enviou.nome,
      analisadaEm: retiradasFull.analisadaEm,
      analisadaPorNome: analisou.nome,
      analiseObservacao: retiradasFull.analiseObservacao,
      editadaAposDecisaoEm: retiradasFull.editadaAposDecisaoEm,
      correcaoPedidaMotivo: retiradasFull.correcaoPedidaMotivo,
      correcaoPedidaEm: retiradasFull.correcaoPedidaEm,
      guardadaEm: retiradasFull.guardadaEm,
      guardadaPorNome: guardou.nome,
      dadosVersao: retiradasFull.dadosVersao,
      decisaoVersao: retiradasFull.decisaoVersao,
    })
    .from(retiradasFull)
    .leftJoin(recebeu, eq(recebeu.id, retiradasFull.recebidaPor))
    .leftJoin(enviou, eq(enviou.id, retiradasFull.enviadaAnalisePor))
    .leftJoin(analisou, eq(analisou.id, retiradasFull.analisadaPor))
    .leftJoin(guardou, eq(guardou.id, retiradasFull.guardadaPor))
    .where(and(eq(retiradasFull.id, retiradaId), retiradaVisivel));
  if (!r) throw new ErroEmpresa(MENSAGEM_RETIRADA_NAO_ENCONTRADA);

  const linhas = await db
    .select({
      id: itensRetiradaFull.id,
      sku: produtos.sku,
      descricaoProduto: produtos.descricao,
      descricao: itensRetiradaFull.descricao,
      eanLido: itensRetiradaFull.eanLido,
      eanDoProduto: produtos.ean,
      quantidade: itensRetiradaFull.quantidade,
      produtoId: itensRetiradaFull.produtoId,
      semDefeito: itensRetiradaFull.semDefeito,
      observacao: itensRetiradaFull.observacao,
      destino: itensRetiradaFull.destino,
      motivo: itensRetiradaFull.motivo,
    })
    .from(itensRetiradaFull)
    .leftJoin(produtos, eq(produtos.id, itensRetiradaFull.produtoId))
    .where(eq(itensRetiradaFull.retiradaId, r.id))
    .orderBy(asc(itensRetiradaFull.criadoEm), asc(itensRetiradaFull.id));

  const lista = await db
    .select({
      id: evidencias.id,
      tipo: evidencias.tipo,
      itemId: evidencias.itemRetiradaId,
      situacao: evidencias.situacaoProcessamento,
      caminho: evidencias.caminho,
      provedor: evidencias.provedor,
    })
    .from(evidencias)
    .where(and(eq(evidencias.retiradaId, r.id), inArray(evidencias.tipo, [...FOTOS_DO_PACOTE_V2, 'FOTO_1_ETIQUETA', 'GUARDADO', 'VIDEO_PROVA'])))
    .orderBy(asc(evidencias.enviadoEm));
  const vivas = lista.filter((e) => e.situacao !== 'APAGADA');
  const links = await linksDasEvidencias(vivas);
  const foto = (tipo: TipoEvidencia, itemId: string | null): FotoAnalise => {
    const e = vivas.filter((x) => x.tipo === tipo && x.itemId === itemId).at(-1);
    return { tipo, rotulo: ROTULO_EVIDENCIA[tipo], id: e?.id ?? null, situacao: e?.situacao ?? null, url: e ? (links.get(e.id) ?? null) : null };
  };
  const itens: ItemAnaliseRetirada[] = linhas.map((l, i) => {
    const fotos = FOTOS_DO_PACOTE_V2.map((t) => foto(t, l.id));
    const exigidas: readonly TipoEvidencia[] = fotosExigidasDoItem({ semDefeito: l.semDefeito });
    return {
      id: l.id,
      numero: i + 1,
      rotulo: rotuloDoItemRetirada(i + 1, { sku: l.sku, eanLido: l.eanLido }),
      sku: l.sku,
      descricao: l.descricaoProduto ?? l.descricao ?? '',
      eanLido: l.eanLido ?? l.eanDoProduto,
      quantidade: l.quantidade,
      semCadastro: l.produtoId === null,
      semDefeito: l.semDefeito,
      observacao: l.observacao,
      destino: l.destino,
      motivo: l.motivo,
      fotos,
      video: foto('VIDEO_PROVA', l.id),
      fotosProntas: fotos.filter((f) => exigidas.includes(f.tipo) && f.situacao === 'PRONTA').length,
      fotosExigidas: exigidas.length,
    };
  });
  const guardado = foto('GUARDADO', null);
  return {
    ...r,
    decisao: resumoDaDecisao(itens.map((i) => i.destino)),
    etiqueta: { ...foto('FOTO_1_ETIQUETA', null), rotulo: 'Etiqueta da retirada' },
    guardado: guardado.id ? guardado : null,
    itens,
  };
}
