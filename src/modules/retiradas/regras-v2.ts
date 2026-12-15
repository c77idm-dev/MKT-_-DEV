/**
 * (extra, E35) Regras puras da retirada do Full no fluxo 2 (o mesmo processo da devolução): 12 fotos por item, o Gestor
 * decide Estoque Bom ou Estoque Problema por item ((extra, 11/12) e o Vídeo de Prova por item). Também rodam no celular (a tela mostra o que falta antes de enviar), então
 * este arquivo só importa vocabulário. Arquivo da Frente 0 (congelado); as frentes A e B usam.
 */
import { videoExigido } from '@/modules/conferencia/regras';
import type { VideoObrigatorio } from '@/modules/configuracoes/dominio';
import { DESTINOS_ITEM, type DestinoItem, type MotivoItem } from '@/modules/devolucoes/dominio';
import { FOTOS_DO_PACOTE_V2, type FotoDoPacoteV2, type TipoEvidencia } from '@/modules/midia/dominio';
import { MOTIVOS_PROBLEMA_RETIRADA, TAMANHO_OBSERVACAO } from './dominio';

/** As fotos exigidas de um item (D2): as 12; "Sem defeito" (coluna `itens_retirada_full.sem_defeito`) dispensa o Defeito. */
export function fotosExigidasDoItem(p: { semDefeito: boolean }): FotoDoPacoteV2[] {
  return FOTOS_DO_PACOTE_V2.filter((t) => !(t === 'PROD_DEFEITO' && p.semDefeito));
}

/** "Fotos n de 12" do item: cada tipo das 12 conta uma vez (etiqueta da retirada, GUARDADO e CHAT não contam). */
export function contagemFotosDoItem(fotos: { tipo: TipoEvidencia }[]): number {
  const tem = new Set(fotos.map((f) => f.tipo));
  return FOTOS_DO_PACOTE_V2.filter((t) => tem.has(t)).length;
}

export type ItemParaEnvio = {
  id: string;
  /** Como a tela chama o item na lista do que falta, ex.: "Item 2 (SKU 123)". */
  rotulo: string;
  semDefeito: boolean;
  /** As fotos e o Vídeo de Prova que contam (o chamador tira os que falharam ou foram apagados). */
  fotos: { tipo: TipoEvidencia }[];
};

/**
 * (extra, 11/12) O Vídeo de Prova de cada item da retirada segue a configuração "Vídeo de Prova obrigatório", com a mesma regra
 * da devolução (`videoExigido`). Com "Só quando houver problema", a devolução pede o vídeo pela unidade ausente ou em Estoque
 * Problema; na retirada do fluxo 2 o Operador não marca nem uma nem outra (quem decide o estoque é o Gestor, depois do envio),
 * então nesse modo o vídeo fica opcional. Com "Sempre", todo item precisa do seu vídeo.
 */
export function videoExigidoNaRetirada(config: VideoObrigatorio): boolean {
  return videoExigido(config, []);
}

/**
 * O que ainda falta para "Enviar para o Gestor analisar" (plano §9.1 e R3): a foto da etiqueta da retirada e, em cada item,
 * as 12 (sem o Defeito se "Sem defeito") e, (extra, 11/12) quando a configuração exige, o Vídeo de Prova do item. Sem item
 * bipado: pede o produto, salvo a retirada só com chegadas da etiqueta amarela (D19), que não vai ao Gestor: o Operador
 * conclui direto ("Concluir retirada", com a foto da etiqueta). Que as fotos estejam PRONTAS (e não processando) é conferido
 * no servidor, no envio; o vídeo, como na devolução, só precisa ter subido (a conversão é demorada).
 */
