import { and, count, eq, gte, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { devolucoes, evidencias, itensDevolucao, itensRetiradaFull, produtos, retiradasFull, usuarios } from '@/db/schema';
import { devolucaoNoEscopo, retiradaNoEscopo } from '@/modules/empresas/escopo';
import type { Escopo } from '@/modules/empresas/tipos';
import { FOTOS_DO_PACOTE_V2 } from '@/modules/midia/dominio';
import { inicioDoDiaSP, mediaMinutos, ordenarNumeros, type NumerosOperador } from './dominio';

/**
 * (extra) Consultas da aba Operador (só Gestor): o que está em andamento agora, o que foi feito num período e os números do
 * dia por operador. Tudo pelo escopo da empresa (devolucaoNoEscopo/retiradaNoEscopo, que já escondem as apagadas).
 */

const POR_PAGINA = 30;
const DIAS_RECENTES = 30;
const DIA_MS = 24 * 60 * 60 * 1000;

export type ItemAgora =
  | {
      tipo: 'DEVOLUCAO';
      id: string;
      codigo: string;
      produto: string | null;
      operadorId: string | null;
      operadorNome: string | null;
      desde: Date | null;
      unidades: number;
      bipadas: number;
      fotos: number;
      correcaoPedida: boolean;
    }
  | {
      tipo: 'RETIRADA';
      id: string;
      codigo: string;
      operadorId: string | null;
      operadorNome: string | null;
      desde: Date | null;
      itens: number;
      quantidade: number;
    };

export type LinhaFeito = {
  tipo: 'DEVOLUCAO' | 'RETIRADA';
  id: string;
  codigo: string;
  operadorId: string | null;
  operadorNome: string | null;
  em: Date;
  bom: number;
  problema: number;
};

const tempo = (d: Date | null) => (d ? d.getTime() : Number.POSITIVE_INFINITY);

async function nomesDe(db: DbOuTx, ids: (string | null)[]): Promise<Map<string, string>> {
  const unicos = [...new Set(ids.filter((i): i is string => !!i))];
  if (unicos.length === 0) return new Map();
  const linhas = await db.select({ id: usuarios.id, nome: usuarios.nome }).from(usuarios).where(inArray(usuarios.id, unicos));
  return new Map(linhas.map((l) => [l.id, l.nome]));
}

/**
 * (extra) Pedido do usuário de 15/12/2026: "em operador deve ficar só operadores com a conta de operadores". Dos ids dados,
 * os de contas com perfil OPERADOR. O trabalho feito por Gestor ou Fiscal (ex.: teste do desenvolvedor) não entra na aba.
 */
async function soOperadores(db: DbOuTx, ids: (string | null)[]): Promise<Set<string>> {
  const unicos = [...new Set(ids.filter((i): i is string => !!i))];
  if (unicos.length === 0) return new Set();
  const linhas = await db
    .select({ id: usuarios.id })
    .from(usuarios)
    .where(and(inArray(usuarios.id, unicos), eq(usuarios.perfil, 'OPERADOR')));
  return new Set(linhas.map((l) => l.id));
}

/** O que está sendo feito agora: devoluções em conferência (inclusive as devolvidas para correção) e retiradas abertas. */
export async function emAndamento(db: DbOuTx, escopo: Escopo): Promise<ItemAgora[]> {
  const todasDevs = await db
    .select({
      id: devolucoes.id,
      codigo: devolucoes.codigo,
      conferenteId: devolucoes.conferenteId,
      desde: devolucoes.conferenciaIniciadaEm,
      correcaoPedidaEm: devolucoes.correcaoPedidaEm,
    })
    .from(devolucoes)
    .where(and(devolucaoNoEscopo(escopo), eq(devolucoes.status, 'EM_CONFERENCIA')));
  const todasRets = await db
    .select({ id: retiradasFull.id, codigo: retiradasFull.codigo, recebidaPor: retiradasFull.recebidaPor, desde: retiradasFull.recebidaEm })
    .from(retiradasFull)
    .where(and(retiradaNoEscopo(escopo), eq(retiradasFull.situacao, 'ABERTA')));
  // (extra) Só o que um Operador está fazendo; a sem dono (devolvida para correção) continua.
  const operadores = await soOperadores(db, [...todasDevs.map((d) => d.conferenteId), ...todasRets.map((r) => r.recebidaPor)]);
  const devs = todasDevs.filter((d) => d.conferenteId === null || operadores.has(d.conferenteId));
  const rets = todasRets.filter((r) => r.recebidaPor === null || operadores.has(r.recebidaPor));

  const idsDev = devs.map((d) => d.id);
  const idsRet = rets.map((r) => r.id);
  const [unidades, fotos, produtosPorDev, itensRet, nomes] = await Promise.all([
    idsDev.length === 0
      ? []
      : db
          .select({
            devolucaoId: itensDevolucao.devolucaoId,
            unidades: count(),
            bipadas: sql<number>`count(${itensDevolucao.eanLido})::int`,
          })
          .from(itensDevolucao)
          .where(inArray(itensDevolucao.devolucaoId, idsDev))
          .groupBy(itensDevolucao.devolucaoId),
    idsDev.length === 0
      ? []
      : db
          .select({ devolucaoId: evidencias.devolucaoId, total: sql<number>`count(distinct ${evidencias.tipo})::int` })
          .from(evidencias)
          .where(
            and(
              inArray(evidencias.devolucaoId, idsDev),
              isNull(evidencias.itemId),
              inArray(evidencias.tipo, [...FOTOS_DO_PACOTE_V2]),
              eq(evidencias.situacaoProcessamento, 'PRONTA'),
            ),
          )
          .groupBy(evidencias.devolucaoId),
    idsDev.length === 0
      ? []
      : db
          .select({ devolucaoId: itensDevolucao.devolucaoId, descricao: produtos.descricao, sku: itensDevolucao.sku })
          .from(itensDevolucao)
          .leftJoin(produtos, eq(produtos.id, itensDevolucao.produtoEsperadoId))
          .where(and(inArray(itensDevolucao.devolucaoId, idsDev), eq(itensDevolucao.unidade, 1))),
    idsRet.length === 0
      ? []
      : db
          .select({ retiradaId: itensRetiradaFull.retiradaId, itens: count(), quantidade: sql<number>`coalesce(sum(${itensRetiradaFull.quantidade}), 0)::int` })
          .from(itensRetiradaFull)
          .where(inArray(itensRetiradaFull.retiradaId, idsRet))
          .groupBy(itensRetiradaFull.retiradaId),
    nomesDe(db, [...devs.map((d) => d.conferenteId), ...rets.map((r) => r.recebidaPor)]),
  ]);
  const porUnidades = new Map(unidades.map((u) => [u.devolucaoId, u]));
  const porFotos = new Map(fotos.map((f) => [f.devolucaoId ?? '', f.total]));
  const porProduto = new Map(produtosPorDev.map((p) => [p.devolucaoId, p.descricao ?? p.sku ?? null]));
  const porItensRet = new Map(itensRet.map((i) => [i.retiradaId, i]));

  const lista: ItemAgora[] = [
    ...devs.map((d): ItemAgora => ({
      tipo: 'DEVOLUCAO',
      id: d.id,
      codigo: d.codigo,
      produto: porProduto.get(d.id) ?? null,
      operadorId: d.conferenteId,
      operadorNome: d.conferenteId ? (nomes.get(d.conferenteId) ?? null) : null,
      desde: d.desde,
      unidades: porUnidades.get(d.id)?.unidades ?? 0,
      bipadas: porUnidades.get(d.id)?.bipadas ?? 0,
      fotos: porFotos.get(d.id) ?? 0,
      correcaoPedida: d.correcaoPedidaEm !== null && d.conferenteId === null,
    })),
    ...rets.map((r): ItemAgora => ({
      tipo: 'RETIRADA',
      id: r.id,
      codigo: r.codigo,
      operadorId: r.recebidaPor,
      operadorNome: r.recebidaPor ? (nomes.get(r.recebidaPor) ?? null) : null,
      desde: r.desde,
      itens: porItensRet.get(r.id)?.itens ?? 0,
      quantidade: porItensRet.get(r.id)?.quantidade ?? 0,
    })),
  ];
  return lista.sort((a, b) => tempo(a.desde) - tempo(b.desde));
}

/** O que foi feito no período (guardado, ou conferido no fluxo antigo), mais recente primeiro, 30 por página. */
export async function feitoNoPeriodo(
  db: DbOuTx,
  escopo: Escopo,
  f: { de: Date; ate: Date; operadorId?: string | null; pagina: number },
): Promise<{ linhas: LinhaFeito[]; total: number }> {
  const devs = await db
    .select({
      id: devolucoes.id,
      codigo: devolucoes.codigo,
      guardadaEm: devolucoes.guardadaEm,
      guardadaPor: devolucoes.guardadaPor,
      conferidaEm: devolucoes.conferidaEm,
      conferenteId: devolucoes.conferenteId,
    })
    .from(devolucoes)
    .where(
      and(
        devolucaoNoEscopo(escopo),
        or(
          and(isNotNull(devolucoes.guardadaEm), gte(devolucoes.guardadaEm, f.de), lte(devolucoes.guardadaEm, f.ate)),
          and(isNull(devolucoes.guardadaEm), gte(devolucoes.conferidaEm, f.de), lte(devolucoes.conferidaEm, f.ate)),
        ),
      ),
    );
  const rets = await db
    .select({
      id: retiradasFull.id,
      codigo: retiradasFull.codigo,
      guardadaEm: retiradasFull.guardadaEm,
      guardadaPor: retiradasFull.guardadaPor,
      concluidaEm: retiradasFull.concluidaEm,
      recebidaPor: retiradasFull.recebidaPor,
    })
    .from(retiradasFull)
    .where(
      and(
        retiradaNoEscopo(escopo),
        or(
          and(isNotNull(retiradasFull.guardadaEm), gte(retiradasFull.guardadaEm, f.de), lte(retiradasFull.guardadaEm, f.ate)),
          and(isNull(retiradasFull.guardadaEm), eq(retiradasFull.situacao, 'CONFERIDA'), gte(retiradasFull.concluidaEm, f.de), lte(retiradasFull.concluidaEm, f.ate)),
        ),
      ),
    );

  type Base = Omit<LinhaFeito, 'operadorNome' | 'bom' | 'problema'>;
  let base: Base[] = [
    ...devs.map((d): Base => ({
      tipo: 'DEVOLUCAO',
      id: d.id,
      codigo: d.codigo,
      operadorId: d.guardadaEm ? d.guardadaPor : d.conferenteId,
      em: (d.guardadaEm ?? d.conferidaEm) as Date,
    })),
    ...rets.map((r): Base => ({
      tipo: 'RETIRADA',
      id: r.id,
      codigo: r.codigo,
      operadorId: r.guardadaEm ? r.guardadaPor : r.recebidaPor,
      em: (r.guardadaEm ?? r.concluidaEm) as Date,
    })),
  ];
  // (extra) Só o que um Operador fez; sem ninguém registrado, a linha continua.
  const operadores = await soOperadores(db, base.map((l) => l.operadorId));
  base = base.filter((l) => l.operadorId === null || operadores.has(l.operadorId));
  if (f.operadorId) base = base.filter((l) => l.operadorId === f.operadorId);
  base.sort((a, b) => b.em.getTime() - a.em.getTime());
  const total = base.length;
  const pagina = base.slice((Math.max(1, f.pagina) - 1) * POR_PAGINA, Math.max(1, f.pagina) * POR_PAGINA);

  const idsDev = pagina.filter((l) => l.tipo === 'DEVOLUCAO').map((l) => l.id);
  const idsRet = pagina.filter((l) => l.tipo === 'RETIRADA').map((l) => l.id);
  const [contDev, contRet, nomes] = await Promise.all([
    idsDev.length === 0
      ? []
      : db
          .select({ id: itensDevolucao.devolucaoId, destino: itensDevolucao.destino, n: count() })
          .from(itensDevolucao)
          .where(inArray(itensDevolucao.devolucaoId, idsDev))
          .groupBy(itensDevolucao.devolucaoId, itensDevolucao.destino),
    idsRet.length === 0
      ? []
      : db
          .select({ id: itensRetiradaFull.retiradaId, destino: itensRetiradaFull.destino, n: sql<number>`coalesce(sum(${itensRetiradaFull.quantidade}), 0)::int` })
          .from(itensRetiradaFull)
          .where(inArray(itensRetiradaFull.retiradaId, idsRet))
          .groupBy(itensRetiradaFull.retiradaId, itensRetiradaFull.destino),
    nomesDe(db, pagina.map((l) => l.operadorId)),
  ]);
  const soma = (linhas: { id: string; destino: string | null; n: number }[], id: string, destino: 'BOM' | 'PROBLEMA') =>
    linhas.filter((l) => l.id === id && l.destino === destino).reduce((t, l) => t + Number(l.n), 0);
  const linhas = pagina.map((l): LinhaFeito => {
    const origem = l.tipo === 'DEVOLUCAO' ? contDev : contRet;
    return {
      ...l,
      operadorNome: l.operadorId ? (nomes.get(l.operadorId) ?? null) : null,
      bom: soma(origem, l.id, 'BOM'),
      problema: soma(origem, l.id, 'PROBLEMA'),
    };
  });
  return { linhas, total };
}

/** Os números de hoje (desde 00:00 de Brasília) por operador: enviadas, guardadas e minutos médios de conferência. */
export async function numerosDoDia(db: DbOuTx, escopo: Escopo, agora: Date): Promise<NumerosOperador[]> {
  const inicio = inicioDoDiaSP(agora);
  const devs = await db
    .select({
      enviadaPor: devolucoes.enviadaAnalisePor,
      enviadaEm: devolucoes.enviadaAnaliseEm,
      guardadaPor: devolucoes.guardadaPor,
      guardadaEm: devolucoes.guardadaEm,
      iniciouEm: devolucoes.conferenciaIniciadaEm,
    })
    .from(devolucoes)
    .where(and(devolucaoNoEscopo(escopo), or(gte(devolucoes.enviadaAnaliseEm, inicio), gte(devolucoes.guardadaEm, inicio))));
  const rets = await db
    .select({
      enviadaPor: retiradasFull.enviadaAnalisePor,
      enviadaEm: retiradasFull.enviadaAnaliseEm,
      guardadaPor: retiradasFull.guardadaPor,
      guardadaEm: retiradasFull.guardadaEm,
    })
    .from(retiradasFull)
    .where(and(retiradaNoEscopo(escopo), or(gte(retiradasFull.enviadaAnaliseEm, inicio), gte(retiradasFull.guardadaEm, inicio))));

  type Acum = { enviadas: number; guardadas: number; duracoes: number[] };
  const porOperador = new Map<string, Acum>();
  const acum = (id: string) => {
    let a = porOperador.get(id);
    if (!a) porOperador.set(id, (a = { enviadas: 0, guardadas: 0, duracoes: [] }));
    return a;
  };
  for (const l of [...devs, ...rets]) {
    if (l.enviadaPor && l.enviadaEm && l.enviadaEm >= inicio) acum(l.enviadaPor).enviadas += 1;
    if (l.guardadaPor && l.guardadaEm && l.guardadaEm >= inicio) acum(l.guardadaPor).guardadas += 1;
  }
  for (const d of devs) {
    // (extra) Após uma correção a devolução mantém o conferenciaIniciadaEm original: a média inclui a espera pelo Gestor (limite aceito, como "conta a última vez").
    if (d.enviadaPor && d.enviadaEm && d.enviadaEm >= inicio && d.iniciouEm) acum(d.enviadaPor).duracoes.push(d.enviadaEm.getTime() - d.iniciouEm.getTime());
  }
  const [nomes, operadores] = await Promise.all([nomesDe(db, [...porOperador.keys()]), soOperadores(db, [...porOperador.keys()])]);
  return ordenarNumeros(
    [...porOperador.entries()].filter(([operadorId]) => operadores.has(operadorId)).map(([operadorId, a]) => ({
      operadorId,
      nome: nomes.get(operadorId) ?? '—',
      enviadas: a.enviadas,
      guardadas: a.guardadas,
      minutosMedioConferencia: mediaMinutos(a.duracoes),
    })),
  );
}

type TrabalhoRecente = { id: string; operadores: (string | null)[] };

/** Devoluções e retiradas dos últimos 30 dias (e as de hoje) com os operadores que mexeram nelas. */
async function trabalhoRecente(db: DbOuTx, escopo: Escopo, agora: Date): Promise<TrabalhoRecente[]> {
  const limite = new Date(Math.min(agora.getTime() - DIAS_RECENTES * DIA_MS, inicioDoDiaSP(agora).getTime()));
  const devs = await db
    .select({
      id: devolucoes.id,
      enviadaPor: devolucoes.enviadaAnalisePor,
      guardadaPor: devolucoes.guardadaPor,
      conferenteId: devolucoes.conferenteId,
    })
    .from(devolucoes)
    .where(
      and(
        devolucaoNoEscopo(escopo),
        or(gte(devolucoes.enviadaAnaliseEm, limite), gte(devolucoes.guardadaEm, limite), and(isNotNull(devolucoes.conferenteId), gte(devolucoes.conferenciaIniciadaEm, limite))),
      ),
    );
  const rets = await db
    .select({ id: retiradasFull.id, enviadaPor: retiradasFull.enviadaAnalisePor, guardadaPor: retiradasFull.guardadaPor, recebidaPor: retiradasFull.recebidaPor })
    .from(retiradasFull)
    .where(and(retiradaNoEscopo(escopo), or(gte(retiradasFull.enviadaAnaliseEm, limite), gte(retiradasFull.guardadaEm, limite), gte(retiradasFull.recebidaEm, limite))));
  return [
    ...devs.map((d) => ({ id: d.id, operadores: [d.enviadaPor, d.guardadaPor, d.conferenteId] })),
    ...rets.map((r) => ({ id: r.id, operadores: [r.enviadaPor, r.guardadaPor, r.recebidaPor] })),
  ];
}

/** Os Operadores (perfil OPERADOR) que trabalharam nos últimos 30 dias na empresa, para o filtro da tela (ordenados pelo nome). */
export async function operadoresRecentes(db: DbOuTx, escopo: Escopo, agora: Date): Promise<{ id: string; nome: string }[]> {
  const trabalho = await trabalhoRecente(db, escopo, agora);
  const operadores = await soOperadores(db, trabalho.flatMap((t) => t.operadores));
  const ids = [...operadores];
  const nomes = await nomesDe(db, ids);
  return ids.map((id) => ({ id, nome: nomes.get(id) ?? '—' })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

/** Os ids de devolução e retirada que entram em `numerosDoDia` e `operadoresRecentes` (só o manifesto do escopo usa). */
export async function idsDoOperadorNoEscopo(db: DbOuTx, escopo: Escopo, agora: Date): Promise<string[]> {
  return (await trabalhoRecente(db, escopo, agora)).map((t) => t.id);
}
