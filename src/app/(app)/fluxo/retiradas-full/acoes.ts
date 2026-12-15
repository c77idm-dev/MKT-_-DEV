'use server';

import { ErroEmpresa } from '@/modules/empresas/tipos';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { obterDb } from '@/db';
import { empresaParaCriar } from '@/modules/empresas/escopo-servidor';
import { exigirPermissao } from '@/modules/auth/servidor';
import { mensagemSemEmpresa, type EmpresaDaRetiradaNova } from '@/modules/retiradas/empresa-da-sacola';
import { acharEmpresaPeloPedido } from '@/modules/retiradas/empresa-pelo-pedido';
import { ErroRetirada } from '@/modules/retiradas/erros';
import { criarRetirada } from '@/modules/retiradas/retiradas';

export type EstadoNovaRetirada = { erro: string | null };

/**
 * Abre a retirada do Full (melhoria 3) pelo "É retirada do Full" da pergunta "De onde veio este pacote?" da
 * Bancada (E29) ou pelo atalho "Retirada do Full". A mesma etiqueta com uma retirada aberta volta para ela.
 * (extra, 11/12) A empresa vem sempre do formulário (`empresaId`, decidida pela etiqueta amarela ou pelo código da sacola);
 * a empresa ativa do topo não vale mais aqui. O acesso é conferido no servidor (`empresaParaCriar` e `criarRetirada`).
 */
export async function criarRetiradaAcao(_anterior: EstadoNovaRetirada, dados: FormData): Promise<EstadoNovaRetirada> {
  const usuario = await exigirPermissao('operar_devolucoes');
  // (extra, 11/12) O seletor do topo não decide mais a empresa da retirada nova: sem a escolha da tela, nada é criado.
  if (!String(dados.get('empresaId') ?? '').trim()) return { erro: 'Escolha a empresa da retirada antes de abrir.' };
  let codigo: string;
  try {
    codigo = (await criarRetirada(obterDb(), String(dados.get('codigoEtiqueta') ?? ''), usuario, await empresaParaCriar(usuario, dados))).codigo;
  } catch (erro) {
    // (E34) Empresa que não recebe registro novo (balde, inativa) ou fora do acesso: mensagem na tela, não erro 500.
    if (erro instanceof ErroRetirada || erro instanceof ErroEmpresa) return { erro: erro.message };
    throw erro;
  }
  revalidatePath('/fluxo/retiradas-full');
  redirect(`/fluxo/retiradas-full/${codigo}`);
}

/** (extra, 11/12) A resposta do "Tem etiqueta amarela?": a empresa achada, ou a mensagem (a tela oferece o código da sacola). */
export type ResultadoEmpresaPeloPedido = { tipo: 'achada'; pedido: string; empresa: EmpresaDaRetiradaNova } | { tipo: 'sem_empresa'; mensagem: string };

/**
 * (extra, 11/12) "Tem etiqueta amarela?": procura o ID do pedido nas contas do ML das empresas que a pessoa acessa. Nada é
 * registrado; a retirada só nasce no "Abrir retirada na X".
 */
export async function procurarEmpresaPeloPedidoAcao(numero: string): Promise<ResultadoEmpresaPeloPedido> {
  const usuario = await exigirPermissao('operar_devolucoes');
  try {
    const r = await acharEmpresaPeloPedido(obterDb(), usuario, String(numero ?? ''));
    return r.tipo === 'achada' ? r : { tipo: 'sem_empresa', mensagem: mensagemSemEmpresa(r) };
  } catch (erro) {
    if (erro instanceof ErroRetirada) return { tipo: 'sem_empresa', mensagem: erro.message };
    throw erro;
  }
}
