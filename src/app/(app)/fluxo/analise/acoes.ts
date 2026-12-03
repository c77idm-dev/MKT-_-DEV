'use server';

import { revalidatePath } from 'next/cache';
import { obterDb } from '@/db';
import { textoDoForm } from '@/lib/formulario';
import { confirmarDecisaoAposEdicao, decidirAnalise, pedirCorrecao } from '@/modules/analise/decidir';
import type { DecisaoUnidade, EntradaDecisao } from '@/modules/analise/dominio';
import { exigirPermissao } from '@/modules/auth/servidor';
import { DESTINOS_ITEM, MOTIVOS_ITEM, type DestinoItem, type MotivoItem } from '@/modules/devolucoes/dominio';
import { ErroDevolucao } from '@/modules/devolucoes/erros';

/** (extra, E34) Ações do Gestor na análise. As regras ficam em `modules/analise/decidir.ts`; aqui só a tela. */
export type EstadoAnalise = { erros: string[]; ok: string | null };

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
    if (erro instanceof ErroDevolucao) return { erros: [erro.message], ok: null };
    throw erro;
  }
  // A fila, o detalhe e a entrada do Gestor mudam juntos.
  revalidatePath('/fluxo', 'layout');
  return { erros: [], ok };
}

/**
 * Campos: `devolucaoId`, `dadosVersao`, `geral` (BOM, PROBLEMA ou vazio = só por unidade), `motivoGeral`, `observacao` e, no
 * ajuste por unidade, `unidade:<itemId>` (BOM/PROBLEMA) e `motivo:<itemId>`.
 */
export async function decidirAcao(_anterior: EstadoAnalise, dados: FormData): Promise<EstadoAnalise> {
  const usuario = await exigirPermissao('analisar_devolucoes');
  const geralDestino = destino(textoDoForm(dados, 'geral'));
  const porUnidade: DecisaoUnidade[] = [];
  for (const [chave, valor] of dados.entries()) {
    if (!chave.startsWith('unidade:') || typeof valor !== 'string') continue;
    const itemId = chave.slice('unidade:'.length);
    const d = destino(valor);
    if (!d) continue;
    porUnidade.push({ itemId, destino: d, motivo: d === 'PROBLEMA' ? motivo(textoDoForm(dados, `motivo:${itemId}`)) : null });
  }
  const entrada: EntradaDecisao = {
    devolucaoId: textoDoForm(dados, 'devolucaoId'),
    dadosVersao: inteiro(textoDoForm(dados, 'dadosVersao')),
    geral: geralDestino ? { destino: geralDestino, motivo: geralDestino === 'PROBLEMA' ? motivo(textoDoForm(dados, 'motivoGeral')) : null } : null,
    porUnidade,
    observacao: textoDoForm(dados, 'observacao'),
  };
  if (!entrada.geral && porUnidade.length === 0 && textoDoForm(dados, 'soConfirmar') !== '1') {
    return { erros: ['Escolha Estoque Bom ou Estoque Problema.'], ok: null };
  }
  return executar(() => decidirAnalise(obterDb(), entrada, usuario), 'Decisão salva. O Operador vê na Bancada e guarda o produto.');
}

export async function confirmarDecisaoAcao(_anterior: EstadoAnalise, dados: FormData): Promise<EstadoAnalise> {
  const usuario = await exigirPermissao('analisar_devolucoes');
  return executar(
    () => confirmarDecisaoAposEdicao(obterDb(), { devolucaoId: textoDoForm(dados, 'devolucaoId'), dadosVersao: inteiro(textoDoForm(dados, 'dadosVersao')) }, usuario),
    'Decisão mantida. O Operador já pode guardar.',
  );
}

export async function pedirCorrecaoAcao(_anterior: EstadoAnalise, dados: FormData): Promise<EstadoAnalise> {
  const usuario = await exigirPermissao('analisar_devolucoes');
  const fotos = dados.getAll('fotosRecusadas').filter((v): v is string => typeof v === 'string');
  return executar(
    () => pedirCorrecao(obterDb(), { devolucaoId: textoDoForm(dados, 'devolucaoId'), motivo: textoDoForm(dados, 'motivo'), fotosRecusadas: fotos }, usuario),
    'Correção pedida. A devolução voltou para o Operador.',
  );
}
