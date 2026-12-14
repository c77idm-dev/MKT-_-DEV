import { ROTULO_RESUMO_DECISAO, resumoDaDecisao } from '@/modules/analise/dominio';
import { ROTULO_DESTINO, ROTULO_MOTIVO, type DestinoItem, type MotivoItem } from '@/modules/devolucoes/dominio';
import { ehTipoEvidencia, ROTULO_EVIDENCIA } from '@/modules/midia/dominio';
import { ROTULO_SITUACAO_RETIRADA, SITUACOES_RETIRADA, type SituacaoRetirada } from './dominio';

/**
 * (extra, 11/12) O rótulo dos eventos que, na retirada, não podem usar o rótulo geral: o `empresa_alterada` é o mesmo da
 * devolução, cujo rótulo fala de "devolução". Usado pela linha do tempo e pelo histórico do fluxo antigo.
 */
export const ROTULOS_SO_DA_RETIRADA: Record<string, string> = {
  empresa_alterada: 'Empresa da retirada alterada (Gestor)',
};

function nomeDaEmpresa(v: unknown): string | null {
  if (!v || typeof v !== 'object') return null;
  const nome = (v as { nome?: unknown }).nome;
  return typeof nome === 'string' && nome.trim() !== '' ? nome.trim() : null;
}

/** (extra, 11/12) "Empresa mudada de IDMSHOP para GENERAL — motivo" (sem empresa antes: o balde "A classificar"). */
function textoDaEmpresaAlterada(dados: Record<string, unknown>): string {
  const de = nomeDaEmpresa(dados.antes) ?? 'A classificar';
  const para = nomeDaEmpresa(dados.depois) ?? 'outra empresa';
  const motivo = textoLivre(dados.motivo);
  return `Empresa mudada de ${de} para ${para}${motivo ? ` — ${motivo}` : ''}`;
}

type EstadoDestino = { destino?: DestinoItem | null; motivo?: MotivoItem | null; observacao?: string | null };

function texto(e: EstadoDestino | undefined): string {
  if (!e?.destino) return 'sem destino';
  const motivo = e.destino === 'PROBLEMA' && e.motivo && e.motivo in ROTULO_MOTIVO ? ` (${ROTULO_MOTIVO[e.motivo]})` : '';
  return `${ROTULO_DESTINO[e.destino]}${motivo}`;
}

/**
 * (extra, E30) A linha de detalhe do evento de destino no histórico da retirada: qual item e o que ficou decidido (e,
 * na troca do Gestor, o que era antes). `nomeDoItem` devolve a descrição do item pelo id (vazio se ele já foi removido).
 */
export function detalheDoEventoRetirada(acao: string, dados: Record<string, unknown> | null, nomeDoItem: (itemId: string) => string | null): string | null {
  if (!dados) return null;
  if (acao === 'empresa_alterada') return textoDaEmpresaAlterada(dados);
  const nome = typeof dados.itemId === 'string' ? nomeDoItem(dados.itemId) : null;
  const com = (texto: string) => (nome ? `${nome}: ${texto}` : texto);
  // (extra, bipar pelo SKU) O produto bipado pelo SKU diz como foi lido; pelo EAN (ou evento antigo, sem o campo) não diz nada.
  if (acao === 'retirada_full_item_incluido' || acao === 'retirada_full_quantidade_alterada') {
    return dados.codigoUsado === 'SKU' ? (nome ? `${nome} (lido pelo SKU)` : '(lido pelo SKU)') : null;
  }
  if (acao === 'retirada_full_item_dividido') {
    const nova = dados.novaLinha as (EstadoDestino & { quantidade?: number }) | undefined;
    const qtd = nova?.quantidade ?? 0;
    const unidades = `${qtd} ${qtd === 1 ? 'unidade' : 'unidades'}`;
    // (extra, E35) No fluxo 2 a linha nova nasce sem destino (o Gestor decide cada uma).
    if (!nova?.destino) return com(`separado: ${unidades} numa linha nova`);
    return com(`dividido: ${unidades} para ${texto(nova)}`);
  }
  // (extra, 14/12) "Fone: pedido 2000…", "Fone: pedido trocado de A para B" ou "Fone: pedido tirado (era A)".
  if (acao === 'retirada_full_pedido_ml_alterado') {
    const antes = textoLivre(dados.antes);
    const depois = textoLivre(dados.depois);
    if (depois) return com(antes ? `pedido trocado de ${antes} para ${depois}` : `pedido ${depois}`);
    return antes ? com(`pedido tirado (era ${antes})`) : null;
  }
  if (acao === 'retirada_full_itens_juntados') {
    const depois = dados.depois as { quantidade?: number } | undefined;
    return com(`linhas juntadas (${depois?.quantidade ?? 0} ${depois?.quantidade === 1 ? 'unidade' : 'unidades'})`);
  }
  if (acao !== 'retirada_full_destino_decidido' && acao !== 'retirada_destino_trocado') return null;
  const depois = texto(dados.depois as EstadoDestino | undefined);
  const antes = acao === 'retirada_destino_trocado' || (dados.antes as EstadoDestino | undefined)?.destino ? texto(dados.antes as EstadoDestino | undefined) : null;
  const mudanca = antes ? `de ${antes} para ${depois}` : depois;
  return nome ? `${nome}: ${mudanca}` : mudanca;
}

