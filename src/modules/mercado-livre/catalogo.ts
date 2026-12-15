import { and, eq, inArray, isNotNull, sql } from 'drizzle-orm';
import { ErroBitbrain } from '@/conectores/marketplace/bitbrain/cliente';
import { ErroML } from '@/conectores/marketplace/mercadolivre/cliente';
import { ErroBuscaSemFim, MAXIMO_POR_LOTE } from '@/conectores/marketplace/mercadolivre/conector';
import { logErroML } from '@/conectores/marketplace/mercadolivre/erros';
import { ErroFormatoML } from '@/conectores/marketplace/mercadolivre/mapeamento';
import type { ConectorMercadoLivre } from '@/conectores/marketplace/mercadolivre/tipos';
import type { DbOuTx } from '@/db/client';
import { contasBitbrain, contasMarketplace, importacoesCatalogoMl } from '@/db/schema';
import { pode } from '@/modules/auth/permissoes';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { gravarEanRepetido, gravarLigacoes, marcarAusentes, type ItemLigacao } from '@/modules/catalogo/anuncios-empresa';
import { empresaDaConta } from '@/modules/empresas/contas';
import type { Fila } from '@/modules/fila/fila';
import { registrarEvento } from '@/modules/historico/eventos';
import { CONTA_MODO_API, criarRitmo, estaParada, INTERVALO_CHAMADAS_MS, NA_FILA_PARADA_APOS_MS, PARADA_APOS_MS, produtosDoAnuncio, STATUS_CATALOGO, type ItemDoAnuncio, type SituacaoCatalogo } from './catalogo-dominio';
import { configML } from './config';
import { contasParaVarrer, marcarContaIndisponivel } from './contas-bitbrain';
import { criarConectorML } from './fabrica-conector';
import { cadastrarProdutosDosAnuncios } from './produtos-anuncio';

/**
 * Catálogo do ML por empresa (extra): o Gestor pede, a tarefa `ml.catalogo` importa os anúncios ativos e pausados de UMA conta
 * (um produto por SKU, uma ligação por empresa) e a agenda semanal pede de novo as contas já importadas. Spec §5 e §12.
 */

export class ErroCatalogo extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = 'ErroCatalogo';
  }
}

export const MENSAGEM_ROTA_RECUSOU = 'A rota do Bitbrain recusou a leitura do catálogo (adendo não publicado ou pedido fora do contrato).';
export const MENSAGEM_BUSCA_SEM_FIM = 'A lista de anúncios do ML não terminou.';
export const MENSAGEM_SEM_RESPOSTA = 'O Mercado Livre não respondeu. Tente de novo mais tarde.';
export const MENSAGEM_FORA_DO_FORMATO = 'O Mercado Livre respondeu fora do formato esperado.';
export const MENSAGEM_PAROU = 'A importação parou. Toque em Importar de novo.';
const MENSAGEM_INCOMPLETA = 'Leitura incompleta: nenhum anúncio foi marcado como sumido.';

/** As contas que a importação lê: as marcadas no modo bitbrain (a mesma lista da varredura); a conta ATIVA no modo api. */
async function contasDaImportacao(db: DbOuTx): Promise<string[]> {
  if (configML().modo === 'bitbrain') return (await contasParaVarrer(db)).map((c) => c.empresa);
  const [ativa] = await db.select({ id: contasMarketplace.id }).from(contasMarketplace).where(and(eq(contasMarketplace.canal, 'MERCADO_LIVRE'), eq(contasMarketplace.situacao, 'ATIVA'))).limit(1);
  return ativa ? [CONTA_MODO_API] : [];
}

/**
 * A trava, uma função só (o pedido do Gestor e a semanal usam): NA_FILA com os contadores zerados, só se a conta não estiver
 * NA_FILA nem RODANDO, ou se estiver parada: RODANDO sem atualização há PARADA_APOS_MS, ou NA_FILA há NA_FILA_PARADA_APOS_MS
 * (a fila roda uma conta por vez: esperar a vez não é parar). Uma instrução só, então dois pedidos juntos não passam os dois.
 */
