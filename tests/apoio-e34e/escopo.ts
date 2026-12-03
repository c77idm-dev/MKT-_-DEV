import type { DbOuTx } from '@/db/client';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { empresasPorId } from '@/modules/empresas/acesso';
import { escopoDe } from '@/modules/empresas/escopo';
import type { Escopo } from '@/modules/empresas/tipos';
import { criarUsuarioTeste, empresaPadraoTeste } from '../helpers/fabricas';

/**
 * (E34, Frente E) O escopo de uma empresa para os testes de integração das consultas do Gestor. `tests/helpers` é da Frente 0
 * (congelado): o apoio fica aqui. Sem `usuario`, um Gestor novo (vê todas as empresas).
 */
export async function escopoTeste(db: DbOuTx, empresaId: string, usuario?: UsuarioSessao): Promise<Escopo> {
  const [empresa] = await empresasPorId(db, [empresaId]);
  if (!empresa) throw new Error(`Empresa de teste não encontrada: ${empresaId}`);
  return escopoDe(empresa, usuario ?? (await criarUsuarioTeste(db, 'GESTOR')));
}

/** O escopo da empresa padrão dos testes (a mesma em que as fábricas antigas criam as devoluções). */
export async function escopoPadraoTeste(db: DbOuTx, usuario?: UsuarioSessao): Promise<Escopo> {
  return escopoTeste(db, await empresaPadraoTeste(db), usuario);
}
