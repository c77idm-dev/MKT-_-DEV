'use server';

import { revalidatePath } from 'next/cache';
import type { RespostaAcao } from '@/components/conferencia/tipos';
import { obterDb } from '@/db';
import { ehUuid } from '@/lib/uuid';
import { exigirPermissao } from '@/modules/auth/servidor';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { destinoDepoisDaConferencia, destinoDepoisDeDesistir, destinoDepoisDoFluxoNovo } from '@/modules/bancada/dominio';
import { concluirConferencia } from '@/modules/conferencia/concluir';
import { editarUnidadeDepoisDoEnvio, salvarItemV2 } from '@/modules/conferencia/edicao';
import { enviarParaAnalise } from '@/modules/conferencia/enviar-analise';
import { guardarNoEstoque } from '@/modules/conferencia/guardar';
import type { EntradaItemV2 } from '@/modules/conferencia/regras-v2';
import { exigirAcessoDevolucao } from '@/modules/empresas/acesso';
import { ErroConclusao } from '@/modules/conferencia/erros';
import { registrarEan, salvarItem, type ResultadoEan } from '@/modules/conferencia/itens';
import { DECISOES, type EntradaItem } from '@/modules/conferencia/regras';
import { desistirConferencia } from '@/modules/conferencia/trava';
import { MOTIVOS_ITEM, type MotivoItem } from '@/modules/devolucoes/dominio';
import { ErroDevolucao } from '@/modules/devolucoes/erros';
import { ErroRemocao, removerFotoAvaria } from '@/modules/midia/remocao';

const CODIGO_VALIDO = /^DEV-\d+$/;
const NAO_ENCONTRADA = { ok: false as const, erros: ['Devolução não encontrada.'] };

/** O que vem do celular não é confiável: só textos e valores das listas. */
function entradaSegura(x: unknown): EntradaItem {
  const o = (typeof x === 'object' && x !== null ? x : {}) as Record<string, unknown>;
  const texto = (v: unknown) => (typeof v === 'string' ? v : '');
  const decisao = (DECISOES as readonly unknown[]).includes(o.decisao) ? (o.decisao as EntradaItem['decisao']) : null;
  const motivo = (MOTIVOS_ITEM as readonly unknown[]).includes(o.motivo) ? (o.motivo as MotivoItem) : null;
  return { serial: texto(o.serial), loteFabricacao: texto(o.loteFabricacao), validade: texto(o.validade), decisao, motivo, observacao: texto(o.observacao) };
}

async function comTratamento<T extends object>(f: () => Promise<RespostaAcao<T>>): Promise<RespostaAcao<T>> {
  try {
    return await f();
  } catch (erro) {
    if (erro instanceof ErroConclusao) return { ok: false, erros: erro.pendencias.map((p) => `Falta: ${p}`) };
    if (erro instanceof ErroDevolucao) return { ok: false, erros: [erro.message] };
    throw erro;
  }
}

export async function salvarItemAcao(devolucaoId: string, itemId: string, entrada: EntradaItem): Promise<RespostaAcao> {
  const usuario = await exigirPermissao('operar_devolucoes');
  if (!ehUuid(String(devolucaoId)) || !ehUuid(String(itemId))) return NAO_ENCONTRADA;
  return comTratamento(async () => {
    await salvarItem(obterDb(), devolucaoId, itemId, entradaSegura(entrada), usuario);
    return { ok: true };
  });
}

/** (extra) Bipar pelo EAN ou pelo SKU. `escolhidoId`: o produto tocado na lista quando o SKU casa com mais de um (o servidor confere de novo). */
export async function registrarEanAcao(
  devolucaoId: string,
  itemId: string,
  lido: string | null,
  escolhidoId?: string,
): Promise<RespostaAcao<{ resultado: ResultadoEan }>> {
  const usuario = await exigirPermissao('operar_devolucoes');
  if (!ehUuid(String(devolucaoId)) || !ehUuid(String(itemId))) return NAO_ENCONTRADA;
  return comTratamento(async () => ({
    ok: true,
    resultado: await registrarEan(obterDb(), devolucaoId, itemId, typeof lido === 'string' ? lido : null, usuario, typeof escolhidoId === 'string' ? escolhidoId : undefined),
  }));
}

/**
 * Não redireciona: devolve o destino e a tela navega (a chamada vem de um botão, não de um formulário). (E29, extra) O
 * Operador volta à Bancada com o aviso "DEV-… conferida."; o Gestor continua indo ao detalhe.
 */
export async function concluirAcao(devolucaoId: string, codigo: string): Promise<RespostaAcao<{ destino: string }>> {
  const usuario = await exigirPermissao('operar_devolucoes');
  if (!ehUuid(String(devolucaoId)) || !CODIGO_VALIDO.test(String(codigo))) return NAO_ENCONTRADA;
  return comTratamento(async () => {
    await concluirConferencia(obterDb(), devolucaoId, usuario);
    revalidatePath('/fluxo', 'layout');
    revalidatePath('/bancada');
    return { ok: true, destino: destinoDepoisDaConferencia(usuario.perfil, codigo) };
  });
}

export async function desistirAcao(devolucaoId: string, codigo: string): Promise<RespostaAcao<{ destino: string }>> {
  const usuario = await exigirPermissao('operar_devolucoes');
  if (!ehUuid(String(devolucaoId)) || !CODIGO_VALIDO.test(String(codigo))) return NAO_ENCONTRADA;
  return comTratamento(async () => {
    await desistirConferencia(obterDb(), devolucaoId, usuario);
    revalidatePath('/fluxo', 'layout');
    revalidatePath('/bancada');
    // (revisão da E29) O Operador volta à Bancada, como depois de concluir.
    return { ok: true, destino: destinoDepoisDeDesistir(usuario.perfil, codigo) };
  });
}