async function pedirContas(db: DbOuTx, fila: Fila, contas: string[], pedidaPor: UsuarioSessao | null, agora: Date): Promise<{ pedidas: number; emAndamento: number }> {
  let pedidas = 0;
  let emAndamento = 0;
  for (const conta of contas) {
    await db.transaction(async (tx) => {
      const zerado = { total: null, lidos: 0, criados: 0, completados: 0, semSku: 0, erros: 0, vinculos: 0, ausentes: 0, semEanRepetido: 0, mensagem: null, iniciadaEm: null, terminadaEm: null };
      const limiteRodando = new Date(agora.getTime() - PARADA_APOS_MS).toISOString();
      const limiteNaFila = new Date(agora.getTime() - NA_FILA_PARADA_APOS_MS).toISOString();
      const [ganhou] = await tx
        .insert(importacoesCatalogoMl)
        .values({ conta, situacao: 'NA_FILA', pedidaEm: agora, pedidaPor: pedidaPor?.id ?? null, atualizadaEm: agora })
        .onConflictDoUpdate({
          target: importacoesCatalogoMl.conta,
          set: { ...zerado, situacao: 'NA_FILA', pedidaEm: agora, pedidaPor: pedidaPor?.id ?? null, atualizadaEm: agora },
          setWhere: sql`${importacoesCatalogoMl.situacao} not in ('NA_FILA', 'RODANDO')
            or (${importacoesCatalogoMl.situacao} = 'RODANDO' and ${importacoesCatalogoMl.atualizadaEm} <= ${limiteRodando}::timestamptz)
            or (${importacoesCatalogoMl.situacao} = 'NA_FILA' and ${importacoesCatalogoMl.atualizadaEm} <= ${limiteNaFila}::timestamptz)`,
        })
        .returning({ conta: importacoesCatalogoMl.conta });
      if (!ganhou) {
        emAndamento += 1;
        return;
      }
      const pedidaEm = agora.toISOString();
      await fila.enviar('ml.catalogo', { conta, pedidaEm }, { tx, chaveUnica: `${conta}:${pedidaEm}` });
      await registrarEvento(tx, { entidade: 'catalogo_ml', entidadeId: conta, acao: 'ml_catalogo_pedido', usuarioId: pedidaPor?.id ?? null, em: agora });
      pedidas += 1;
    });
  }
  return { pedidas, emAndamento };
}

export async function pedirImportacaoCatalogo(
  db: DbOuTx,
  fila: Fila,
  usuario: UsuarioSessao,
  agora: Date,
): Promise<{ pedidas: number; emAndamento: number; semContas: boolean }> {
  if (!pode(usuario.perfil, 'administrar')) throw new ErroCatalogo('Só o Gestor importa o catálogo do Mercado Livre.');
  const contas = await contasDaImportacao(db);
  if (contas.length === 0) return { pedidas: 0, emAndamento: 0, semContas: true };
  return { ...(await pedirContas(db, fila, contas, usuario, agora)), semContas: false };
}

/** A agenda semanal: só as contas já importadas uma vez e ainda marcadas, pela mesma trava. Devolve quantas pediu. */
export async function reimportarCatalogos(db: DbOuTx, fila: Fila, agora: Date): Promise<number> {
  const marcadas = await contasDaImportacao(db);
  if (marcadas.length === 0) return 0;
  const ja = await db.select({ conta: importacoesCatalogoMl.conta }).from(importacoesCatalogoMl).where(inArray(importacoesCatalogoMl.conta, marcadas));
  const contas = marcadas.filter((c) => ja.some((j) => j.conta === c));
  return (await pedirContas(db, fila, contas, null, agora)).pedidas;
}

type OpcoesImportacao = {
  pedidaEm: string;
  agora: Date;
  ultimaTentativa: boolean;
  intervaloMs?: number;
  esperar?: (ms: number) => Promise<void>;
  /** Só os testes: um conector de mentira no lugar do da fábrica. */
  conector?: ConectorMercadoLivre;
};

