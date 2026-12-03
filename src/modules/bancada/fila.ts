import { and, asc, count, eq, inArray, isNull, notInArray, or, sql } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { devolucoes, evidencias, itensDevolucao, retiradasFull } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { destinoDoPacote, type DestinoDoPacote } from '@/modules/conferencia/regras-v2';
import { buscarDevolucoes, type ResumoDevolucao } from '@/modules/devolucoes/busca';
import { FLUXO_E34, guardaVencida } from '@/modules/devolucoes/dominio';
import type { DadosSelo } from '@/modules/devolucoes/selos';
import { ordemDaEtapa } from '@/modules/devolucoes/quadro';
import { devolucaoNoEscopo, escopoDe, retiradaNoEscopo } from '@/modules/empresas/escopo';
import type { Empresa, Escopo } from '@/modules/empresas/tipos';
import { FOTOS_DO_PACOTE_V2 } from '@/modules/midia/dominio';
import { SELO_URGENTE } from '@/modules/mercado-livre/dominio';
import { selosDaBancada } from './dominio';

/**
 * (E29) Quantas devoluções da lista "Esperando conferência" a Bancada mostra; o total vem à parte. A lista é a da etapa 2,
 * que pode ser longa (o ML manda de volta os pacotes do armazém de uma vez); o resto fica na ordem, para depois.
 */
export const LIMITE_ESPERANDO = 50;

/** Um cartão da fila da Bancada. `titulo`: o produto da unidade 1 (ou o aviso de pacote não identificado). */
export type CartaoFila = {
  id: string;
  codigo: string;
  titulo: string;
  chegouEm: Date | null;
  urgenteML: boolean;
  /** Pacote não identificado: o Gestor liga ao pedido antes da conferência (não tem "Conferir"). */
  naoIdentificada: boolean;
  /** Foto do anúncio do ML do produto da unidade 1 (produtos do ML, extra). */
  foto: string | null;
  selos: DadosSelo[];
  /** (extra, E34) Fluxo novo: quantas das 12 fotos já subiram ("Fotos: n de 12"). Ausente no fluxo antigo. */
  fotosV2?: number;
  /** (extra, E34, R9-1) O Gestor devolveu para correção: o motivo, em destaque no cartão. */
  correcaoPedida?: string | null;
  /** (extra, E34) A conferência está sem dono (devolvida pelo Gestor): quem tocar assume. */
  semDono?: boolean;
};

/** (extra, E34) Enviada ao Gestor, esperando a decisão: o Operador ainda pode editar. */
export type CartaoAguardandoGestor = CartaoFila & { enviadaEm: Date | null };

/** (extra, E34) Decidida: falta guardar. `vencida`: passou do dia da decisão (cartão vermelho, R11-b). */
export type CartaoParaGuardar = CartaoFila & {
  destino: DestinoDoPacote;
  observacao: string | null;
  decisaoVersao: number;
  /** O Operador editou depois da decisão: o "Guardei" espera o Gestor aceitar. */
  editada: boolean;
  analisadaEm: Date | null;
  vencida: boolean;
};

export type RetiradaFila = { id: string; codigo: string; codigoEtiqueta: string; abertaEm: Date };

export type FilaBancada = {
  esperando: CartaoFila[];
  totalEsperando: number;
  continuar: CartaoFila[];
  aguardandoGestor: CartaoAguardandoGestor[];
  paraGuardar: CartaoParaGuardar[];
  retiradas: RetiradaFila[];
};

function cartao(d: ResumoDevolucao): CartaoFila {
  const outras = d.unidades - 1;
  const produto = d.produto ? `${d.produto}${outras > 0 ? ` + ${outras} ${outras === 1 ? 'unidade' : 'unidades'}` : ''}` : null;
  return {
    id: d.id,
    codigo: d.codigo,
    titulo: d.naoIdentificada && d.unidades === 0 ? 'Pacote não identificado' : (produto ?? 'Sem itens cadastrados'),
    chegouEm: d.recebidaEm,
    urgenteML: d.selos.some((s) => s.texto.startsWith(SELO_URGENTE)),
    // (extra, E32) Só espera o Gestor o que não tem unidades: com os produtos informados pelo Operador, tem "Conferir".
    naoIdentificada: d.naoIdentificada && d.unidades === 0,
    foto: d.fotoProduto ?? null,
    selos: selosDaBancada(d.selos),
  };
}

