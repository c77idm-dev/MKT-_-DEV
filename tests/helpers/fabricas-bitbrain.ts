import { eq } from 'drizzle-orm';
import { EMPRESAS_FALSAS } from '@/conectores/marketplace/bitbrain/falso';
import type { DbOuTx } from '@/db/client';
import { contasBitbrain, contasMarketplace } from '@/db/schema';
import { TOKEN_BITBRAIN_FALSO, URL_BITBRAIN_FALSO } from '@/lib/env';
import type { ConfigML } from '@/modules/mercado-livre/config';
import { conectarContaDireta } from '@/modules/mercado-livre/contas-diretas';
import { criarUsuarioTeste } from './fabricas';
import { configMLTeste, tokensTeste } from './fabricas-ml';

/** Config do modo bitbrain com o Bitbrain falso (D3). Sem vitest: o e2e também importa este arquivo. */
export function configBitbrainTeste(mudancas: Partial<ConfigML> = {}): ConfigML {
  return configMLTeste({ modo: 'bitbrain', bitbrainUrl: URL_BITBRAIN_FALSO, bitbrainToken: TOKEN_BITBRAIN_FALSO, permitirFalsos: true, ...mudancas });
}

/** As contas do Bitbrain falso no banco; as de `recebe` já marcadas. */
export async function contasFalsasTeste(db: DbOuTx, p: { recebe?: string[] } = {}): Promise<void> {
  for (const e of EMPRESAS_FALSAS) {
    const recebeDevolucoes = (p.recebe ?? []).includes(e.empresa);
    await db
      .insert(contasBitbrain)
      .values({ empresa: e.empresa, nome: e.nome, sellerId: e.seller_id, recebeDevolucoes })
      .onConflictDoUpdate({ target: contasBitbrain.empresa, set: { recebeDevolucoes, disponivel: true } });
  }
}

/**
 * (extra) Uma conta do Bitbrain ligada direto ao ML, com os tokens falsos de tokensTeste (o ML falso os aceita).
 * O `sellerId` tem de ser único entre as contas: a conexão recusa vendedor repetido.
 */
export async function contaDiretaTeste(
  db: DbOuTx,
  p: { conta: string; sellerId: string; recebe?: boolean; disponivel?: boolean; situacao?: 'ATIVA' | 'RECONECTAR'; expiraEm?: Date },
): Promise<{ contaId: string }> {
  const valores = { sellerId: p.sellerId, recebeDevolucoes: p.recebe ?? false, disponivel: p.disponivel ?? true };
  await db
    .insert(contasBitbrain)
    .values({ empresa: p.conta, nome: p.conta, ...valores })
    .onConflictDoUpdate({ target: contasBitbrain.empresa, set: valores });
  const gestor = await criarUsuarioTeste(db, 'GESTOR');
  const tokens = tokensTeste({ userId: Number(p.sellerId), ...(p.expiraEm ? { expiraEm: p.expiraEm.toISOString() } : {}) });
  const { contaId } = await conectarContaDireta(db, { tokens, conta: p.conta, usuario: gestor, config: configMLTeste(), agora: new Date() });
  if (p.situacao === 'RECONECTAR') await db.update(contasMarketplace).set({ situacao: 'RECONECTAR' }).where(eq(contasMarketplace.id, contaId));
  return { contaId };
}
