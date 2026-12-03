'use server';

import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { obterDb } from '@/db';
import { ehUuid } from '@/lib/uuid';
import { exigirUsuario } from '@/modules/auth/servidor';
import { exigirAcessoEmpresa } from '@/modules/empresas/acesso';
import { caminhoDeVoltaSeguro, COOKIE_EMPRESA_ATIVA } from '@/modules/empresas/ativa';

async function gravarEmpresaAtiva(empresaId: string): Promise<boolean> {
  const usuario = await exigirUsuario();
  if (!ehUuid(empresaId)) return false;
  const empresa = await exigirAcessoEmpresa(obterDb(), usuario, empresaId).catch(() => null);
  if (!empresa) return false;
  (await cookies()).set(COOKIE_EMPRESA_ATIVA, empresa.id, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
  });
  return true;
}

/** (E34, integração) A pílula do cabeçalho troca pelo id: confere o acesso no servidor, grava o cookie e redesenha a página atual. */
export async function trocarEmpresaPorIdAcao(empresaId: string): Promise<void> {
  if (await gravarEmpresaAtiva(String(empresaId))) revalidatePath('/', 'layout');
}

/** A pílula do cabeçalho: valida a empresa e o acesso, grava o cookie (só preferência de tela) e volta à página de origem. */
export async function trocarEmpresaAcao(dados: FormData): Promise<void> {
  await gravarEmpresaAtiva(String(dados.get('empresaId') ?? ''));
  redirect(caminhoDeVoltaSeguro(String(dados.get('voltar') ?? '')));
}
