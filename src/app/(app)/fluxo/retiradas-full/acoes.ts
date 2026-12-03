'use server';

import { ErroEmpresa } from '@/modules/empresas/tipos';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { obterDb } from '@/db';
import { empresaParaCriar } from '@/modules/empresas/escopo-servidor';
import { exigirPermissao } from '@/modules/auth/servidor';
import { ErroRetirada } from '@/modules/retiradas/erros';
import { criarRetirada } from '@/modules/retiradas/retiradas';

export type EstadoNovaRetirada = { erro: string | null };

/**
 * Abre a retirada do Full (melhoria 3) pelo "Do armazém do ML (Full)" da pergunta "De onde veio este pacote?" da
 * Bancada (E29) ou pelo atalho "Retirada do Full". A mesma etiqueta com uma retirada aberta volta para ela.
 */
export async function criarRetiradaAcao(_anterior: EstadoNovaRetirada, dados: FormData): Promise<EstadoNovaRetirada> {
  const usuario = await exigirPermissao('operar_devolucoes');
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
