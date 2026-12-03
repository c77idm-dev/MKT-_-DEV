import 'server-only';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { obterDb } from '@/db';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { empresasDoUsuario, exigirAcessoEmpresa } from './acesso';
import { COOKIE_EMPRESA_ATIVA, resolverEmpresaAtiva } from './ativa';
import { escopoDe } from './escopo';
import type { Empresa, Escopo } from './tipos';

export const CAMINHO_SEM_EMPRESA = '/empresa/sem-empresa';

/** As empresas permitidas e a ativa (param da página, cookie, primeira), para o cabeçalho e as páginas. */
export async function empresasEAtiva(usuario: UsuarioSessao, pedida?: string | null): Promise<{ permitidas: Empresa[]; ativa: Empresa | null }> {
  const permitidas = await empresasDoUsuario(obterDb(), usuario);
  const cookie = (await cookies()).get(COOKIE_EMPRESA_ATIVA)?.value ?? null;
  return { permitidas, ativa: resolverEmpresaAtiva({ permitidas, pedida, cookie }) };
}

/** O escopo da página. Sem nenhuma empresa permitida, leva à tela "Peça ao Gestor para liberar uma empresa para você". */
export async function obterEscopo(usuario: UsuarioSessao, pedida?: string | null): Promise<Escopo> {
  const { ativa } = await empresasEAtiva(usuario, pedida);
  if (!ativa) redirect(CAMINHO_SEM_EMPRESA);
  return escopoDe(ativa, usuario);
}

/**
 * Empresa de um registro NOVO criado por uma Server Action. O formulário manda `empresaId` (campo oculto renderizado pela
 * página): o cookie nunca é autoridade para escrever, porque duas abas com empresas diferentes dividem o cookie. Enquanto
 * uma tela ainda não manda o campo, vale a empresa ativa. Em qualquer caso o acesso é conferido no servidor.
 */
export async function empresaParaCriar(usuario: UsuarioSessao, dados: FormData): Promise<string> {
  const doForm = String(dados.get('empresaId') ?? '').trim();
  const db = obterDb();
  if (doForm) return (await exigirAcessoEmpresa(db, usuario, doForm, { escrita: true })).id;
  const { ativa } = await empresasEAtiva(usuario);
  if (!ativa) redirect(CAMINHO_SEM_EMPRESA);
  return (await exigirAcessoEmpresa(db, usuario, ativa.id, { escrita: true })).id;
}
