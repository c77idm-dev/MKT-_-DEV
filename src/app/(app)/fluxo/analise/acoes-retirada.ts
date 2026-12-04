'use server';

import { revalidatePath } from 'next/cache';
import { obterDb } from '@/db';
import { textoDoForm } from '@/lib/formulario';
import { confirmarDecisaoRetiradaAposEdicao, decidirAnaliseRetirada, pedirCorrecaoRetirada, type FotoRecusadaRetirada } from '@/modules/analise/retiradas';
import { exigirPermissao } from '@/modules/auth/servidor';
import { DESTINOS_ITEM, MOTIVOS_ITEM, type DestinoItem, type MotivoItem } from '@/modules/devolucoes/dominio';
import { ErroDevolucao } from '@/modules/devolucoes/erros';
import { ehTipoEvidencia } from '@/modules/midia/dominio';
import { ErroRetirada } from '@/modules/retiradas/erros';
import type { DecisaoItemRetirada, EntradaDecisaoRetirada } from '@/modules/retiradas/regras-v2';
import type { EstadoAnalise } from './acoes';

/**
 * (extra, E35) Ações do Gestor na análise da Retirada do Full (fluxo 2). As regras ficam em `modules/analise/retiradas.ts`
 * (permissão de novo, trava, empresa, versões); aqui só a tela: a permissão vem antes de ler o corpo.
 */

function destino(texto: string): DestinoItem | null {
  return (DESTINOS_ITEM as readonly string[]).includes(texto) ? (texto as DestinoItem) : null;
}
function motivo(texto: string): MotivoItem | null {
  return (MOTIVOS_ITEM as readonly string[]).includes(texto) ? (texto as MotivoItem) : null;
}
function inteiro(texto: string): number {
  return /^\d{1,9}$/.test(texto) ? Number(texto) : -1;
}

async function executar(fazer: () => Promise<unknown>, ok: string): Promise<EstadoAnalise> {
  try {
    await fazer();
  } catch (erro) {
    if (erro instanceof ErroRetirada || erro instanceof ErroDevolucao) return { erros: [erro.message], ok: null };
    throw erro;
  }
  // A fila, o painel, a retirada, a Bancada e a entrada do Gestor mudam juntos.
  revalidatePath('/fluxo', 'layout');
  revalidatePath('/bancada');
  return { erros: [], ok };
}

/**
 * Campos: `retiradaId`, `dadosVersao`, `geral` (BOM, PROBLEMA ou vazio = só por item), `motivoGeral`, `observacao` e, no
 * ajuste por item, `item:<itemId>` (BOM/PROBLEMA) e `motivo:<itemId>`.
 */
export async function decidirRetiradaAcao(_anterior: EstadoAnalise, dados: FormData): Promise<EstadoAnalise> {
  const usuario = await exigirPermissao('analisar_devolucoes');
  const geralDestino = destino(textoDoForm(dados, 'geral'));
  const porItem: DecisaoItemRetirada[] = [];
  for (const [chave, valor] of dados.entries()) {
    if (!chave.startsWith('item:') || typeof valor !== 'string') continue;
    const itemId = chave.slice('item:'.length);
    const d = destino(valor);
    if (!d) continue;
    porItem.push({ itemId, destino: d, motivo: d === 'PROBLEMA' ? motivo(textoDoForm(dados, `motivo:${itemId}`)) : null });
  }
  if (!geralDestino && porItem.length === 0) return { erros: ['Escolha Estoque Bom ou Estoque Problema.'], ok: null };
  const entrada: EntradaDecisaoRetirada = {
    retiradaId: textoDoForm(dados, 'retiradaId'),
    dadosVersao: inteiro(textoDoForm(dados, 'dadosVersao')),
    geral: geralDestino ? { destino: geralDestino, motivo: geralDestino === 'PROBLEMA' ? motivo(textoDoForm(dados, 'motivoGeral')) : null } : null,
    porItem,
    observacao: textoDoForm(dados, 'observacao'),
  };
  return executar(() => decidirAnaliseRetirada(obterDb(), entrada, usuario), 'Decisão salva. O Operador vê na Bancada e guarda os itens.');
}

export async function confirmarDecisaoRetiradaAcao(_anterior: EstadoAnalise, dados: FormData): Promise<EstadoAnalise> {
  const usuario = await exigirPermissao('analisar_devolucoes');
  return executar(
    () =>
      confirmarDecisaoRetiradaAposEdicao(
        obterDb(),
        { retiradaId: textoDoForm(dados, 'retiradaId'), dadosVersao: inteiro(textoDoForm(dados, 'dadosVersao')) },
        usuario,
      ),
    'Decisão mantida. O Operador já pode guardar.',
  );
}

/** `fotosRecusadas`: "etiqueta" (a da retirada) ou "<itemId>:<TIPO>" (uma das 12 de um item). */
export async function pedirCorrecaoRetiradaAcao(_anterior: EstadoAnalise, dados: FormData): Promise<EstadoAnalise> {
  const usuario = await exigirPermissao('analisar_devolucoes');
  const fotos: FotoRecusadaRetirada[] = [];
  for (const valor of dados.getAll('fotosRecusadas')) {
    if (typeof valor !== 'string') continue;
    if (valor === 'etiqueta') {
      fotos.push({ itemId: null, tipo: 'FOTO_1_ETIQUETA' });
      continue;
    }
    const [itemId, tipo] = valor.split(':', 2);
    if (!itemId || !tipo || !ehTipoEvidencia(tipo)) return { erros: ['Foto recusada inválida.'], ok: null };
    fotos.push({ itemId, tipo });
  }
  return executar(
    () => pedirCorrecaoRetirada(obterDb(), { retiradaId: textoDoForm(dados, 'retiradaId'), motivo: textoDoForm(dados, 'motivo'), fotosRecusadas: fotos }, usuario),
    'Correção pedida. A retirada voltou para o Operador.',
  );
}
