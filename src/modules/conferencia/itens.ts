import { and, eq, inArray } from 'drizzle-orm';
import type { Db, DbOuTx } from '@/db/client';
import { itensDevolucao, produtos } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { resolverCodigoLido, type ProdutoCandidato } from '@/modules/catalogo/codigo-lido';
import { pareceEan } from '@/modules/catalogo/leitura-codigo';
import { ErroConferencia } from './erros';
import { compararEan, validarItem, type EntradaItem, type ResultadoComparacao } from './regras';
import { exigirConferente } from './trava';

/** Durante a conferência a unidade continua PENDENTE: destino, motivo e campos podem ser gravados e trocados (contrato §4.6). */
export async function salvarItem(db: Db, devolucaoId: string, itemId: string, entrada: EntradaItem, usuario: UsuarioSessao): Promise<void> {
  const { colunas, erros } = validarItem(entrada);
  if (!colunas) throw new ErroConferencia(erros.join('; '));
  await db.transaction(async (tx) => {
    await exigirConferente(tx, devolucaoId, usuario);
    const [gravado] = await tx
      .update(itensDevolucao)
      .set(colunas)
      .where(and(eq(itensDevolucao.id, itemId), eq(itensDevolucao.devolucaoId, devolucaoId), eq(itensDevolucao.status, 'PENDENTE')))
      .returning({ id: itensDevolucao.id });
    if (!gravado) throw new ErroConferencia('Unidade não encontrada nesta devolução.');
  });
}

export type ResultadoEan = {
  /** (extra) 'escolher': o SKU casa com mais de um produto; nada foi conferido e `candidatos` é a lista para a pessoa escolher. */
  situacao: 'confere' | 'diverge' | 'sem_referencia' | 'confirmado' | 'escolher';
  produtoRecebido: { sku: string; descricao: string } | null;
  sugerirMotivo: 'DIVERGENTE' | null;
  /**
   * (extra) Só aparece quando a leitura foi pelo SKU ('SKU') ou o texto não é EAN nem SKU de ninguém ('DESCONHECIDO', só
   * quando não é só dígitos); a leitura por EAN continua sem o campo.
   */
  codigoUsado?: 'SKU' | 'DESCONHECIDO';
  candidatos?: ProdutoCandidato[];
};

async function resumoProduto(tx: DbOuTx, id: string | null): Promise<{ sku: string; descricao: string } | null> {
  if (!id) return null;
  const [p] = await tx.select({ sku: produtos.sku, descricao: produtos.descricao }).from(produtos).where(eq(produtos.id, id));
  return p ?? null;
}

/**
 * Leitura do código de barras da unidade (spec §6.3). `lido = null`: "não dá para ler, o produto é o esperado".
 * O código lido é guardado como veio (sem espaços, em maiúsculas) para a Busca Avançada.
 *
 * (extra) O mesmo campo aceita o EAN ou o SKU: tenta o EAN e, se não achar, procura pelo SKU (ver `resolverCodigoLido`). A
 * conferência continua igual: o SKU precisa ser o do produto esperado desta unidade; o SKU de outro produto dá o mesmo aviso
 * de produto errado do EAN. Se o SKU casa com mais de um produto, devolve `situacao: 'escolher'` e não grava nada; a pessoa
 * toca num deles e a tela repete a leitura com `escolhidoId`, que o servidor confere de novo entre os candidatos.
 */
