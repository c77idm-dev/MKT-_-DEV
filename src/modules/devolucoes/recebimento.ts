import { and, asc, desc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { devolucoes, empresas, eventosHistorico, itensDevolucao } from '@/db/schema';
import { ehUuid } from '@/lib/uuid';
import { devolucaoVisivel } from '@/modules/apagadas/filtro';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { empresasDoUsuario, exigirAcessoDevolucao } from '@/modules/empresas/acesso';
import { ErroEmpresa } from '@/modules/empresas/tipos';
import { registrarEvento } from '@/modules/historico/eventos';
import { codigoInterno, MENSAGEM_CODIGO_INTERNO } from './codigo-interno';
import { FLUXO_DAS_NOVAS, type Canal, type StatusDevolucao } from './dominio';
import { ErroDevolucao } from './erros';
import { padraoRastreioDoEnvioML, pedidosDoCodigo } from './etiqueta-ml';
import { normalizarRastreio } from './rastreio';
import { chavePedido, codigosAtivosPorPedido } from './criar';
import { resolverProdutosInformados, type ProdutoInformado } from './produtos-informados';
import { exigirTransicao } from './transicoes';

/**
 * A leitura na recepção registra a chegada nesses status: o pendente e, desde a emenda E25 (extra), o pacote que o ML
 * mandou de volta do armazém dele ("No CD do marketplace").
 */
const A_RECEBER: StatusDevolucao[] = ['PENDENTE_CHEGADA', 'NO_CD_MARKETPLACE'];
/** Pacote que chegou numa devolução nesses status precisa de decisão do Gestor. */
const BLOQUEADAS: StatusDevolucao[] = ['CANCELADA', 'EXTRAVIADA'];
const MENSAGEM_PERFIL = 'Seu perfil não pode registrar o recebimento de pacotes.';

/**
 * (extra, E25) Por qual outro número da etiqueta do ML o código lido achou a devolução. Sem ele (campo ausente), foi pelo
 * rastreio, como sempre.
 */
export type AchadaPor = 'PEDIDO_ML' | 'ENVIO_ML';

/**
 * `codigosDoPedido` (extra, E27): achadas pelo número do pedido, os códigos de todas as devoluções do pedido, em qualquer
 * status. A câmera do Recebimento os compara com o cartão verde na tela (outro código da mesma etiqueta não o troca).
 */
export type ResultadoRecebimento =
  /** `doArmazemML` (extra, E25): os códigos que estavam "No CD do marketplace"; só aparece quando há algum. */
  | { tipo: 'recebidas'; codigos: string[]; em: Date; achadaPor?: AchadaPor; doArmazemML?: string[] }
  | { tipo: 'ja_recebida'; codigo: string; status: StatusDevolucao; recebidaEm: Date | null; achadaPor?: AchadaPor; codigosDoPedido?: string[] }
  | { tipo: 'bloqueada'; codigo: string; status: StatusDevolucao; achadaPor?: AchadaPor; codigosDoPedido?: string[] }
  /**
   * (extra, E27) Achadas pelo número do pedido do ML: nada é registrado. `ids` (e `codigos`, na mesma ordem) são as
   * devoluções do pedido que esperam o pacote (Pendente de chegada ou No CD), na ordem do número; a tela mostra a ficha
   * (ou a lista) e a pessoa toca na que chegou ("Dar chegada", `darChegadaPeloPedido`).
   */
  | { tipo: 'escolher'; codigoLido: string; ids: string[]; codigos: string[]; codigosDoPedido: string[]; achadaPor: 'PEDIDO_ML' }
  | { tipo: 'nao_encontrada'; rastreio: string }
  /**
   * (extra, E34, contrato §3.4) O pacote é de outra empresa que a pessoa acessa: nada é registrado; a tela diz "Este pacote
   * é da empresa X" e oferece "Trocar para X".
   */
  | { tipo: 'outra_empresa'; codigo: string; empresa: { id: string; nome: string } }
  /**
   * (extra, E34, R2 e decisão 3) O pacote espera a chegada e ainda não tem empresa (o balde "A classificar" dos dados
   * antigos): nada é registrado; a tela pergunta "De qual empresa?" e lê de novo com a resposta.
   */
  | { tipo: 'escolher_empresa'; rastreio: string; codigos: string[] };

/** Uma devolução achada por uma regra, em qualquer status. */
export type DevolucaoAchada = { id: string; codigo: string; status: StatusDevolucao; empresaId: string | null };
type Candidata = DevolucaoAchada;

/**
 * (extra, E34) A empresa da tela do Recebimento: a ativa (campo oculto do formulário; o servidor confere o acesso) e, para o
 * pacote do balde, a resposta do "De qual empresa?". Sem este contexto (chamadas antigas e do sistema), não filtra.
 */
export type EmpresaDoRecebimento = { ativaId: string; paraBalde?: string | null };

/** O que a pessoa enxerga das empresas na recepção: as permitidas, as que recebem registro novo e o balde. */
type VisaoEmpresas = { ativaId: string; permitidas: Map<string, string>; paraEscrever: string[]; balde: string | null; paraBalde: string | null };

async function visaoEmpresas(db: DbOuTx, usuario: UsuarioSessao, e: EmpresaDoRecebimento): Promise<VisaoEmpresas> {
  const lista = await empresasDoUsuario(db, usuario);
  const [b] = await db.select({ id: empresas.id }).from(empresas).where(eq(empresas.aClassificar, true)).limit(1);
  const paraEscrever = lista.filter((x) => x.ativa && !x.aClassificar).map((x) => x.id);
  if (!lista.some((x) => x.id === e.ativaId)) throw new ErroEmpresa('Empresa não encontrada.');
  if (e.paraBalde && !paraEscrever.includes(e.paraBalde)) throw new ErroEmpresa('Esta empresa não recebe registros novos. Escolha outra.');
  return { ativaId: e.ativaId, permitidas: new Map(lista.map((x) => [x.id, x.nome])), paraEscrever, balde: b?.id ?? null, paraBalde: e.paraBalde ?? null };
}

function doBalde(v: VisaoEmpresas, d: Candidata): boolean {
  return d.empresaId === null || d.empresaId === v.balde;
}

/**
 * (extra, E34) Separa as achadas pela empresa: as da empresa ativa; as do balde que esperam a chegada (R2: a recepção as
 * acha e pergunta a empresa); as de outra empresa permitida. As de empresa sem acesso (e as do balde que não esperam mais
 * o pacote) somem: para a pessoa, o código é desconhecido.
 */
function separarPorEmpresa(v: VisaoEmpresas, achadas: Candidata[]) {
  const daAtiva = achadas.filter((d) => d.empresaId === v.ativaId && !doBalde(v, d));
  const doBaldePendentes = achadas.filter((d) => doBalde(v, d) && A_RECEBER.includes(d.status));
  const deOutra = achadas.filter((d) => !doBalde(v, d) && d.empresaId !== v.ativaId && v.permitidas.has(d.empresaId ?? ''));
  return { daAtiva, doBaldePendentes, deOutra };
}

/** A empresa que recebe o pacote do balde: a resposta do "De qual empresa?" ou, com uma empresa só, ela (sem pergunta). */
function empresaParaOBalde(v: VisaoEmpresas): string | null {
  if (v.paraBalde) return v.paraBalde;
  return v.paraEscrever.length === 1 ? v.paraEscrever[0] : null;
}

/** A de outra empresa, mais recente: "Este pacote é da empresa X". */
function respostaOutraEmpresa(v: VisaoEmpresas, deOutra: Candidata[]): ResultadoRecebimento {
  const d = deOutra[deOutra.length - 1];
  const empresaId = d.empresaId ?? '';
  return { tipo: 'outra_empresa', codigo: d.codigo, empresa: { id: empresaId, nome: v.permitidas.get(empresaId) ?? '' } };
}

function rastreioOuErro(bruto: string): string {
  const rastreio = normalizarRastreio(bruto);
  if (!rastreio) throw new ErroDevolucao('Leia ou digite o código de rastreamento.');
  if (rastreio.length > 60) throw new ErroDevolucao('Código de rastreamento longo demais.');
  return rastreio;
}

async function maisRecentePorRastreio(db: DbOuTx, rastreio: string) {
  const [linha] = await db
    .select({ id: devolucoes.id, codigo: devolucoes.codigo, status: devolucoes.status, recebidaEm: devolucoes.recebidaEm, empresaId: devolucoes.empresaId })
    .from(devolucoes)
    .where(and(eq(devolucoes.rastreio, rastreio), devolucaoVisivel))
    .orderBy(desc(devolucoes.numero))
    .limit(1);
  return linha ?? null;
}

/** A mais recente (pelo número) entre as achadas, relida agora: outra leitura pode ter acabado de registrar a chegada. */
async function maisRecenteEntre(db: DbOuTx, ids: string[]) {
  const [linha] = await db
    .select({ codigo: devolucoes.codigo, status: devolucoes.status, recebidaEm: devolucoes.recebidaEm })
    .from(devolucoes)
    .where(and(inArray(devolucoes.id, ids), devolucaoVisivel))
    .orderBy(desc(devolucoes.numero))
    .limit(1);
  return linha ?? null;
}

/**
 * As devoluções de uma regra, em qualquer status, na ordem fixa do número. (extra, E29) A apagada não é achada: a
 * leitura dela dá "não encontrada".
 */
function candidatas(db: DbOuTx, condicao: SQL): Promise<Candidata[]> {
  // Ordem fixa: duas transações travam as linhas na mesma ordem, sem deadlock.
  return db
    .select({ id: devolucoes.id, codigo: devolucoes.codigo, status: devolucoes.status, empresaId: devolucoes.empresaId })
    .from(devolucoes)
    .where(and(condicao, devolucaoVisivel))
    .orderBy(asc(devolucoes.numero));
}

/** As regras 2 e 3 olham só as devoluções do Mercado Livre: no resto do sistema o pedido só é único por (canal, pedido). */
function doML(condicao: SQL): SQL {
  return and(eq(devolucoes.canal, 'MERCADO_LIVRE'), condicao)!;
}

/**
 * Regra 2 da E25: as devoluções do ML com este número de pedido, em qualquer status, na ordem do número. Vale o elemento
 * de `pedidos_externos` igual ao código ou, com 15 dígitos, igual a "2" + código; só código feito só de dígitos (senão,
 * nenhuma). (extra, E27) O Conferir pacote e a Retirada do Full usam a mesma busca.
 */
export function devolucoesDoPedidoML(db: DbOuTx, codigo: string): Promise<DevolucaoAchada[]> {
  const pedidos = pedidosDoCodigo(codigo);
  if (pedidos.length === 0) return Promise.resolve([]);
  // `&&` usa o índice GIN devolucoes_pedidos_externos_gin (junto com o filtro do canal); cada pedido guardado é
  // comparado inteiro.
  return candidatas(
    db,
    doML(
      sql`${devolucoes.pedidosExternos} && ARRAY[${sql.join(
        pedidos.map((p) => sql`${p}`),
        sql`, `,
      )}]::text[]`,
    ),
  );
}

/**
 * Onde o código lido aparece. A primeira regra que achar alguma devolução, em qualquer status, decide:
 * 1. o rastreio exato (como sempre), em qualquer canal;
 * 2. (extra, E25) só para código feito só de dígitos: o número do pedido do ML, inteiro, em `pedidos_externos` das
 *    devoluções do ML (`devolucoesDoPedidoML`);
 * 3. (extra, E25) idem: o número do envio do ML dentro do rastreio do Mercado Envios das devoluções do ML.
 */
async function procurar(db: DbOuTx, codigo: string): Promise<{ achadas: Candidata[]; achadaPor?: AchadaPor }> {
  const porRastreio = await candidatas(db, eq(devolucoes.rastreio, codigo));
  if (porRastreio.length > 0) return { achadas: porRastreio };
  const porPedido = await devolucoesDoPedidoML(db, codigo);
  if (porPedido.length > 0) return { achadas: porPedido, achadaPor: 'PEDIDO_ML' };
  const padrao = padraoRastreioDoEnvioML(codigo);
  if (padrao) {
    // A expressão vai como parâmetro (o código já é só de dígitos). Sem índice: percorre a tabela, o que só acontece
    // quando o rastreio e o pedido não acharam nada.
    const porEnvio = await candidatas(db, doML(sql`${devolucoes.rastreio} ~ ${padrao}`));
    if (porEnvio.length > 0) return { achadas: porEnvio, achadaPor: 'ENVIO_ML' };
  }
  return { achadas: [] };
}

/**
 * (extra, E27) O que fazer com as devoluções achadas pelo número do pedido: as que esperam o pacote vão para a escolha
 * da pessoa (nada é registrado sozinho); sem nenhuma esperando, a mais recente diz se o pacote já chegou ou se está
 * bloqueada (como na E25).
 */
async function escolhaDoPedido(db: DbOuTx, achadas: Candidata[], codigoLido: string): Promise<ResultadoRecebimento> {
  const codigosDoPedido = achadas.map((d) => d.codigo);
  const esperando = achadas.filter((d) => A_RECEBER.includes(d.status));
  if (esperando.length > 0) {
    return { tipo: 'escolher', codigoLido, ids: esperando.map((d) => d.id), codigos: esperando.map((d) => d.codigo), codigosDoPedido, achadaPor: 'PEDIDO_ML' };
  }
  const atual = await maisRecenteEntre(db, achadas.map((d) => d.id));
  if (!atual) return { tipo: 'nao_encontrada', rastreio: codigoLido };
  // Releitura: a devolução pode ter voltado a esperar o pacote entre a busca e agora; a pessoa lê de novo.
  if (A_RECEBER.includes(atual.status)) throw new ErroDevolucao('A situação desta devolução mudou agora. Leia o pacote de novo.');
  if (BLOQUEADAS.includes(atual.status)) return { tipo: 'bloqueada', codigo: atual.codigo, status: atual.status, achadaPor: 'PEDIDO_ML', codigosDoPedido };
  return { tipo: 'ja_recebida', codigo: atual.codigo, status: atual.status, recebidaEm: atual.recebidaEm, achadaPor: 'PEDIDO_ML', codigosDoPedido };
}

/**
 * Recepção física (spec §6.2): o rastreio lido move a devolução de "Pendente de chegada" para
 * "Aguardando conferência" e registra data, hora e usuário. É a única coisa que move a etapa 1 (spec §5.2).
 * (extra, E25) O pacote "No CD do marketplace" que o ML mandou de volta também chega por aqui; o evento guarda isso.
 * (extra, E25) Sem nenhum rastreio igual, o código só de dígitos é procurado como número do pedido e do envio do ML
 * (`procurar`); todas as devoluções achadas que ainda não chegaram são recebidas juntas, como no rastreio repetido.
 * (extra, E27) Menos pelo número do pedido: aí nada é registrado sozinho. A resposta é `escolher`, com as devoluções do
 * pedido que esperam o pacote, e a chegada só é registrada quando a pessoa toca numa delas (`darChegadaPeloPedido`).
 *
 * Duas leituras simultâneas (dois celulares): dentro da transação o status é relido com trava (SELECT … FOR UPDATE),
 * então só uma leitura registra a chegada e grava o evento; a outra recebe `ja_recebida`. A mesma releitura cobre a
 * sincronização do ML que, entre a busca e o registro, troca "Pendente de chegada" e "No CD do marketplace" entre si:
 * vale o status de agora.
 */
export async function receberPorRastreio(
  db: DbOuTx,
  rastreioBruto: string,
  usuario: UsuarioSessao,
  agora: Date = new Date(),
  /** (extra, E34, contrato §3.4 e R2) A empresa da tela; com ela, a busca respeita as empresas da pessoa. */
  empresa?: EmpresaDoRecebimento,
): Promise<ResultadoRecebimento> {
  exigirTransicao({ de: 'PENDENTE_CHEGADA', para: 'AGUARDANDO_CONFERENCIA', ator: usuario.perfil }, MENSAGEM_PERFIL);
  const rastreio = rastreioOuErro(rastreioBruto);
  const busca = await procurar(db, rastreio);
  const achadaPor = busca.achadaPor;
  let achadas = busca.achadas;
  // (extra, E34) A empresa que recebe as achadas do balde que esperavam a chegada (atribuída sob a trava, R2).
  let empresaDoBalde: string | null = null;
  if (empresa && achadas.length > 0) {
    const v = await visaoEmpresas(db, usuario, empresa);
    const { daAtiva, doBaldePendentes, deOutra } = separarPorEmpresa(v, achadas);
    if (daAtiva.length > 0) achadas = daAtiva;
    else if (doBaldePendentes.length > 0) {
      if (achadaPor !== 'PEDIDO_ML') {
        empresaDoBalde = empresaParaOBalde(v);
        if (!empresaDoBalde) return { tipo: 'escolher_empresa', rastreio, codigos: doBaldePendentes.map((d) => d.codigo) };
      }
      achadas = doBaldePendentes;
    } else if (deOutra.length > 0) return respostaOutraEmpresa(v, deOutra);
    else achadas = [];
  }
  if (achadas.length === 0) return { tipo: 'nao_encontrada', rastreio };
  if (achadaPor === 'PEDIDO_ML') return escolhaDoPedido(db, achadas, rastreio);
  const comoAchou = achadaPor ? { achadaPor } : {};
  // O evento guarda o código lido: no campo `rastreio` quando foi o rastreio, como sempre; senão, com a regra que achou.
  const lido = achadaPor ? { codigoLido: rastreio, achadaPor } : { rastreio };

  const aReceber = achadas.filter((d) => A_RECEBER.includes(d.status));
  if (aReceber.length > 0) {
    const recebidas = await db.transaction(async (tx) => {
      const feitas: { codigo: string; doArmazemML: boolean }[] = [];
      for (const d of aReceber) {
        // O status de agora, com trava: outra leitura pode ter acabado de registrar a chegada (fica a dela), e a
        // sincronização do ML pode ter trocado Pendente e No CD entre si, ou cancelado (fica para o fallback).
        const [linha] = await tx
          .select({ status: devolucoes.status, empresaId: devolucoes.empresaId })
          .from(devolucoes)
          .where(and(eq(devolucoes.id, d.id), devolucaoVisivel))
          .for('update');
        if (!linha || !A_RECEBER.includes(linha.status)) continue;
        // (extra, E34, R2) A do balde só recebe a empresa se continua sem dono (relida com a trava).
        if (empresaDoBalde && linha.empresaId !== d.empresaId) continue;
        const de = linha.status;
        exigirTransicao({ de, para: 'AGUARDANDO_CONFERENCIA', ator: usuario.perfil }, MENSAGEM_PERFIL);
        const [atualizada] = await tx
          .update(devolucoes)
          .set({
            status: 'AGUARDANDO_CONFERENCIA',
            recebidaEm: agora,
            recebidaPor: usuario.id,
            atualizadaEm: agora,
            ...(empresaDoBalde ? { empresaId: empresaDoBalde } : {}),
          })
          .where(and(eq(devolucoes.id, d.id), eq(devolucoes.status, de)))
          .returning({ id: devolucoes.id, codigo: devolucoes.codigo });
        if (!atualizada) continue; // não acontece com a trava; fica por segurança
        const doArmazemML = de === 'NO_CD_MARKETPLACE';
        await registrarEvento(tx, {
          entidade: 'devolucao',
          entidadeId: atualizada.id,
          acao: 'recebida',
          de,
          para: 'AGUARDANDO_CONFERENCIA',
          usuarioId: usuario.id,
          dados: { ...lido, ...(doArmazemML ? { voltouDoArmazemML: true } : {}), ...(empresaDoBalde ? { empresaAtribuida: empresaDoBalde } : {}) },
          em: agora,
        });
        feitas.push({ codigo: atualizada.codigo, doArmazemML });
      }
      return feitas;
    });
    if (recebidas.length > 0) {
      const doArmazemML = recebidas.filter((r) => r.doArmazemML).map((r) => r.codigo);
      return {
        tipo: 'recebidas',
        codigos: recebidas.map((r) => r.codigo),
        em: agora,
        ...comoAchou,
        ...(doArmazemML.length > 0 ? { doArmazemML } : {}),
      };
    }
  }

  const atual = await maisRecenteEntre(db, achadas.map((d) => d.id));
  if (!atual) return { tipo: 'nao_encontrada', rastreio };
  // Defensivo: nada foi registrado e a devolução está esperando o pacote de novo, ou seja, o status mudou agora. Dizer
  // "Este pacote já chegou" seria falso (a chegada não foi registrada).
  if (A_RECEBER.includes(atual.status)) throw new ErroDevolucao('A situação desta devolução mudou agora. Leia o pacote de novo.');
  if (BLOQUEADAS.includes(atual.status)) return { tipo: 'bloqueada', codigo: atual.codigo, status: atual.status, ...comoAchou };
  return { tipo: 'ja_recebida', codigo: atual.codigo, status: atual.status, recebidaEm: atual.recebidaEm, ...comoAchou };
}

/**
 * (extra, E27) Só o número do pedido do ML (o campo da etiqueta amarela na Retirada do Full): a regra 2 da E25, sem o
 * rastreio nem o número do envio. Nada é registrado; a resposta é a mesma do Recebimento pelo pedido.
 */
export async function procurarPeloPedidoML(
  db: DbOuTx,
  codigoBruto: string,
  usuario: UsuarioSessao,
  /** (extra, E34) A empresa da tela, como no `receberPorRastreio`. */
  empresa?: EmpresaDoRecebimento,
): Promise<ResultadoRecebimento> {
  exigirTransicao({ de: 'PENDENTE_CHEGADA', para: 'AGUARDANDO_CONFERENCIA', ator: usuario.perfil }, MENSAGEM_PERFIL);
  const codigo = normalizarRastreio(codigoBruto);
  if (!codigo) throw new ErroDevolucao('Digite o número do pedido.');
  if (pedidosDoCodigo(codigo).length === 0) throw new ErroDevolucao('O número do pedido tem só algarismos.');
  let achadas = await devolucoesDoPedidoML(db, codigo);
  if (empresa && achadas.length > 0) {
    const v = await visaoEmpresas(db, usuario, empresa);
    const { daAtiva, doBaldePendentes, deOutra } = separarPorEmpresa(v, achadas);
    const mantidas = new Set([...daAtiva, ...doBaldePendentes].map((d) => d.id));
    if (mantidas.size > 0) achadas = achadas.filter((d) => mantidas.has(d.id));
    else if (deOutra.length > 0) return respostaOutraEmpresa(v, deOutra);
    else achadas = [];
  }
  if (achadas.length === 0) return { tipo: 'nao_encontrada', rastreio: codigo };
  return escolhaDoPedido(db, achadas, codigo);
}

/**
 * (extra, E27) "Dar chegada": registra a chegada de UMA devolução, a que a pessoa tocou na ficha (ou na lista) das
 * devoluções achadas pelo número do pedido. Mantém as garantias da E25: o status é relido com trava (SELECT … FOR
 * UPDATE) e vale o de agora (Pendente de chegada ou No CD → Aguardando conferência); de dois toques (dois celulares) só
 * um registra, e o outro recebe `ja_recebida`; Cancelada e Extraviada ficam bloqueadas.
 *
 * O id vem da tela: a devolução precisa ser do ML e ter o pedido lido (o número inteiro, como na busca). Assim um id de
 * outra devolução nunca registra a chegada.
 *
 * Histórico: a ação continua `recebida`, com `codigoLido` e `achadaPor: 'PEDIDO_ML'`, `voltouDoArmazemML` quando estava
 * No CD e `retiradaFull` (o código RF-…) quando a chegada veio da etiqueta amarela da Retirada do Full.
 */
export async function darChegadaPeloPedido(
  db: DbOuTx,
  /** `empresaId` (extra, E34): a empresa da tela, conferida por quem chama; a devolução do balde a recebe (R2). */
  p: { devolucaoId: string; codigoLido: string; retiradaFull?: string; empresaId?: string },
  usuario: UsuarioSessao,
  agora: Date = new Date(),
): Promise<ResultadoRecebimento> {
  exigirTransicao({ de: 'PENDENTE_CHEGADA', para: 'AGUARDANDO_CONFERENCIA', ator: usuario.perfil }, MENSAGEM_PERFIL);
  const codigoLido = normalizarRastreio(p.codigoLido);
  const pedidos = pedidosDoCodigo(codigoLido);
  if (pedidos.length === 0) throw new ErroDevolucao('Leia o número do pedido de novo.');
  if (!ehUuid(p.devolucaoId)) throw new ErroDevolucao('Devolução não encontrada.');
  return db.transaction(async (tx): Promise<ResultadoRecebimento> => {
    const [linha] = await tx
      .select({
        codigo: devolucoes.codigo,
        status: devolucoes.status,
        canal: devolucoes.canal,
        pedidos: devolucoes.pedidosExternos,
        recebidaEm: devolucoes.recebidaEm,
        empresaId: devolucoes.empresaId,
      })
      .from(devolucoes)
      .where(and(eq(devolucoes.id, p.devolucaoId), devolucaoVisivel))
      .for('update');
    if (!linha) throw new ErroDevolucao('Devolução não encontrada.');
    // (extra, E34) Com a empresa da tela: a do balde recebe a empresa; a de outra empresa não recebe a chegada daqui.
    let atribuir: string | null = null;
    if (p.empresaId) {
      const [balde] = await tx.select({ id: empresas.id }).from(empresas).where(eq(empresas.aClassificar, true)).limit(1);
      const doBaldeAgora = linha.empresaId === null || linha.empresaId === balde?.id;
      if (doBaldeAgora) atribuir = p.empresaId;
      else if (linha.empresaId !== p.empresaId) {
        await exigirAcessoDevolucao(tx, usuario, p.devolucaoId);
        throw new ErroDevolucao(`${linha.codigo} é de outra empresa. Troque a empresa para dar a chegada.`);
      }
    }
    if (linha.canal !== 'MERCADO_LIVRE' || !linha.pedidos.some((x) => pedidos.includes(x))) {
      throw new ErroDevolucao('Esta devolução não é deste pedido. Leia o número do pedido de novo.');
    }
    if (BLOQUEADAS.includes(linha.status)) return { tipo: 'bloqueada', codigo: linha.codigo, status: linha.status, achadaPor: 'PEDIDO_ML' };
    if (!A_RECEBER.includes(linha.status)) {
      return { tipo: 'ja_recebida', codigo: linha.codigo, status: linha.status, recebidaEm: linha.recebidaEm, achadaPor: 'PEDIDO_ML' };
    }
    const de = linha.status;
    exigirTransicao({ de, para: 'AGUARDANDO_CONFERENCIA', ator: usuario.perfil }, MENSAGEM_PERFIL);
    await tx
      .update(devolucoes)
      .set({ status: 'AGUARDANDO_CONFERENCIA', recebidaEm: agora, recebidaPor: usuario.id, atualizadaEm: agora, ...(atribuir ? { empresaId: atribuir } : {}) })
      .where(and(eq(devolucoes.id, p.devolucaoId), eq(devolucoes.status, de)));
    const doArmazemML = de === 'NO_CD_MARKETPLACE';
    await registrarEvento(tx, {
      entidade: 'devolucao',
      entidadeId: p.devolucaoId,
      acao: 'recebida',
      de,
      para: 'AGUARDANDO_CONFERENCIA',
      usuarioId: usuario.id,
      dados: {
        codigoLido,
        achadaPor: 'PEDIDO_ML',
        ...(doArmazemML ? { voltouDoArmazemML: true } : {}),
        ...(p.retiradaFull ? { retiradaFull: p.retiradaFull } : {}),
        ...(atribuir ? { empresaAtribuida: atribuir } : {}),
      },
      em: agora,
    });
    return {
      tipo: 'recebidas',
      codigos: [linha.codigo],
      em: agora,
      achadaPor: 'PEDIDO_ML',
      ...(doArmazemML ? { doArmazemML: [linha.codigo] } : {}),
    };
  });
}

/**
 * (extra, revisão da E29) A devolução pelo código DEV (o do sistema, que não está na etiqueta): o Recebimento diz onde ela
 * está, sem registrar nada. A apagada não é achada.
 */
export async function devolucaoPeloCodigo(db: DbOuTx, codigo: string) {
  const [d] = await db
    .select({
      codigo: devolucoes.codigo,
      status: devolucoes.status,
      naoIdentificada: devolucoes.naoIdentificada,
      conferenteId: devolucoes.conferenteId,
      // (extra, E32) Com unidades (o Operador informou os produtos), a não identificada já pode ser conferida.
      unidades: sql<number>`(select count(*)::int from itens_devolucao i where i.devolucao_id = devolucoes.id)`,
    })
    .from(devolucoes)
    .where(and(eq(devolucoes.codigo, codigo), devolucaoVisivel))
    .limit(1);
  return d ?? null;
}

/**
 * (extra, E32) O que o Operador informa ao receber um pacote desconhecido: os produtos (EAN e quantidade, já validados) e,
 * opcionalmente, o número do pedido do marketplace, guardado só como referência.
 */
export type ProdutosDoPacote = { itens: ProdutoInformado[]; pedido?: string };

/**
 * Rastreio sem cadastro (spec §6.2): nasce em "Aguardando conferência", marcada como não identificada, sem canal.
 * (extra, E31) `canal`: o marketplace que o Operador escolheu ("De onde veio este pacote?"); sem ele ("Não sei") fica vazio.
 * Sem `produtos` o pacote continua sem unidades: o Gestor liga ao pedido e às unidades antes da conferência.
 * (extra, E32) Com `produtos` (o Operador informa EAN e quantidade), a devolução já nasce com uma unidade por peça e a
 * conferência pode começar: a marca "Não identificada" fica até o Gestor ligar o pedido (ele não recria as unidades). O
 * evento é `recebimento_sem_cadastro_produtos_informados`. O pedido informado, se houver e o canal não for o ML (que a
 * sincronização liga sozinha), vai para `pedidos_externos` só como referência: nada é ligado a outra devolução.
 * (extra, revisão da E29) O código do sistema (DEV-… ou RF-…) não vira não identificada.
 */
export async function criarNaoIdentificada(
  db: DbOuTx,
  rastreioBruto: string,
  usuario: UsuarioSessao,
  /** (extra, E34) A empresa dona do pacote, conferida por quem chama (`exigirAcessoEmpresa` com `escrita`). */
  empresaId: string,
  agora: Date = new Date(),
  canal: Canal | null = null,
  produtos?: ProdutosDoPacote,
): Promise<NaoIdentificadaCriada> {
  exigirPodeRegistrarNaoIdentificada(usuario);
  const rastreio = rastreioOuErro(rastreioBruto);
  if (codigoInterno(rastreio)) throw new ErroDevolucao(MENSAGEM_CODIGO_INTERNO);
  const pedido = pedidoInformado(produtos);
  return db.transaction(async (tx) => {
    // Trava por rastreio, espaço 1 (a gestão de usuários usa o 2); sem índice único: várias devoluções podem dividir um rastreio). Serializa duas leituras
    // simultâneas de um código novo: a segunda enxerga a linha da primeira e recusa.
    await tx.execute(sql`select pg_advisory_xact_lock(1, hashtext(${rastreio}))`);
    const existente = await maisRecentePorRastreio(tx, rastreio);
    if (existente) {
      // (extra, E34) A de outra empresa: sem acesso a ela, o código não aparece (a existência não vaza).
      if (existente.empresaId !== empresaId) {
        try {
          await exigirAcessoDevolucao(tx, usuario, existente.id);
        } catch (erro) {
          if (erro instanceof ErroEmpresa) throw new ErroDevolucao('Este rastreio já está cadastrado em outra empresa. Fale com o Gestor.');
          throw erro;
        }
      }
      throw new ErroDevolucao(`Já existe a devolução ${existente.codigo} com este rastreio. Registre a chegada por ela.`);
    }
    return gravarNaoIdentificada(tx, { rastreio, usuario, empresaId, agora, canal, produtos, pedido, doEvento: { rastreio } });
  });
}

/** O que a criação da não identificada devolve. `jaRegistrada` (extra, E40): o mesmo envio repetido achou a que já existia. */
export type NaoIdentificadaCriada = { id: string; codigo: string; unidades: number; pedidoJaTem?: string; jaRegistrada?: true };

function exigirPodeRegistrarNaoIdentificada(usuario: UsuarioSessao): void {
  exigirTransicao(
    { de: null, para: 'AGUARDANDO_CONFERENCIA', ator: usuario.perfil, naoIdentificada: true },
    'Seu perfil não pode registrar um pacote não identificado.',
  );
}

/** O pedido opcional que o Operador anotou (E32), sem espaços nas pontas; até 60 caracteres. */
function pedidoInformado(produtos: ProdutosDoPacote | undefined): string {
  const pedido = produtos?.pedido?.trim() ?? '';
  if (pedido.length > 60) throw new ErroDevolucao('Número do pedido: no máximo 60 caracteres.');
  return pedido;
}

/**
 * A gravação da não identificada (a linha, as unidades e o evento), dentro da transação de quem chama, depois das travas
 * dele: a do rastreio (`criarNaoIdentificada`) ou a do envio sem número (`criarSemNumero`). `doEvento`: o que identifica o
 * pacote no evento (o rastreio; ou, no sem número, a marca e a chave do envio).
 */
async function gravarNaoIdentificada(
  tx: DbOuTx,
  p: {
    rastreio: string | null;
    usuario: UsuarioSessao;
    empresaId: string;
    agora: Date;
    canal: Canal | null;
    produtos: ProdutosDoPacote | undefined;
    pedido: string;
    doEvento: Record<string, unknown>;
  },
): Promise<NaoIdentificadaCriada> {
  const { rastreio, usuario, empresaId, agora, canal, produtos, pedido } = p;
  const guardarPedido = pedido !== '' && canal !== null && canal !== 'MERCADO_LIVRE';
  const resolvidos = produtos ? await resolverProdutosInformados(tx, produtos.itens) : [];
  const pedidoJaTem = guardarPedido && canal ? (await codigosAtivosPorPedido(tx, [{ canal, pedido }])).get(chavePedido(canal, pedido)) : undefined;
  const [criada] = await tx
    .insert(devolucoes)
    .values({
      origem: 'MANUAL',
      canal,
      rastreio,
      empresaId,
      fluxoVersao: FLUXO_DAS_NOVAS,
      status: 'AGUARDANDO_CONFERENCIA',
      naoIdentificada: true,
      ...(guardarPedido ? { pedidosExternos: [pedido] } : {}),
      criadoPor: usuario.id,
      criadaEm: agora,
      recebidaEm: agora,
      recebidaPor: usuario.id,
      atualizadaEm: agora,
    })
    .returning({ id: devolucoes.id, codigo: devolucoes.codigo });
  const linhas = resolvidos.flatMap((r) => Array.from({ length: r.quantidade }, () => ({ sku: r.sku, produtoEsperadoId: r.produtoId })));
  if (linhas.length > 0) {
    await tx.insert(itensDevolucao).values(linhas.map((l, i) => ({ devolucaoId: criada.id, unidade: i + 1, sku: l.sku, produtoEsperadoId: l.produtoEsperadoId })));
  }
  await registrarEvento(tx, {
    entidade: 'devolucao',
    entidadeId: criada.id,
    acao: linhas.length > 0 ? ACAO_COM_PRODUTOS : ACAO_SEM_PRODUTOS,
    de: null,
    para: 'AGUARDANDO_CONFERENCIA',
    usuarioId: usuario.id,
    dados: {
      ...p.doEvento,
      ...(canal ? { canal } : {}),
      ...(linhas.length > 0
        ? {
            unidades: linhas.length,
            produtos: resolvidos.map((r) => ({ ean: r.ean, quantidade: r.quantidade, sku: r.sku, semCadastro: r.semCadastro, codigoUsado: r.codigoUsado })),
            ...(pedido ? { pedidoInformado: pedido } : {}),
          }
        : {}),
    },
    em: agora,
  });
  return { ...criada, unidades: linhas.length, ...(pedidoJaTem ? { pedidoJaTem } : {}) };
}

const ACAO_SEM_PRODUTOS = 'criada_nao_identificada';
const ACAO_COM_PRODUTOS = 'recebimento_sem_cadastro_produtos_informados';
export const MENSAGEM_ENVIO_SEM_NUMERO = 'Não deu para registrar. Toque em "Pacote sem nenhum número" de novo.';

/**
 * (extra, E40; Suporte nº 132, operador do armazém, 16/12/2026: "as vezes chega devolução aqui no armazen que nao tem nenhum
 * numero de identificação, seria bom se tivesse como nos darmos entrada - conferir eles - fazer todo o procedimento de fotos e
 * videos e depois o gestor ligar eles com venda certa e empresa.") O pacote sem nenhum número: o mesmo caminho do código
 * desconhecido (E31 e E32: marketplace, produtos, chegada e conferência), mas SEM rastreio (a coluna fica vazia, como na
 * devolução cadastrada à mão sem rastreio; sem migração). O que identifica o pacote é o código DEV, que o Operador escreve nele.
 *
 * Sem rastreio não há a trava por rastreio da E32: o toque duplo e o reenvio são barrados pela chave do envio (`idEnvio`), um
 * UUID que a tela cria ao tocar em "Pacote sem nenhum número". Sob a trava consultiva dessa chave (espaço 1, como a do
 * rastreio), o evento da criação com a mesma chave e a mesma pessoa devolve a devolução que já existe (`jaRegistrada`), sem
 * criar outra. A busca usa o índice (acao, em) do histórico e só olha os dois eventos da não identificada.
 */
export async function criarSemNumero(
  db: DbOuTx,
  idEnvio: string,
  usuario: UsuarioSessao,
  /** A empresa do "De qual empresa?", conferida por quem chama (`exigirAcessoEmpresa` com `escrita`). */
  empresaId: string,
  agora: Date = new Date(),
  canal: Canal | null = null,
  produtos?: ProdutosDoPacote,
): Promise<NaoIdentificadaCriada> {
  exigirPodeRegistrarNaoIdentificada(usuario);
  if (!ehUuid(idEnvio)) throw new ErroDevolucao(MENSAGEM_ENVIO_SEM_NUMERO);
  const chave = idEnvio.toLowerCase();
  const pedido = pedidoInformado(produtos);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(1, hashtext(${`sem-numero:${chave}`}))`);
    const [repetido] = await tx
      .select({ id: devolucoes.id, codigo: devolucoes.codigo })
      .from(eventosHistorico)
      .innerJoin(devolucoes, sql`${devolucoes.id}::text = ${eventosHistorico.entidadeId}`)
      .where(
        and(
          inArray(eventosHistorico.acao, [ACAO_SEM_PRODUTOS, ACAO_COM_PRODUTOS]),
          eq(eventosHistorico.entidade, 'devolucao'),
          eq(eventosHistorico.usuarioId, usuario.id),
          sql`${eventosHistorico.dados}->>'idEnvio' = ${chave}`,
        ),
      )
      .limit(1);
    if (repetido) {
      const [{ unidades }] = await tx
        .select({ unidades: sql<number>`count(*)::int` })
        .from(itensDevolucao)
        .where(eq(itensDevolucao.devolucaoId, repetido.id));
      return { ...repetido, unidades, jaRegistrada: true };
    }
    return gravarNaoIdentificada(tx, { rastreio: null, usuario, empresaId, agora, canal, produtos, pedido, doEvento: { semNumero: true, idEnvio: chave } });
  });
}
