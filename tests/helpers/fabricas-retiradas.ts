import { createHash, randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { evidencias, itensRetiradaFull, retiradasFull } from '@/db/schema';
import type { DestinoItem, MotivoItem } from '@/modules/devolucoes/dominio';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { FOTOS_DO_PACOTE_V2, type FotoDoPacoteV2, type SituacaoProcessamento, type TipoEvidencia } from '@/modules/midia/dominio';
import { empresaPadraoTeste } from './fabricas';

/**
 * Melhoria 4: retirada do Full gravada direto no banco (o estado que a melhoria 3 deixa), sem a foto da etiqueta.
 * Não importe aqui nada que use a fila, o armazenamento ou o conector (o e2e importa este arquivo).
 */
export type ItemRetiradaTeste = {
  produtoId?: string | null;
  eanLido?: string | null;
  descricao?: string | null;
  quantidade: number;
  destino?: 'BOM' | 'PROBLEMA' | null;
  motivo?: MotivoItem | null;
  observacao?: string | null;
  /** (extra, E35) Só no fluxo 2: dispensa a foto do Defeito do item. */
  semDefeito?: boolean;
};

async function inserirItens(db: DbOuTx, retiradaId: string, itens: ItemRetiradaTeste[], destinoPadrao: DestinoItem | null): Promise<string[]> {
  const ids: string[] = [];
  for (const item of itens) {
    const destino = item.destino === undefined ? destinoPadrao : item.destino;
    const [linha] = await db
      .insert(itensRetiradaFull)
      .values({
        retiradaId,
        produtoId: item.produtoId ?? null,
        eanLido: item.eanLido ?? null,
        // O banco exige descrição quando o item não tem produto (0013): o teste que só informa o EAN ganha uma.
        descricao: item.descricao ?? (item.produtoId ? null : `Item ${item.eanLido ?? 'sem EAN'}`),
        quantidade: item.quantidade,
        destino,
        motivo: item.motivo ?? (destino === 'PROBLEMA' ? 'AVARIADO' : null),
        observacao: item.observacao ?? null,
        semDefeito: item.semDefeito ?? false,
      })
      .returning({ id: itensRetiradaFull.id });
    ids.push(linha.id);
  }
  return ids;
}

/**
 * Retirada do fluxo ANTIGO (E30): `fluxoVersao: 1` explícito (desde a 0027 o default do banco é 2), como as retiradas que já
 * existiam na produção antes da E35.
 */
export async function criarRetiradaTeste(
  db: DbOuTx,
  usuario: UsuarioSessao,
  opcoes: { itens: ItemRetiradaTeste[]; concluidaEm?: Date | null; etiqueta?: string; empresaId?: string },
): Promise<{ id: string; codigo: string }> {
  const concluidaEm = opcoes.concluidaEm ?? null;
  const [r] = await db
    .insert(retiradasFull)
    .values({
      codigoEtiqueta: opcoes.etiqueta ?? `FULL-TESTE-${Date.now().toString(36)}`,
      recebidaPor: usuario.id,
      empresaId: opcoes.empresaId ?? (await empresaPadraoTeste(db)),
      recebidaEm: concluidaEm ?? new Date(),
      situacao: concluidaEm ? 'CONFERIDA' : 'ABERTA',
      concluidaEm,
      fluxoVersao: 1,
    })
    .returning({ id: retiradasFull.id, codigo: retiradasFull.codigo });
  // (E30) Sem escolha: a retirada Conferida vale Bom (como o backfill da 0020); a Aberta fica "não decidido".
  await inserirItens(db, r.id, opcoes.itens, concluidaEm ? 'BOM' : null);
  return r;
}

/** (extra, E35) Os estados da retirada do fluxo 2. */
export type EstadoRetiradaV2 = 'ABERTA' | 'AGUARDANDO_ANALISE' | 'AGUARDANDO_GUARDAR' | 'CONFERIDA';

export type OpcoesRetiradaV2 = {
  /** Padrão: ABERTA. */
  situacao?: EstadoRetiradaV2;
  /** Padrão: 2 itens sem cadastro (quantidades 1 e 2). */
  itens?: ItemRetiradaTeste[];
  empresaId?: string;
  etiqueta?: string;
  /**
   * 'todas': a foto da etiqueta da retirada e as 12 de cada item (sem o Defeito no item "Sem defeito"); 'nenhuma': sem fotos.
   * Padrão: 'nenhuma' na ABERTA, 'todas' nos outros estados (o envio exige as fotos).
   */
  fotos?: 'todas' | 'nenhuma';
  /** Situação de processamento das fotos criadas. Padrão: PRONTA (com caminho e hash final). */
  situacaoFotos?: SituacaoProcessamento;
  /**
   * (extra, 11/12) Com 'todas', também o Vídeo de Prova de cada item (com a configuração "Sempre", o envio o exige). Padrão:
   * sem vídeo (os testes de antes contam só as fotos).
   */
  video?: boolean;
  /**
   * A decisão do Gestor (a partir de AGUARDANDO_GUARDAR): um destino para todos ou um por item, na ordem dos itens. Problema
   * sem motivo ganha AVARIADO. Padrão: BOM. O `destino` dado em `itens` vence.
   */
  decisao?: DestinoItem | { destino: DestinoItem; motivo?: MotivoItem }[];
  /** Quem enviou e guardou (padrão: `usuario`). */
  operador?: UsuarioSessao;
  /** Quem decidiu (padrão: nenhum, `analisada_por` nulo). */
  gestor?: UsuarioSessao;
  enviadaAnaliseEm?: Date;
  /** Padrão: agora. Ontem = a guarda está vencida (cartão vermelho). */
  analisadaEm?: Date;
  /** A foto GUARDADO (padrão: só na CONFERIDA). */
  guardado?: boolean;
};

export type RetiradaV2Teste = {
  id: string;
  codigo: string;
  itens: string[];
  fotos: {
    etiqueta: string | null;
    /** Por id do item: o id de cada uma das 12 criadas. */
    porItem: Record<string, Partial<Record<FotoDoPacoteV2, string>>>;
    /** (extra, 11/12) Por id do item: o id do Vídeo de Prova (só com `video`). */
    videoPorItem: Record<string, string>;
    guardado: string | null;
  };
};

/** Uma evidência falsa da retirada (sem arquivo), com hash final distinto por foto quando PRONTA. */
export async function fotoRetiradaTeste(
  db: DbOuTx,
  p: { retiradaId: string; itemId?: string | null; tipo: TipoEvidencia; situacao?: SituacaoProcessamento; usuarioId?: string | null },
): Promise<string> {
  const id = randomUUID();
  const situacao = p.situacao ?? 'PRONTA';
  const pronta = situacao === 'PRONTA';
  // (extra, 11/12) O Vídeo de Prova do item da retirada é um vídeo.
  const video = p.tipo === 'VIDEO_PROVA';
  await db.insert(evidencias).values({
    id,
    retiradaId: p.retiradaId,
    itemRetiradaId: p.itemId ?? null,
    tipo: p.tipo,
    tipoConteudo: video ? 'video/mp4' : 'image/jpeg',
    caminho: pronta ? `evidencias/${p.retiradaId}/${id}.${video ? 'mp4' : 'jpg'}` : null,
    provedor: pronta ? 'disco' : null,
    tamanhoOriginal: 1000,
    tamanho: pronta ? 900 : null,
    sha256Original: createHash('sha256').update(`original-${id}`).digest('hex'),
    sha256Final: pronta ? createHash('sha256').update(`final-${id}`).digest('hex') : null,
    situacaoProcessamento: situacao,
    idCliente: randomUUID(),
    enviadoPor: p.usuarioId ?? null,
    processadoEm: pronta ? new Date() : null,
  });
  return id;
}

/**
 * (extra, E35) Retirada do fluxo 2 gravada direto no banco, no estado pedido, para as frentes testarem sem depender da chave
 * `FLUXO_DAS_RETIRADAS`: itens, fotos falsas por item e da etiqueta, envio, decisão (`analisadaEm`, `decisaoVersao` 1),
 * "Guardei" (`guardadaEm`, `concluidaEm`, `entrouNaPlanilhaEm` no Bom) e a foto GUARDADO. Sem eventos do histórico.
 */
export async function criarRetiradaV2(db: DbOuTx, usuario: UsuarioSessao, o: OpcoesRetiradaV2 = {}): Promise<RetiradaV2Teste> {
  const situacao = o.situacao ?? 'ABERTA';
  const ordem: EstadoRetiradaV2[] = ['ABERTA', 'AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR', 'CONFERIDA'];
  const alcancou = (e: EstadoRetiradaV2) => ordem.indexOf(situacao) >= ordem.indexOf(e);
  const agora = new Date();
  const operador = o.operador ?? usuario;
  const enviadaEm = o.enviadaAnaliseEm ?? agora;
  const analisadaEm = o.analisadaEm ?? agora;
  const [r] = await db
    .insert(retiradasFull)
    .values({
      codigoEtiqueta: o.etiqueta ?? `FULL-V2-${randomUUID().slice(0, 8)}`,
      recebidaPor: usuario.id,
      recebidaEm: agora,
      empresaId: o.empresaId ?? (await empresaPadraoTeste(db)),
      fluxoVersao: 2,
    })
    .returning({ id: retiradasFull.id, codigo: retiradasFull.codigo });

  const itensPedidos = o.itens ?? [
    { descricao: 'Item 1 da retirada', eanLido: '7890000000011', quantidade: 1 },
    { descricao: 'Item 2 da retirada', eanLido: '7890000000028', quantidade: 2 },
  ];
  const decisao = o.decisao ?? 'BOM';
  const decidido = (indice: number): { destino: DestinoItem; motivo: MotivoItem | null } => {
    const d = typeof decisao === 'string' ? { destino: decisao } : (decisao[indice] ?? { destino: 'BOM' as const });
    return { destino: d.destino, motivo: d.destino === 'PROBLEMA' ? (d.motivo ?? 'AVARIADO') : null };
  };
  const itensComDecisao = itensPedidos.map((item, i) => (alcancou('AGUARDANDO_GUARDAR') && item.destino === undefined ? { ...item, ...decidido(i) } : item));
  const itens = await inserirItens(db, r.id, itensComDecisao, null);

  const fotos: RetiradaV2Teste['fotos'] = { etiqueta: null, porItem: {}, videoPorItem: {}, guardado: null };
  const modo = o.fotos ?? (alcancou('AGUARDANDO_ANALISE') ? 'todas' : 'nenhuma');
  const situacaoFotos = o.situacaoFotos ?? 'PRONTA';
  if (modo === 'todas') {
    fotos.etiqueta = await fotoRetiradaTeste(db, { retiradaId: r.id, tipo: 'FOTO_1_ETIQUETA', situacao: situacaoFotos, usuarioId: operador.id });
    for (const [i, itemId] of itens.entries()) {
      fotos.porItem[itemId] = {};
      for (const tipo of FOTOS_DO_PACOTE_V2) {
        if (tipo === 'PROD_DEFEITO' && itensPedidos[i].semDefeito) continue;
        fotos.porItem[itemId][tipo] = await fotoRetiradaTeste(db, { retiradaId: r.id, itemId, tipo, situacao: situacaoFotos, usuarioId: operador.id });
      }
      if (o.video) {
        fotos.videoPorItem[itemId] = await fotoRetiradaTeste(db, { retiradaId: r.id, itemId, tipo: 'VIDEO_PROVA', situacao: situacaoFotos, usuarioId: operador.id });
      }
    }
  }
  if (o.guardado ?? alcancou('CONFERIDA')) {
    fotos.guardado = await fotoRetiradaTeste(db, { retiradaId: r.id, tipo: 'GUARDADO', situacao: situacaoFotos, usuarioId: operador.id });
  }

  if (situacao !== 'ABERTA') {
    await db
      .update(retiradasFull)
      .set({
        situacao,
        enviadaAnaliseEm: enviadaEm,
        enviadaAnalisePor: operador.id,
        dadosVersao: 1,
        ...(alcancou('AGUARDANDO_GUARDAR') ? { analisadaEm, analisadaPor: o.gestor?.id ?? null, decisaoVersao: 1 } : {}),
        ...(alcancou('CONFERIDA') ? { guardadaEm: agora, guardadaPor: operador.id, concluidaEm: agora } : {}),
      })
      .where(eq(retiradasFull.id, r.id));
    if (alcancou('CONFERIDA')) {
      // Como o "Guardei": só o Bom entra na planilha Volta ao armazém.
      await db
        .update(itensRetiradaFull)
        .set({ entrouNaPlanilhaEm: agora })
        .where(and(eq(itensRetiradaFull.retiradaId, r.id), eq(itensRetiradaFull.destino, 'BOM')));
    }
  }
  return { ...r, itens, fotos };
}