/** Erro que não adianta tentar de novo: vira ERRO na linha da conta, sem lançar. Os outros lançam (nova tentativa). */
async function mensagemDefinitiva(db: DbOuTx, conta: string, erro: unknown): Promise<string | null> {
  if (erro instanceof ErroBuscaSemFim) return MENSAGEM_BUSCA_SEM_FIM;
  if (erro instanceof ErroFormatoML) return MENSAGEM_FORA_DO_FORMATO;
  if (erro instanceof ErroBitbrain) {
    if (erro.motivo === 'caminho') return MENSAGEM_ROTA_RECUSOU;
    if (erro.motivo === 'empresa') {
      await marcarContaIndisponivel(db, conta);
      return erro.message;
    }
    if (erro.motivo === 'token') return erro.message;
    if (erro.motivo === 'formato') return erro.message;
    return null;
  }
  if (erro instanceof ErroML && (erro.status === 403 || erro.status === 404)) return `O Mercado Livre recusou a lista de anúncios desta conta (HTTP ${erro.status}).`;
  return null;
}

export async function importarCatalogoDaConta(db: DbOuTx, conta: string, o: OpcoesImportacao): Promise<void> {
  const { agora } = o;
  const pedidaEm = new Date(o.pedidaEm);
  const [atual] = await db.select().from(importacoesCatalogoMl).where(eq(importacoesCatalogoMl.conta, conta));
  if (!atual || atual.pedidaEm.getTime() !== pedidaEm.getTime()) return; // outro pedido (a tarefa antiga que voltou): não mexe

  const daLinha = and(eq(importacoesCatalogoMl.conta, conta), eq(importacoesCatalogoMl.pedidaEm, pedidaEm));
  const atualizar = (set: Partial<typeof importacoesCatalogoMl.$inferInsert>) => db.update(importacoesCatalogoMl).set({ ...set, atualizadaEm: new Date() }).where(daLinha);
  // Nova tentativa da mesma execução: o que se recalcula volta a zero; criados e completados continuam.
  await atualizar({ situacao: 'RODANDO', iniciadaEm: agora, terminadaEm: null, mensagem: null, total: null, lidos: 0, semSku: 0, erros: 0, vinculos: 0, ausentes: 0, semEanRepetido: 0 });

  let erros = 0;
  let semSku = 0;
  let lidos = 0;
  let vinculos = 0;
  // Por execução, não por lote: o mesmo SKU pode vir em anúncios de lotes diferentes e conta uma vez só.
  const skusSemEan = new Set<string>();
  let criados = atual.criados;
  let completados = atual.completados;
  try {
    const empresaId = await empresaDaConta(db, conta === CONTA_MODO_API ? null : conta);
    const conector = o.conector ?? (await criarConectorML(db, conta === CONTA_MODO_API ? {} : { conta }));
    if (!conector) {
      await atualizar({ situacao: 'ERRO', terminadaEm: new Date(), mensagem: 'A conta do Mercado Livre não está disponível.' });
      return;
    }
    const ritmo = criarRitmo(o.intervaloMs ?? INTERVALO_CHAMADAS_MS, o.esperar);

    // 1. Todas as buscas, uma atrás da outra, sem ler lote no meio (o scroll_id vence em 5 min).
    const ids = new Set<string>();
    let total = 0;
    for (const status of STATUS_CATALOGO) {
      const r = await conector.buscarAnunciosDaConta(status, { aoChamar: ritmo });
      total += r.total;
      for (const id of r.ids) ids.add(id);
    }
    let completa = true;
    if (ids.size < total) {
      erros += total - ids.size;
      completa = false;
    }
    await atualizar({ total, erros });

    // 2. Os lotes: cada um numa transação (produtos + ligações + pares de EAN repetido) e a linha da conta atualizada.
    const todos = [...ids];
    for (let i = 0; i < todos.length; i += MAXIMO_POR_LOTE) {
      const pedaco = todos.slice(i, i + MAXIMO_POR_LOTE);
      await ritmo();
      const { anuncios, falhas } = await conector.lerAnunciosEmLote(pedaco);
      const itens: ItemDoAnuncio[] = [];
      for (const a of anuncios) {
        const r = produtosDoAnuncio(a);
        semSku += r.semSku;
        erros += r.invalidos;
        itens.push(...r.itens);
      }
      if (falhas > 0) {
        erros += falhas;
        completa = false;
      }
      await db.transaction(async (tx) => {
        const r = await cadastrarProdutosDosAnuncios(tx, itens.map((x) => x.produto), agora, { catalogo: conta });
        const ligacoes: ItemLigacao[] = [];
        for (const x of itens) {
          const produtoId = r.produtoPorSku.get(x.sku);
          if (produtoId && x.produto.mlItemId) ligacoes.push({ produtoId, mlItemId: x.produto.mlItemId, variacaoId: x.variacaoId, statusMl: x.statusMl });
        }
        vinculos += await gravarLigacoes(tx, empresaId, ligacoes, agora);
        await gravarEanRepetido(tx, empresaId, r.eanRepetido, agora);
        criados += r.criados.length;
        completados += r.completados.length;
        erros += r.semTitulo.length;
        for (const e of r.eanRepetido) skusSemEan.add(e.sku);
      });
      lidos += pedaco.length;
      await atualizar({ lidos, criados, completados, semSku, erros, vinculos, semEanRepetido: skusSemEan.size });
    }

    // 3. Fim: só marca o que sumiu depois de uma leitura completa.
    const ausentes = completa ? await marcarAusentes(db, empresaId, agora, agora) : 0;
    await atualizar({ situacao: 'CONCLUIDA', terminadaEm: new Date(), ausentes, mensagem: completa ? null : MENSAGEM_INCOMPLETA });
  } catch (erro) {
    logErroML('catálogo do ML', erro, { conta });
    const definitiva = await mensagemDefinitiva(db, conta, erro);
    if (definitiva) {
      await atualizar({ situacao: 'ERRO', terminadaEm: new Date(), mensagem: definitiva });
      return;
    }
    if (o.ultimaTentativa) await atualizar({ situacao: 'ERRO', terminadaEm: new Date(), mensagem: MENSAGEM_SEM_RESPOSTA });
    throw erro;
  }
}

