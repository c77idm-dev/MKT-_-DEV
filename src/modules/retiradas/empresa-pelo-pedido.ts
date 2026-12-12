import { inArray } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { empresas } from '@/db/schema';
import { pode } from '@/modules/auth/permissoes';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { empresasDoUsuario } from '@/modules/empresas/acesso';
import {
  escolherEmpresaPelasRespostas,
  reconhecerPedidoDaEtiqueta,
  type EmpresaDaRetiradaNova,
  type EmpresaPeloPedido,
  type RespostaDaConta,
} from './empresa-da-sacola';
import { ErroRetirada } from './erros';
import { lerPedidoNoML } from './pedido-ml';

/**
 * (extra, 11/12) A empresa da Retirada do Full pelo ID do pedido da etiqueta amarela: o pedido é procurado na conta do ML de
 * cada empresa que a pessoa acessa e que recebe registro novo; a conta que abre o pedido é a dona. As contas são lidas ao
 * mesmo tempo (no máximo `CONTAS_AO_MESMO_TEMPO`), cada uma com prazo curto: a tela espera a resposta, e uma conta fora do
 * ar não trava as outras. Nada é registrado. Fora do banco: nunca dentro de uma transação.
 */
export const CONTAS_AO_MESMO_TEMPO = 3;
export const PRAZO_POR_CONTA_MS = 8_000;

export type OpcoesBuscaPorConta = { prazoMs?: number; limite?: number };

type EmpresaComConta = EmpresaDaRetiradaNova & { contaBitbrain: string | null };

/** As empresas em que a pessoa pode abrir a retirada (as que ela acessa, ativas e fora do balde), com o código da sacola. */
async function empresasComConta(db: DbOuTx, usuario: UsuarioSessao): Promise<EmpresaComConta[]> {
  const permitidas = (await empresasDoUsuario(db, usuario)).filter((e) => e.ativa && !e.aClassificar);
  if (permitidas.length === 0) return [];
  const linhas = await db
    .select({ id: empresas.id, codigoSacola: empresas.codigoSacola })
    .from(empresas)
    .where(
      inArray(
        empresas.id,
        permitidas.map((e) => e.id),
      ),
    );
  const sacola = new Map(linhas.map((l) => [l.id, l.codigoSacola]));
  return permitidas.map((e) => ({ id: e.id, nome: e.nome, codigoSacola: sacola.get(e.id) ?? null, contaBitbrain: e.contaBitbrain }));
}

/** O que a tela da retirada nova recebe: o nome e o código da sacola de cada empresa possível (a conta do ML fica no servidor). */
export async function empresasParaAbrirRetirada(db: DbOuTx, usuario: UsuarioSessao): Promise<EmpresaDaRetiradaNova[]> {
  return (await empresasComConta(db, usuario)).map(({ id, nome, codigoSacola }) => ({ id, nome, codigoSacola }));
}

/** Roda `fn` em cada item, no máximo `limite` ao mesmo tempo, mantendo a ordem dos itens. */
export async function emParalelo<T, R>(itens: readonly T[], limite: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const resultados = new Array<R>(itens.length);
  let proximo = 0;
  async function trabalhar(): Promise<void> {
    while (proximo < itens.length) {
      const i = proximo;
      proximo += 1;
      resultados[i] = await fn(itens[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limite, itens.length)) }, trabalhar));
  return resultados;
}

async function respostasDasContas(
  db: DbOuTx,
  alvo: EmpresaComConta[],
  pedido: string,
  opcoes: OpcoesBuscaPorConta,
): Promise<{ empresa: EmpresaDaRetiradaNova; resposta: RespostaDaConta }[]> {
  return emParalelo(alvo, opcoes.limite ?? CONTAS_AO_MESMO_TEMPO, async ({ contaBitbrain, ...empresa }) => {
    if (!contaBitbrain) return { empresa, resposta: 'sem_conta' as const };
    const leitura = await lerPedidoNoML(db, empresa.id, pedido, opcoes.prazoMs ?? PRAZO_POR_CONTA_MS);
    return { empresa, resposta: leitura.tipo === 'achado' ? ('achado' as const) : leitura.tipo };
  });
}

/**
 * "Tem etiqueta amarela?": a empresa dona do pedido entre as que a pessoa acessa. O número que não é um ID de pedido (o do QR,
 * que é o triage) não consulta nada.
 */
export async function acharEmpresaPeloPedido(db: DbOuTx, usuario: UsuarioSessao, numeroBruto: string, opcoes: OpcoesBuscaPorConta = {}): Promise<EmpresaPeloPedido> {
  if (!pode(usuario.perfil, 'operar_devolucoes')) throw new ErroRetirada('Seu perfil não pode registrar retiradas do Full.');
  const lido = reconhecerPedidoDaEtiqueta(numeroBruto);
  if (lido.tipo !== 'pedido') return { tipo: 'nao_e_pedido' };
  return escolherEmpresaPelasRespostas(lido.pedido, await respostasDasContas(db, await empresasComConta(db, usuario), lido.pedido, opcoes));
}

/**
 * Dentro da retirada: o pedido não é da conta da empresa dela. Procura nas outras empresas que a pessoa acessa; devolve a
 * dona quando uma só abre o pedido (senão, null: a resposta continua "não é desta conta").
 */
export async function donaDoPedidoEntreAsOutras(
  db: DbOuTx,
  usuario: UsuarioSessao,
  pedido: string,
  empresaDaRetirada: string,
  opcoes: OpcoesBuscaPorConta = {},
): Promise<EmpresaDaRetiradaNova | null> {
  const outras = (await empresasComConta(db, usuario)).filter((e) => e.id !== empresaDaRetirada && e.contaBitbrain);
  if (outras.length === 0) return null;
  const r = escolherEmpresaPelasRespostas(pedido, await respostasDasContas(db, outras, pedido, opcoes));
  return r.tipo === 'achada' ? r.empresa : null;
}