/** Melhoria 2: remove uma foto da avaria (EXTRA). Só durante a conferência e só quem está com a trava. */
export async function removerFotoAvariaAcao(evidenciaId: string): Promise<{ ok: true } | { ok: false; mensagem: string }> {
  const usuario = await exigirPermissao('operar_devolucoes');
  try {
    await removerFotoAvaria(obterDb(), String(evidenciaId), usuario);
    return { ok: true };
  } catch (erro) {
    if (erro instanceof ErroRemocao) return { ok: false, mensagem: erro.message };
    throw erro;
  }
}

// --- (extra, E34) Fluxo novo: 12 fotos, envio para o Gestor, edição depois do envio e "Guardei no estoque". ---

/** O que vem do celular na v2: só textos e o "ausente" (sem destino nem motivo: quem decide é o Gestor). */
function entradaV2Segura(x: unknown): EntradaItemV2 {
  const o = (typeof x === 'object' && x !== null ? x : {}) as Record<string, unknown>;
  const texto = (v: unknown) => (typeof v === 'string' ? v : '');
  return { serial: texto(o.serial), loteFabricacao: texto(o.loteFabricacao), validade: texto(o.validade), observacao: texto(o.observacao), ausente: o.ausente === true };
}

function versao(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 ? v : null;
}

/** A empresa da devolução (para a volta à Bancada certa), já conferindo o acesso. */
async function empresaDaDevolucao(devolucaoId: string, usuario: UsuarioSessao): Promise<string> {
  return (await exigirAcessoDevolucao(obterDb(), usuario, devolucaoId)).empresaId;
}

export async function salvarItemV2Acao(devolucaoId: string, itemId: string, entrada: EntradaItemV2): Promise<RespostaAcao> {
  const usuario = await exigirPermissao('operar_devolucoes');
  if (!ehUuid(String(devolucaoId)) || !ehUuid(String(itemId))) return NAO_ENCONTRADA;
  return comTratamento(async () => {
    await salvarItemV2(obterDb(), devolucaoId, itemId, entradaV2Segura(entrada), usuario);
    return { ok: true };
  });
}

/** "Enviar para o Gestor analisar" (idempotente). Devolve o destino: o Operador volta à Bancada com o aviso. */
export async function enviarParaAnaliseAcao(devolucaoId: string, codigo: string, opcoes: { semDefeito?: boolean } = {}): Promise<RespostaAcao<{ destino: string }>> {
  const usuario = await exigirPermissao('operar_devolucoes');
  if (!ehUuid(String(devolucaoId)) || !CODIGO_VALIDO.test(String(codigo))) return NAO_ENCONTRADA;
  return comTratamento(async () => {
    await enviarParaAnalise(obterDb(), devolucaoId, usuario, new Date(), { semDefeito: opcoes?.semDefeito === true });
    revalidatePath('/fluxo', 'layout');
    revalidatePath('/bancada');
    return { ok: true, destino: destinoDepoisDoFluxoNovo(usuario.perfil, codigo, 'enviada', await empresaDaDevolucao(devolucaoId, usuario)) };
  });
}

/** O Operador edita uma unidade depois do envio, com a versão dos dados que a tela mostrou. */
export async function editarUnidadeAcao(
  devolucaoId: string,
  itemId: string,
  dadosVersao: number,
  entrada: EntradaItemV2,
): Promise<RespostaAcao<{ dadosVersao: number; voltouParaAnalise: boolean }>> {
  const usuario = await exigirPermissao('operar_devolucoes');
  const v = versao(dadosVersao);
  if (!ehUuid(String(devolucaoId)) || !ehUuid(String(itemId)) || v === null) return NAO_ENCONTRADA;
  return comTratamento(async () => {
    const r = await editarUnidadeDepoisDoEnvio(obterDb(), { devolucaoId, itemId, dadosVersao: v, entrada: entradaV2Segura(entrada) }, usuario);
    revalidatePath('/bancada');
    revalidatePath('/fluxo', 'layout');
    return { ok: true, ...r };
  });
}

/** "Guardei no estoque": com as versões da decisão e dos dados que a tela mostrou. */
export async function guardarNoEstoqueAcao(
  devolucaoId: string,
  codigo: string,
  versoes: { dadosVersao: number; decisaoVersao: number },
): Promise<RespostaAcao<{ destino: string }>> {
  const usuario = await exigirPermissao('operar_devolucoes');
  const dadosVersao = versao(versoes?.dadosVersao);
  const decisaoVersao = versao(versoes?.decisaoVersao);
  if (!ehUuid(String(devolucaoId)) || !CODIGO_VALIDO.test(String(codigo)) || dadosVersao === null || decisaoVersao === null) return NAO_ENCONTRADA;
  return comTratamento(async () => {
    await guardarNoEstoque(obterDb(), { devolucaoId, dadosVersao, decisaoVersao }, usuario);
    revalidatePath('/fluxo', 'layout');
    revalidatePath('/bancada');
    return { ok: true, destino: destinoDepoisDoFluxoNovo(usuario.perfil, codigo, 'guardada', await empresaDaDevolucao(devolucaoId, usuario)) };
  });
}
