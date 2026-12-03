'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { obterDb } from '@/db';
import { ehUuid } from '@/lib/uuid';
import { exigirUsuario } from '@/modules/auth/servidor';
import { exigirAcessoEmpresa } from '@/modules/empresas/acesso';
import { caminhoDeVoltaSeguro, COOKIE_EMPRESA_ATIVA } from '@/modules/empresas/ativa';

/** A pílula do cabeçalho: valida a empresa e o acesso, grava o cookie (só preferência de tela) e volta à página de origem. */
export async function trocarEmpresaAcao(dados: FormData): Promise<void> {
  const usuario = await exigirUsuario();
  const empresaId = String(dados.get('empresaId') ?? '');
  if (ehUuid(empresaId)) {
    const empresa = await exigirAcessoEmpresa(obterDb(), usuario, empresaId).catch(() => null);
    if (empresa) {
      (await cookies()).set(COOKIE_EMPRESA_ATIVA, empresa.id, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        path: '/',
        maxAge: 60 * 60 * 24 * 365,
      });
    }
  }
  redirect(caminhoDeVoltaSeguro(String(dados.get('voltar') ?? '')));
}