/** Os cartões das devoluções pelos ids (título, foto, selos), na ordem da etapa 2. */
async function cartoes(db: DbOuTx, escopo: Escopo, ids: string[], agora: Date): Promise<CartaoFila[]> {
  if (ids.length === 0) return [];
  const r = await buscarDevolucoes(db, escopo, {}, { ids, ...ordemDaEtapa(2), porPagina: ids.length, agora });
  return r.devolucoes.map(cartao);
}

/** Quantas das 12 fotos de cada devolução já subiram (sem as que falharam ou foram apagadas). */
async function fotosPorDevolucao(db: DbOuTx, ids: string[]): Promise<Map<string, number>> {
  if (ids.length === 0) return new Map();
  const linhas = await db
    .select({ devolucaoId: evidencias.devolucaoId, total: sql<number>`count(distinct ${evidencias.tipo})::int` })
    .from(evidencias)
    .where(
      and(
        inArray(evidencias.devolucaoId, ids),
        isNull(evidencias.itemId),
        inArray(evidencias.tipo, [...FOTOS_DO_PACOTE_V2]),
        notInArray(evidencias.situacaoProcessamento, ['FALHOU', 'APAGADA']),
      ),
    )
    .groupBy(evidencias.devolucaoId);
  return new Map(linhas.map((l) => [l.devolucaoId ?? '', l.total]));
}

/** A conferência é da pessoa: travada com ela, ou (fluxo novo) devolvida pelo Gestor para correção, sem dono. */
function daPessoa(usuarioId: string) {
  return or(eq(devolucoes.conferenteId, usuarioId), and(isNull(devolucoes.conferenteId), eq(devolucoes.fluxoVersao, FLUXO_E34)));
}

/**
 * A fila da Bancada do Operador, só da empresa do escopo (E34, contrato §3.3 e §8.2):
 * - `esperando`: AGUARDANDO_CONFERENCIA, na ordem da etapa 2 do quadro (as urgentes do ML primeiro, depois quem chegou antes);
 * - `continuar`: EM_CONFERENCIA travadas com a pessoa (a do colega não aparece) e, no fluxo novo, as que o Gestor devolveu
 *   para correção (sem dono; o motivo vem no cartão);
 * - `aguardandoGestor` (E34): AGUARDANDO_ANALISE, a enviada há mais tempo primeiro;
 * - `paraGuardar` (E34): AGUARDANDO_GUARDAR, primeiro as vencidas (passou do dia da decisão, R11-b), depois as urgentes do
 *   ML, depois a decidida há mais tempo;
 * - `retiradas`: as retiradas do Full ABERTAS da empresa, as mais antigas primeiro.
 * Nenhuma lista traz o que o Gestor apagou (E29): o escopo já embute o filtro das apagadas.
 */
