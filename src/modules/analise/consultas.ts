import { and, asc, count, eq, inArray, isNull, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { DbOuTx } from '@/db/client';
import { devolucoes, evidencias, itensDevolucao, produtos, usuarios } from '@/db/schema';
import { devolucaoVisivel } from '@/modules/apagadas/filtro';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { guardaVencida, type Canal, type DestinoItem, type MotivoItem, type StatusDevolucao } from '@/modules/devolucoes/dominio';
import { exigirAcessoDevolucao } from '@/modules/empresas/acesso';
import { devolucaoNoEscopo } from '@/modules/empresas/escopo';
import { ErroEmpresa, MENSAGEM_DEVOLUCAO_NAO_ENCONTRADA, type Escopo } from '@/modules/empresas/tipos';
import { FOTOS_DO_PACOTE_V2, ROTULO_EVIDENCIA, type SituacaoProcessamento, type TipoEvidencia } from '@/modules/midia/dominio';
import { linksDasEvidencias } from '@/modules/midia/links-evidencias';
import { contagemParaDecidirRetiradas } from './consultas-retiradas';
import { resumoDaDecisao, type ResumoDecisao } from './dominio';

/** (extra, E34) Consultas da análise do Gestor (contrato §8.3). Listas e contagens sempre pelo Escopo da empresa. */

export type CartaoAnalise = {
  id: string;
  codigo: string;
  canal: Canal | null;
  status: StatusDevolucao;
  recebidaEm: Date | null;
  enviadaAnaliseEm: Date | null;
  /** (extra) Quem enviou para análise (o Operador), para o filtro e o selo do cartão. */
  enviadaPorId: string | null;
  enviadaPorNome: string | null;
  analisadaEm: Date | null;
  /** (extra) Quem decidiu (o Gestor), para o cartão "Esperando o operador" da aba Operador. */
  analisadaPorId: string | null;
  analisadaPorNome: string | null;
  /** Descrição do produto da 1.ª unidade (ou o SKU, fora do cadastro). */
  produto: string | null;
  unidades: number;
  /** Das 12 fotos do pacote, quantas estão prontas. */
  fotosProntas: number;
  urgenteML: boolean;
  /** R11-b: decidida e não guardada no dia da decisão (cartão vermelho, primeiro da lista). */
  guardaVencida: boolean;
  /** O Operador editou depois do envio (Para decidir) ou depois da decisão (Revisar). */
  editada: boolean;
  decisao: ResumoDecisao | null;
  observacao: string | null;
  dadosVersao: number;
  decisaoVersao: number;
};

export type FilaAnalise = {
  paraDecidir: CartaoAnalise[];
  /** Decididas que o Operador editou depois: o Gestor mantém ou muda a decisão (o "Guardei" espera). */
  revisar: CartaoAnalise[];
  /** (extra) Decididas esperando o Operador guardar: o Gestor ainda pode mudar a decisão. */
  aguardandoGuardar: CartaoAnalise[];
};

const STATUS_DA_FILA: StatusDevolucao[] = ['AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR'];
const TIPOS_V2_SQL = sql.join(
  FOTOS_DO_PACOTE_V2.map((t) => sql`${t}`),
  sql`, `,
);

async function cartoes(db: DbOuTx, escopo: Escopo, agora: Date): Promise<CartaoAnalise[]> {
  const enviou = alias(usuarios, 'enviou');
  // (extra) Quem decidiu: outro apelido da mesma tabela, na mesma consulta do escopo.
  const decidido = alias(usuarios, 'decidiu');
  const linhas = await db
    .select({
      id: devolucoes.id,
      codigo: devolucoes.codigo,
      canal: devolucoes.canal,
      status: devolucoes.status,
      recebidaEm: devolucoes.recebidaEm,
      enviadaAnaliseEm: devolucoes.enviadaAnaliseEm,
      enviadaPorId: devolucoes.enviadaAnalisePor,
      enviadaPorNome: enviou.nome,
      analisadaEm: devolucoes.analisadaEm,
      analisadaPorId: devolucoes.analisadaPor,
      analisadaPorNome: decidido.nome,
      analiseObservacao: devolucoes.analiseObservacao,
      editadaAposDecisaoEm: devolucoes.editadaAposDecisaoEm,
      dadosVersao: devolucoes.dadosVersao,
      decisaoVersao: devolucoes.decisaoVersao,
      produto: sql<
        string | null
      >`(select coalesce(p."descricao", i."sku") from "itens_devolucao" i left join "produtos" p on p."id" = i."produto_esperado_id" where i."devolucao_id" = "devolucoes"."id" order by i."unidade" limit 1)`,
      unidades: sql<number>`(select count(*)::int from "itens_devolucao" i where i."devolucao_id" = "devolucoes"."id")`,
      bom: sql<number>`(select count(*)::int from "itens_devolucao" i where i."devolucao_id" = "devolucoes"."id" and i."destino" = 'BOM')`,
      problema: sql<number>`(select count(*)::int from "itens_devolucao" i where i."devolucao_id" = "devolucoes"."id" and i."destino" = 'PROBLEMA')`,
      fotosProntas: sql<number>`(select count(distinct e."tipo")::int from "evidencias" e where e."devolucao_id" = "devolucoes"."id" and e."item_id" is null and e."situacao_processamento" = 'PRONTA' and e."tipo"::text in (${TIPOS_V2_SQL}))`,
      urgenteML: sql<
        boolean | null
      >`(select r."urgente" from "reclamacoes_ml" r where r."devolucao_id" = "devolucoes"."id" order by r."sincronizada_em" desc limit 1)`,
      editadaAposEnvio: sql<boolean>`exists (select 1 from "eventos_historico" h where h."entidade" = 'devolucao' and h."entidade_id" = "devolucoes"."id"::text and h."acao" = 'pacote_editado_pelo_operador' and h."em" > "devolucoes"."enviada_analise_em")`,
    })
    .from(devolucoes)
    .leftJoin(enviou, eq(enviou.id, devolucoes.enviadaAnalisePor))
    .leftJoin(decidido, eq(decidido.id, devolucoes.analisadaPor))
    .where(and(devolucaoNoEscopo(escopo), inArray(devolucoes.status, STATUS_DA_FILA)));
  return linhas.map((l) => {
    const decidida = l.status === 'AGUARDANDO_GUARDAR';
    const destinos: DestinoItem[] = [...Array<DestinoItem>(l.bom).fill('BOM'), ...Array<DestinoItem>(l.problema).fill('PROBLEMA')];
    return {
      id: l.id,
      codigo: l.codigo,
      canal: l.canal,
      status: l.status,
      recebidaEm: l.recebidaEm,
      enviadaAnaliseEm: l.enviadaAnaliseEm,
      enviadaPorId: l.enviadaPorId,
      enviadaPorNome: l.enviadaPorNome,
      analisadaEm: l.analisadaEm,
      analisadaPorId: l.analisadaPorId,
      analisadaPorNome: l.analisadaPorNome,
      produto: l.produto,
      unidades: l.unidades,
      fotosProntas: l.fotosProntas,
      urgenteML: l.urgenteML === true,
      guardaVencida: decidida && guardaVencida(l.analisadaEm, agora),
      editada: decidida ? l.editadaAposDecisaoEm !== null : l.editadaAposEnvio,
      decisao: decidida ? resumoDaDecisao(destinos) : null,
      observacao: decidida ? l.analiseObservacao : null,
      dadosVersao: l.dadosVersao,
      decisaoVersao: l.decisaoVersao,
    };
  });
}

const tempo = (d: Date | null) => d?.getTime() ?? Number.MAX_SAFE_INTEGER;

/** Para decidir: urgentes do ML primeiro, depois a enviada há mais tempo. */
function ordemParaDecidir(a: CartaoAnalise, b: CartaoAnalise): number {
  return Number(b.urgenteML) - Number(a.urgenteML) || tempo(a.enviadaAnaliseEm) - tempo(b.enviadaAnaliseEm);
}
/** Decididas: a guarda vencida (R11-b) antes de tudo, depois as urgentes do ML, depois a decidida há mais tempo. */
function ordemDecididas(a: CartaoAnalise, b: CartaoAnalise): number {
  return Number(b.guardaVencida) - Number(a.guardaVencida) || Number(b.urgenteML) - Number(a.urgenteML) || tempo(a.analisadaEm) - tempo(b.analisadaEm);
}

/**
 * A fila do Gestor na empresa do escopo. `urgenteSo`: só as urgentes do ML e as de guarda vencida.
 * `agora` decide a guarda vencida (o corte é o fim do dia da decisão em São Paulo).
 */
export async function filaDeAnalise(db: DbOuTx, escopo: Escopo, filtro: { urgenteSo?: boolean } = {}, agora: Date = new Date()): Promise<FilaAnalise> {
  const todos = (await cartoes(db, escopo, agora)).filter((c) => !filtro.urgenteSo || c.urgenteML || c.guardaVencida);
  return {
    paraDecidir: todos.filter((c) => c.status === 'AGUARDANDO_ANALISE').sort(ordemParaDecidir),
    revisar: todos.filter((c) => c.status === 'AGUARDANDO_GUARDAR' && c.editada).sort(ordemDecididas),
    aguardandoGuardar: todos.filter((c) => c.status === 'AGUARDANDO_GUARDAR' && !c.editada).sort(ordemDecididas),
  };
}

/**
 * O atalho "N para decidir (bom ou problema)" da entrada do Gestor e as abas por empresa. (extra, E35) Soma as retiradas do
 * Full aguardando a análise do Gestor.
 */
export async function contagemParaDecidir(db: DbOuTx, escopo: Escopo): Promise<number> {
  const [r] = await db
    .select({ n: count() })
    .from(devolucoes)
    .where(and(devolucaoNoEscopo(escopo), eq(devolucoes.status, 'AGUARDANDO_ANALISE')));
  return (r?.n ?? 0) + (await contagemParaDecidirRetiradas(db, escopo));
}

// --- Detalhe da análise (painel de decisão). ---

export type FotoAnalise = { tipo: TipoEvidencia; rotulo: string; id: string | null; situacao: SituacaoProcessamento | null; url: string | null };
export type UnidadeAnalise = {
  id: string;
  unidade: number;
  sku: string;
  descricao: string | null;
  eanEsperado: string | null;
  eanLido: string | null;
  /** (extra) 'SKU' quando a leitura foi pelo SKU (então `eanLido` é o SKU lido). */
  codigoLidoTipo?: string | null;
  serial: string | null;
  loteFabricacao: string | null;
  validade: string | null;
  observacao: string | null;
  ausente: boolean;
  destino: DestinoItem | null;
  motivo: MotivoItem | null;
};
export type DetalheAnalise = {
  id: string;
  codigo: string;
  status: StatusDevolucao;
  fluxoVersao: number;
  canal: Canal | null;
  recebidaEm: Date | null;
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
  /** As 12, na ordem da tela (sem foto: `id` nulo). */
  fotos: FotoAnalise[];
  guardado: FotoAnalise | null;
  unidades: UnidadeAnalise[];
};

/**
 * O painel do Gestor: as 12 fotos (links temporários), as unidades com o que o Operador informou, a decisão e as versões.
 * Fora do acesso (outra empresa), apagada ou inexistente: ErroEmpresa "não encontrada".
 */
export async function detalheDaAnalise(db: DbOuTx, usuario: UsuarioSessao, devolucaoId: string): Promise<DetalheAnalise> {
  await exigirAcessoDevolucao(db, usuario, devolucaoId);
  const recebeu = alias(usuarios, 'recebeu');
  const enviou = alias(usuarios, 'enviou');
  const analisou = alias(usuarios, 'analisou');
  const guardou = alias(usuarios, 'guardou');
  const [d] = await db
    .select({
      id: devolucoes.id,
      codigo: devolucoes.codigo,
      status: devolucoes.status,
      fluxoVersao: devolucoes.fluxoVersao,
      canal: devolucoes.canal,
      recebidaEm: devolucoes.recebidaEm,
      recebidaPorNome: recebeu.nome,
      enviadaAnaliseEm: devolucoes.enviadaAnaliseEm,
      enviadaPorNome: enviou.nome,
      analisadaEm: devolucoes.analisadaEm,
      analisadaPorNome: analisou.nome,
      analiseObservacao: devolucoes.analiseObservacao,
      editadaAposDecisaoEm: devolucoes.editadaAposDecisaoEm,
      correcaoPedidaMotivo: devolucoes.correcaoPedidaMotivo,
      correcaoPedidaEm: devolucoes.correcaoPedidaEm,
      guardadaEm: devolucoes.guardadaEm,
      guardadaPorNome: guardou.nome,
      dadosVersao: devolucoes.dadosVersao,
      decisaoVersao: devolucoes.decisaoVersao,
    })
    .from(devolucoes)
    .leftJoin(recebeu, eq(recebeu.id, devolucoes.recebidaPor))
    .leftJoin(enviou, eq(enviou.id, devolucoes.enviadaAnalisePor))
    .leftJoin(analisou, eq(analisou.id, devolucoes.analisadaPor))
    .leftJoin(guardou, eq(guardou.id, devolucoes.guardadaPor))
    .where(and(eq(devolucoes.id, devolucaoId), devolucaoVisivel));
  if (!d) throw new ErroEmpresa(MENSAGEM_DEVOLUCAO_NAO_ENCONTRADA);

  const linhas = await db
    .select({
      id: itensDevolucao.id,
      unidade: itensDevolucao.unidade,
      sku: itensDevolucao.sku,
      descricao: produtos.descricao,
      eanEsperado: produtos.ean,
      eanLido: itensDevolucao.eanLido,
      codigoLidoTipo: itensDevolucao.codigoLidoTipo,
      serial: itensDevolucao.serial,
      loteFabricacao: itensDevolucao.loteFabricacao,
      validade: itensDevolucao.validade,
      observacao: itensDevolucao.observacao,
      destino: itensDevolucao.destino,
      motivo: itensDevolucao.motivo,
    })
    .from(itensDevolucao)
    .leftJoin(produtos, eq(produtos.id, itensDevolucao.produtoEsperadoId))
    .where(eq(itensDevolucao.devolucaoId, d.id))
    .orderBy(asc(itensDevolucao.unidade));
  const unidades = linhas.map((l) => ({ ...l, ausente: l.motivo === 'AUSENTE' && l.destino === null }));

  const lista = await db
    .select({ id: evidencias.id, tipo: evidencias.tipo, situacao: evidencias.situacaoProcessamento, caminho: evidencias.caminho, provedor: evidencias.provedor })
    .from(evidencias)
    .where(and(eq(evidencias.devolucaoId, d.id), isNull(evidencias.itemId), inArray(evidencias.tipo, [...FOTOS_DO_PACOTE_V2, 'GUARDADO'])))
    .orderBy(asc(evidencias.enviadoEm));
  const vivas = lista.filter((e) => e.situacao !== 'APAGADA');
  const links = await linksDasEvidencias(vivas);
  const foto = (tipo: TipoEvidencia): FotoAnalise => {
    const e = vivas.filter((x) => x.tipo === tipo).at(-1);
    return { tipo, rotulo: ROTULO_EVIDENCIA[tipo], id: e?.id ?? null, situacao: e?.situacao ?? null, url: e ? (links.get(e.id) ?? null) : null };
  };
  const guardado = foto('GUARDADO');
  return {
    ...d,
    decisao: resumoDaDecisao(unidades.map((u) => u.destino)),
    fotos: FOTOS_DO_PACOTE_V2.map((t) => foto(t)),
    guardado: guardado.id ? guardado : null,
    unidades,
  };
}