export async function registrarEan(
  db: Db,
  devolucaoId: string,
  itemId: string,
  lidoBruto: string | null,
  usuario: UsuarioSessao,
  escolhidoId?: string,
): Promise<ResultadoEan> {
  const lido = lidoBruto === null ? null : lidoBruto.replace(/\s+/g, '').toUpperCase();
  if (lido !== null && (lido.length === 0 || lido.length > 50)) {
    throw new ErroConferencia('Leia ou digite o código de barras (até 50 caracteres).');
  }
  return db.transaction(async (tx) => {
    await exigirConferente(tx, devolucaoId, usuario);
    const [item] = await tx
      .select({ esperadoId: itensDevolucao.produtoEsperadoId, skuEsperado: itensDevolucao.sku, eanEsperado: produtos.ean })
      .from(itensDevolucao)
      .leftJoin(produtos, eq(produtos.id, itensDevolucao.produtoEsperadoId))
      .where(and(eq(itensDevolucao.id, itemId), eq(itensDevolucao.devolucaoId, devolucaoId), eq(itensDevolucao.status, 'PENDENTE')));
    if (!item) throw new ErroConferencia('Unidade não encontrada nesta devolução.');

    if (lido === null) {
      await tx.update(itensDevolucao).set({ eanLido: null, codigoLidoTipo: null, produtoRecebidoId: item.esperadoId }).where(eq(itensDevolucao.id, itemId));
      return { situacao: 'confirmado', produtoRecebido: await resumoProduto(tx, item.esperadoId), sugerirMotivo: null };
    }

    // Pelo EAN sem zeros à esquerda; se o esperado estiver entre os achados, ele vence. Só sem achar por EAN, pelo SKU.
    const r = await resolverCodigoLido(tx, lidoBruto!, { tipo: 'item', produtoEsperadoId: item.esperadoId, skuEsperado: item.skuEsperado }, escolhidoId);
    if (r.tipo === 'escolha_invalida') throw new ErroConferencia('Escolha um dos produtos da lista.');
    if (r.tipo === 'varios') return { situacao: 'escolher', produtoRecebido: null, sugerirMotivo: null, codigoUsado: 'SKU', candidatos: r.candidatos };
    const esperado = item.esperadoId ? { id: item.esperadoId, ean: item.eanEsperado } : null;

    if (r.tipo === 'achou' && r.codigoUsado === 'SKU') {
      // O SKU lido fica guardado como foi lido (aparado, em maiúsculas); `codigo_lido_tipo` diz que não é um EAN.
      const sku = lidoBruto!.trim().toUpperCase();
      // O SKU do item esperado confere (é o pedido: o SKU bate certinho); o de outro produto dá o aviso de produto errado.
      const c = r.esperado
        ? { situacao: (esperado ? 'confere' : 'sem_referencia') as 'confere' | 'sem_referencia', produtoRecebidoId: item.esperadoId, sugerirMotivo: null }
        : compararEan({ esperado, lido, achado: r.produto });
      await tx.update(itensDevolucao).set({ eanLido: sku, codigoLidoTipo: 'SKU', produtoRecebidoId: c.produtoRecebidoId }).where(eq(itensDevolucao.id, itemId));
      return { situacao: c.situacao, produtoRecebido: await resumoProduto(tx, c.produtoRecebidoId), sugerirMotivo: c.sugerirMotivo, codigoUsado: 'SKU' };
    }

    // (extra) Texto que não é só dígitos e não é EAN nem SKU de ninguém (um SKU digitado errado): não é um EAN. Guarda o que foi
    // lido como 'DESCONHECIDO', dá o aviso de produto errado e nunca confirma o esperado (o EAN desconhecido segue como sempre).
    if (r.tipo === 'nao_achou' && !pareceEan(lido)) {
      await tx.update(itensDevolucao).set({ eanLido: lido, codigoLidoTipo: 'DESCONHECIDO', produtoRecebidoId: null }).where(eq(itensDevolucao.id, itemId));
      return { situacao: 'diverge', produtoRecebido: null, sugerirMotivo: 'DIVERGENTE', codigoUsado: 'DESCONHECIDO' };
    }

    const achado = r.tipo === 'achou' ? r.produto : null;
    // (extra, 14/12) O EAN lido é do mesmo SKU com ou sem "V" no fim (`101308` e `101308V`): o esperado confere, mesmo sem EAN
    // no cadastro dele. Quando o EAN é o do próprio esperado, `compararEan` já dava "confere": nada muda nesse caso.
    const c: ResultadoComparacao =
      r.tipo === 'achou' && r.esperado && esperado
        ? { situacao: 'confere', produtoRecebidoId: esperado.id, sugerirMotivo: null }
        : compararEan({ esperado, lido, achado });
    await tx.update(itensDevolucao).set({ eanLido: lido, codigoLidoTipo: 'EAN', produtoRecebidoId: c.produtoRecebidoId }).where(eq(itensDevolucao.id, itemId));
    return { situacao: c.situacao, produtoRecebido: await resumoProduto(tx, c.produtoRecebidoId), sugerirMotivo: c.sugerirMotivo };
  });
}

/** Só para a conclusão: as unidades da devolução, na ordem. */
export async function unidadesDaDevolucao(tx: DbOuTx, devolucaoId: string, ids?: string[]) {
  return tx
    .select({
      id: itensDevolucao.id,
      unidade: itensDevolucao.unidade,
      status: itensDevolucao.status,
      destino: itensDevolucao.destino,
      motivo: itensDevolucao.motivo,
      eanLido: itensDevolucao.eanLido,
      codigoLidoTipo: itensDevolucao.codigoLidoTipo,
      produtoEsperadoId: itensDevolucao.produtoEsperadoId,
      produtoRecebidoId: itensDevolucao.produtoRecebidoId,
    })
    .from(itensDevolucao)
    .where(and(eq(itensDevolucao.devolucaoId, devolucaoId), ids ? inArray(itensDevolucao.id, ids) : undefined))
    .orderBy(itensDevolucao.unidade);
}