export async function listarFilaBancada(db: DbOuTx, escopo: Escopo, agora: Date = new Date()): Promise<FilaBancada> {
  const noEscopo = devolucaoNoEscopo(escopo);
  const [minhas, aguardandoIds, analise, guardar, retiradas] = await Promise.all([
    db
      .select({ id: devolucoes.id, correcao: devolucoes.correcaoPedidaMotivo, fluxo: devolucoes.fluxoVersao, conferenteId: devolucoes.conferenteId })
      .from(devolucoes)
      .where(and(eq(devolucoes.status, 'EM_CONFERENCIA'), daPessoa(escopo.usuario.id), noEscopo)),
    db
      .select({ id: devolucoes.id })
      .from(devolucoes)
      .where(and(eq(devolucoes.status, 'AGUARDANDO_CONFERENCIA'), noEscopo)),
    db
      .select({ id: devolucoes.id, enviadaEm: devolucoes.enviadaAnaliseEm })
      .from(devolucoes)
      .where(and(eq(devolucoes.status, 'AGUARDANDO_ANALISE'), noEscopo))
      .orderBy(asc(devolucoes.enviadaAnaliseEm), asc(devolucoes.numero)),
    db
      .select({
        id: devolucoes.id,
        analisadaEm: devolucoes.analisadaEm,
        observacao: devolucoes.analiseObservacao,
        decisaoVersao: devolucoes.decisaoVersao,
        editadaEm: devolucoes.editadaAposDecisaoEm,
      })
      .from(devolucoes)
      .where(and(eq(devolucoes.status, 'AGUARDANDO_GUARDAR'), noEscopo))
      .orderBy(asc(devolucoes.analisadaEm), asc(devolucoes.numero)),
    db
      .select({ id: retiradasFull.id, codigo: retiradasFull.codigo, codigoEtiqueta: retiradasFull.codigoEtiqueta, abertaEm: retiradasFull.recebidaEm })
      .from(retiradasFull)
      .where(and(eq(retiradasFull.situacao, 'ABERTA'), retiradaNoEscopo(escopo)))
      .orderBy(asc(retiradasFull.recebidaEm), asc(retiradasFull.numero)),
  ]);

  const minhasIds = minhas.map((m) => m.id);
  const [esperando, continuarCartoes, outrosCartoes, fotos, destinos] = await Promise.all([
    buscarDevolucoes(db, escopo, {}, { status: ['AGUARDANDO_CONFERENCIA'], ids: aguardandoIds.map((a) => a.id), ...ordemDaEtapa(2), porPagina: LIMITE_ESPERANDO, agora }),
    cartoes(db, escopo, minhasIds, agora),
    cartoes(db, escopo, [...analise.map((a) => a.id), ...guardar.map((g) => g.id)], agora),
    fotosPorDevolucao(db, minhas.filter((m) => m.fluxo === FLUXO_E34).map((m) => m.id)),
    guardar.length === 0
      ? Promise.resolve([])
      : db
          .select({ devolucaoId: itensDevolucao.devolucaoId, destino: itensDevolucao.destino, motivo: itensDevolucao.motivo })
          .from(itensDevolucao)
          .where(inArray(itensDevolucao.devolucaoId, guardar.map((g) => g.id))),
  ]);
  const porId = new Map(outrosCartoes.map((c) => [c.id, c]));

  // "Continuar": na ordem da etapa 2, com a contagem das fotos e a correção pedida pelo Gestor (fluxo novo).
  const continuar = continuarCartoes.map((c) => {
    const m = minhas.find((x) => x.id === c.id);
    return m?.fluxo === FLUXO_E34 ? { ...c, fotosV2: fotos.get(c.id) ?? 0, correcaoPedida: m.correcao, semDono: m.conferenteId === null } : c;
  });
  const aguardandoGestor = analise.flatMap((a) => {
    const c = porId.get(a.id);
    return c ? [{ ...c, enviadaEm: a.enviadaEm }] : [];
  });
  const paraGuardar = guardar
    .flatMap((g) => {
      const c = porId.get(g.id);
      if (!c) return [];
      return [
        {
          ...c,
          destino: destinoDoPacote(destinos.filter((i) => i.devolucaoId === g.id)),
          observacao: g.observacao,
          decisaoVersao: g.decisaoVersao,
          editada: g.editadaEm !== null,
          analisadaEm: g.analisadaEm,
          vencida: guardaVencida(g.analisadaEm, agora),
        },
      ];
    })
    // Vencidas primeiro (R11-b), depois as urgentes do ML; o resto já vem pela data da decisão (ordenação estável).
    .sort((a, b) => Number(b.vencida) - Number(a.vencida) || Number(b.urgenteML) - Number(a.urgenteML));

  return {
    esperando: esperando.devolucoes.map(cartao),
    totalEsperando: esperando.total,
    continuar,
    aguardandoGestor,
    paraGuardar,
    retiradas,
  };
}

/**
 * (extra, E34, R9-8) O contador de cada aba de empresa da Bancada: o que espera a pessoa nela (conferir, continuar, guardar
 * e as retiradas abertas). Só das empresas dadas, que a página já conferiu contra as permitidas.
 */
export async function contagemDaBancada(db: DbOuTx, usuario: UsuarioSessao, empresas: Empresa[]): Promise<Record<string, number>> {
  const saida: Record<string, number> = {};
  for (const empresa of empresas) {
    const escopo = escopoDe(empresa, usuario);
    const [[d], [r]] = await Promise.all([
      db
        .select({ total: count() })
        .from(devolucoes)
        .where(
          and(
            devolucaoNoEscopo(escopo),
            or(
              eq(devolucoes.status, 'AGUARDANDO_CONFERENCIA'),
              eq(devolucoes.status, 'AGUARDANDO_GUARDAR'),
              and(eq(devolucoes.status, 'EM_CONFERENCIA'), daPessoa(usuario.id)),
            ),
          ),
        ),
      db
        .select({ total: count() })
        .from(retiradasFull)
        .where(and(eq(retiradasFull.situacao, 'ABERTA'), retiradaNoEscopo(escopo))),
    ]);
    saida[empresa.id] = d.total + r.total;
  }
  return saida;
}