// --- (extra, E35) A linha do tempo da retirada (plano §8): o detalhe de cada evento, lido só dos campos conhecidos. ---

type Dados = Record<string, unknown> | null;
type ItemDecidido = { itemId?: string; destino: DestinoItem | null; motivo: MotivoItem | null };

const ROTULO_FOTO_ETIQUETA = 'Etiqueta da retirada';

function textoLivre(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
}

function numero(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

function rotuloDaFotoRetirada(tipo: unknown): string | null {
  if (tipo === 'FOTO_1_ETIQUETA') return ROTULO_FOTO_ETIQUETA;
  return typeof tipo === 'string' && ehTipoEvidencia(tipo) ? ROTULO_EVIDENCIA[tipo] : null;
}

function itensDe(v: unknown): ItemDecidido[] {
  return Array.isArray(v) ? (v.filter((u) => u && typeof u === 'object') as ItemDecidido[]) : [];
}

/** "Estoque Bom", "Estoque Problema (Avariado)" ou "Mista: 1 Bom, 1 Problema" (por item). */
export function textoDaDecisaoRetirada(itens: ItemDecidido[]): string | null {
  const resumo = resumoDaDecisao(itens.map((i) => i.destino ?? null));
  if (!resumo) return null;
  if (resumo === 'MISTA') {
    const bom = itens.filter((i) => i.destino === 'BOM').length;
    const problema = itens.filter((i) => i.destino === 'PROBLEMA').length;
    return `${ROTULO_RESUMO_DECISAO.MISTA}: ${bom} Bom, ${problema} Problema`;
  }
  const motivos = [...new Set(itens.filter((i) => i.destino === 'PROBLEMA' && i.motivo && i.motivo in ROTULO_MOTIVO).map((i) => ROTULO_MOTIVO[i.motivo as MotivoItem]))];
  return `${ROTULO_DESTINO[resumo]}${motivos.length > 0 ? ` (${motivos.join(', ')})` : ''}`;
}

/** A foto e, se for de um item, o nome dele: "Etiq. 2 (Fone)". */
function fotoComItem(tipo: unknown, itemId: unknown, nomeDoItem: (itemId: string) => string | null): string | null {
  const foto = rotuloDaFotoRetirada(tipo);
  if (!foto) return null;
  const nome = typeof itemId === 'string' ? nomeDoItem(itemId) : null;
  return nome ? `${foto} (${nome})` : foto;
}

/** "foto:PROD_FRENTE:item <id>" ou "foto:FOTO_1_ETIQUETA" (o formato de `aoMudarRetirada`). */
function textoDoCampoRetirada(campo: string, nomeDoItem: (itemId: string) => string | null): string {
  const [tipo, foto, item] = campo.split(':', 3);
  if (tipo !== 'foto') return 'dados';
  const itemId = item?.startsWith('item ') ? item.slice('item '.length) : null;
  return fotoComItem(foto, itemId, nomeDoItem) ?? 'foto';
}

function ehSituacaoRetirada(texto: string | null): texto is SituacaoRetirada {
  return texto !== null && (SITUACOES_RETIRADA as readonly string[]).includes(texto);
}

/**
 * O complemento de um evento na linha do tempo da retirada (`linhaDoTempoRetirada`), com o nome do item quando o evento é de
 * um item. Só campos conhecidos de cada ação: a visão do Operador não vaza o que a lista branca esconde.
 */
export function detalheDaLinhaDoTempoRetirada(
  e: { acao: string; de: string | null; para: string | null; dados: Dados },
  nomeDoItem: (itemId: string) => string | null,
): string | null {
  const d = e.dados ?? {};
  const partes: string[] = [];
  const doItem = detalheDoEventoRetirada(e.acao, e.dados, nomeDoItem);
  if (doItem) partes.push(doItem);
  switch (e.acao) {
    case 'retirada_full_enviada_para_analise': {
      const itens = numero(d.itens);
      if (itens > 0) partes.push(`${itens} ${itens === 1 ? 'item' : 'itens'}`);
      if (numero(d.fotos) > 0) partes.push(`${numero(d.fotos)} fotos`);
      // (extra, 11/12) O Vídeo de Prova de cada item.
      if (numero(d.videos) > 0) partes.push(`${numero(d.videos)} ${numero(d.videos) === 1 ? 'vídeo' : 'vídeos'}`);
      break;
    }
    case 'retirada_full_analise_decidida': {
      const decisao = textoDaDecisaoRetirada(itensDe(d.porItem));
      if (decisao) partes.push(decisao);
      break;
    }
    case 'retirada_full_analise_decisao_alterada': {
      const depois = d.depois && typeof d.depois === 'object' ? (d.depois as { itens?: unknown }) : {};
      const decisao = textoDaDecisaoRetirada(itensDe(depois.itens));
      if (decisao) partes.push(`Agora: ${decisao}`);
      break;
    }
    case 'retirada_full_correcao_pedida': {
      const fotos = Array.isArray(d.fotosRecusadas)
        ? d.fotosRecusadas
            .map((f) => (f && typeof f === 'object' ? fotoComItem((f as { tipo?: unknown }).tipo, (f as { itemId?: unknown }).itemId, nomeDoItem) : null))
            .filter((x): x is string => x !== null)
        : [];
      if (fotos.length > 0) partes.push(`Refazer: ${fotos.join(', ')}`);
      break;
    }
    case 'retirada_full_editada_pelo_operador': {
      const campos = Array.isArray(d.campos) ? d.campos.filter((c): c is string => typeof c === 'string').map((c) => textoDoCampoRetirada(c, nomeDoItem)) : [];
      if (campos.length > 0) partes.push(`Refez: ${campos.join(', ')}`);
      if (d.aposDecisao === true) partes.push('(depois da decisão)');
      break;
    }
    case 'retirada_full_guardada': {
      const resumo = [
        numero(d.unidadesBom) > 0 ? `${numero(d.unidadesBom)} no Estoque Bom` : null,
        numero(d.unidadesProblema) > 0 ? `${numero(d.unidadesProblema)} no Estoque Problema` : null,
      ].filter((x): x is string => x !== null);
      if (resumo.length > 0) partes.push(resumo.join(', '));
      break;
    }
    case 'evidencia_enviada':
    case 'evidencia_refeita':
    case 'evidencia_removida':
    case 'evidencia_falhou':
    case 'evidencia_processada': {
      const foto = fotoComItem(d.tipo, d.itemId, nomeDoItem);
      if (foto) partes.push(`"${foto}"`);
      break;
    }
  }
  if (ehSituacaoRetirada(e.para) && e.de !== e.para) {
    partes.push(`${ehSituacaoRetirada(e.de) ? `${ROTULO_SITUACAO_RETIRADA[e.de]} → ` : ''}${ROTULO_SITUACAO_RETIRADA[e.para]}`);
  }
  // (extra, 11/12) No `empresa_alterada` o motivo já vem no texto da mudança.
  const motivo = e.acao === 'empresa_alterada' ? null : textoLivre(d.motivo);
  if (motivo) partes.push(`Motivo: ${motivo}`);
  const observacao = e.acao === 'retirada_full_analise_decidida' || e.acao === 'retirada_full_analise_decisao_alterada' ? textoLivre(d.observacao) : null;
  if (observacao) partes.push(`Obs.: "${observacao}"`);
  return partes.length > 0 ? partes.join(' · ') : null;
}