export function pendenciasDoEnvioRetirada(e: {
  fotoEtiqueta: boolean;
  itens: ItemParaEnvio[];
  chegadasEtiquetaAmarela: number;
  videoObrigatorio: VideoObrigatorio;
}): string[] {
  const falta: string[] = [];
  const exigeVideo = videoExigidoNaRetirada(e.videoObrigatorio);
  if (!e.fotoEtiqueta) falta.push('Etiqueta da retirada');
  if (e.itens.length === 0 && e.chegadasEtiquetaAmarela < 1) falta.push('Bipe pelo menos 1 produto');
  for (const i of e.itens) {
    const tem = new Set(i.fotos.map((f) => f.tipo));
    const faltando = fotosExigidasDoItem({ semDefeito: i.semDefeito }).filter((t) => !tem.has(t));
    if (faltando.length > 0) {
      const quantas = faltando.length === 1 ? 'falta 1 foto' : `faltam ${faltando.length} fotos`;
      const dica = faltando.includes('PROD_DEFEITO') ? ' (a do Defeito pode ser dispensada com "Sem defeito")' : '';
      falta.push(`${i.rotulo}: ${quantas}${dica}`);
    }
    if (exigeVideo && !tem.has('VIDEO_PROVA')) falta.push(`${i.rotulo}: falta o Vídeo de Prova`);
  }
  return falta;
}

export type DecisaoItemRetirada = { itemId: string; destino: DestinoItem; motivo: MotivoItem | null };
export type EntradaDecisaoRetirada = {
  retiradaId: string;
  /** A versão dos dados do Operador que o Gestor viu: se mudou (foto refeita), a decisão é recusada. */
  dadosVersao: number;
  /** Um toque para todos os itens (null: só o ajuste por item). */
  geral: { destino: DestinoItem; motivo: MotivoItem | null } | null;
  /** "Ajustar por item": vence o geral no item. */
  porItem: DecisaoItemRetirada[];
  observacao: string | null;
};

function erroDoDestino(destino: DestinoItem, motivo: MotivoItem | null): string | null {
  if (!DESTINOS_ITEM.includes(destino)) return 'Escolha Estoque Bom ou Estoque Problema.';
  if (destino === 'PROBLEMA' && (motivo === null || !MOTIVOS_PROBLEMA_RETIRADA.includes(motivo))) return 'Escolha o motivo do Estoque Problema.';
  if (destino === 'BOM' && motivo !== null) return 'Estoque Bom não leva motivo.';
  return null;
}

/**
 * D5: Problema exige um motivo de `MOTIVOS_PROBLEMA_RETIRADA` (os da devolução, sem "Ausente"); todo item decidido (pelo geral
 * ou pelo ajuste); item de outra retirada e item repetido recusados; observação até 500. Devolve as mensagens, sem repetir.
 */
export function validarDecisaoRetirada(e: EntradaDecisaoRetirada, itens: { id: string }[]): { erros: string[] } {
  const erros = new Set<string>();
  if (itens.length === 0) return { erros: ['Esta retirada não tem itens para decidir.'] };
  if (e.geral) {
    const erro = erroDoDestino(e.geral.destino, e.geral.motivo);
    if (erro) erros.add(erro);
  }
  const ids = new Set(itens.map((i) => i.id));
  const vistos = new Set<string>();
  for (const p of e.porItem) {
    if (!ids.has(p.itemId)) erros.add('Item não encontrado nesta retirada.');
    if (vistos.has(p.itemId)) erros.add('Item repetido na decisão.');
    vistos.add(p.itemId);
    const erro = erroDoDestino(p.destino, p.motivo);
    if (erro) erros.add(erro);
  }
  if (!e.geral && itens.some((i) => !vistos.has(i.id))) erros.add('Decida o estoque de todos os itens.');
  if ((e.observacao ?? '').length > TAMANHO_OBSERVACAO) erros.add(`A observação tem no máximo ${TAMANHO_OBSERVACAO} caracteres.`);
  return { erros: [...erros] };
}

/** O destino final de cada item (o ajuste vence o geral), na ordem dos itens. Supõe a entrada já validada. */
export function destinosFinaisRetirada(
  e: EntradaDecisaoRetirada,
  itens: { id: string }[],
): Map<string, { destino: DestinoItem; motivo: MotivoItem | null }> {
  const finais = new Map<string, { destino: DestinoItem; motivo: MotivoItem | null }>();
  for (const i of itens) {
    const d = e.porItem.find((p) => p.itemId === i.id) ?? e.geral;
    if (d) finais.set(i.id, { destino: d.destino, motivo: d.destino === 'BOM' ? null : d.motivo });
  }
  return finais;
}
