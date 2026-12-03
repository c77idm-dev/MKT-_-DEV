import { and, eq, isNull, or, type SQL } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { devolucoes, retiradasFull } from '@/db/schema';
import { devolucaoVisivel, retiradaVisivel } from '@/modules/apagadas/filtro';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import type { Empresa, Escopo } from './tipos';

/** Cria o escopo de uma empresa JÁ conferida contra as permitidas do usuário (`empresasDoUsuario`). */
export function escopoDe(empresa: Empresa, usuario: UsuarioSessao): Escopo {
  return { empresaId: empresa.id, aClassificar: empresa.aClassificar, usuario };
}

/** O filtro central da devolução: não apagada E da empresa do escopo (no balde, também a ainda sem empresa). */
export function devolucaoNoEscopo(e: Escopo): SQL {
  const daEmpresa = e.aClassificar ? or(eq(devolucoes.empresaId, e.empresaId), isNull(devolucoes.empresaId)) : eq(devolucoes.empresaId, e.empresaId);
  return and(devolucaoVisivel, daEmpresa) as SQL;
}

export function retiradaNoEscopo(e: Escopo): SQL {
  const daEmpresa = e.aClassificar ? or(eq(retiradasFull.empresaId, e.empresaId), isNull(retiradasFull.empresaId)) : eq(retiradasFull.empresaId, e.empresaId);
  return and(retiradaVisivel, daEmpresa) as SQL;
}

const ALIAS_VALIDO = /^[a-z_][a-z0-9_]*$/;
const PARAMETRO_VALIDO = /^\$[1-9][0-9]*$/;

/**
 * O mesmo filtro para SQL escrito à mão (planilha, volta ao armazém, alertas, busca). `alias` é constante do código (lista
 * branca de identificador); `parametro` é o texto do marcador posicional ("$3") em que o chamador passa o id da empresa.
 * Nunca interpola valor do usuário.
 */
export function sqlDevolucaoNoEscopo(alias: string, parametro: string, aClassificar = false): string {
  if (!ALIAS_VALIDO.test(alias)) throw new Error(`Alias de SQL inválido: ${alias}`);
  if (!PARAMETRO_VALIDO.test(parametro)) throw new Error(`Parâmetro de SQL inválido: ${parametro}`);
  const empresa = aClassificar
    ? `("${alias}"."empresa_id" = ${parametro}::uuid or "${alias}"."empresa_id" is null)`
    : `"${alias}"."empresa_id" = ${parametro}::uuid`;
  return `("${alias}"."apagada_em" is null and ${empresa})`;
}

/** O equivalente para a retirada do Full. */
export function sqlRetiradaNoEscopo(alias: string, parametro: string, aClassificar = false): string {
  if (!ALIAS_VALIDO.test(alias)) throw new Error(`Alias de SQL inválido: ${alias}`);
  if (!PARAMETRO_VALIDO.test(parametro)) throw new Error(`Parâmetro de SQL inválido: ${parametro}`);
  const empresa = aClassificar
    ? `("${alias}"."empresa_id" = ${parametro}::uuid or "${alias}"."empresa_id" is null)`
    : `"${alias}"."empresa_id" = ${parametro}::uuid`;
  return `("${alias}"."apagada_em" is null and ${empresa})`;
}

/** Ids das devoluções visíveis no escopo (base do teste de vazamento e das contagens simples). */
export async function idsDevolucoesNoEscopo(db: DbOuTx, escopo: Escopo): Promise<string[]> {
  return (await db.select({ id: devolucoes.id }).from(devolucoes).where(devolucaoNoEscopo(escopo))).map((r) => r.id);
}

export async function idsRetiradasNoEscopo(db: DbOuTx, escopo: Escopo): Promise<string[]> {
  return (await db.select({ id: retiradasFull.id }).from(retiradasFull).where(retiradaNoEscopo(escopo))).map((r) => r.id);
}