export type LinhaCatalogo = {
  conta: string;
  nome: string;
  /** null = a conta ainda não foi importada. */
  situacao: SituacaoCatalogo | null;
  parada: boolean;
  total: number | null;
  lidos: number;
  criados: number;
  completados: number;
  semSku: number;
  erros: number;
  vinculos: number;
  ausentes: number;
  semEanRepetido: number;
  mensagem: string | null;
  terminadaEm: Date | null;
};

/** Para a tela: uma linha por conta que a importação lê (marcadas), com a última execução, e "parada" calculada. */
export async function listarImportacoesCatalogo(db: DbOuTx, agora: Date): Promise<LinhaCatalogo[]> {
  const contas = await contasDaImportacao(db);
  if (contas.length === 0) return [];
  const nomes = new Map((await db.select({ empresa: contasBitbrain.empresa, nome: contasBitbrain.nome }).from(contasBitbrain).where(isNotNull(contasBitbrain.empresa))).map((c) => [c.empresa, c.nome]));
  const linhas = new Map((await db.select().from(importacoesCatalogoMl).where(inArray(importacoesCatalogoMl.conta, contas))).map((l) => [l.conta, l]));
  return contas
    .map((conta) => {
      const l = linhas.get(conta);
      const parada = !!l && estaParada(l.situacao, l.atualizadaEm, agora);
      return {
        conta,
        nome: conta === CONTA_MODO_API ? 'Conta do Mercado Livre' : (nomes.get(conta) ?? conta),
        situacao: l?.situacao ?? null,
        parada,
        total: l?.total ?? null,
        lidos: l?.lidos ?? 0,
        criados: l?.criados ?? 0,
        completados: l?.completados ?? 0,
        semSku: l?.semSku ?? 0,
        erros: l?.erros ?? 0,
        vinculos: l?.vinculos ?? 0,
        ausentes: l?.ausentes ?? 0,
        semEanRepetido: l?.semEanRepetido ?? 0,
        mensagem: parada ? MENSAGEM_PAROU : (l?.mensagem ?? null),
        terminadaEm: l?.terminadaEm ?? null,
      };
    })
    .sort((a, b) => a.nome.localeCompare(b.nome));
}

