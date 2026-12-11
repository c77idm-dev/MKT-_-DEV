import { and, desc, eq, ne, sql } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { conversasRetirada, retiradasFull } from '@/db/schema';
import { retiradaVisivel } from '@/modules/apagadas/filtro';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { empresasPorId, exigirAcessoEmpresa } from '@/modules/empresas/acesso';
import { ErroEmpresa } from '@/modules/empresas/tipos';
import { registrarEvento } from '@/modules/historico/eventos';
import { exigirGestor, travar } from './correcoes';
import { ErroRetirada } from './erros';

export type EntradaMudarEmpresaRetirada = { retiradaId: string; empresaId: string; motivo: string };

/** Mesmo limite do motivo do "Mudar de empresa" da devolução. */
const MOTIVO_MIN = 3;
const MOTIVO_MAX = 500;

/**
 * (extra, 11/12; E34, contrato §8.5, "empresaDaRetirada idem") "Mudar de empresa" do Corrigir (Gestor) na Retirada do Full,
 * espelhando o da devolução (`devolucoes/mudar-empresa.ts`). Pedido do Nathan: a RF-000013 foi aberta na empresa errada.
 *
 * - Só o Gestor (`administrar`), com motivo (3 a 500 letras), que vai para o histórico.
 * - Em qualquer situação (Aberta, Aguardando análise, Aguardando guardar, Conferida), nos dois fluxos: a retirada não vai a
 *   lote nem a NF, o único impedimento da devolução. Recusa a apagada (restaure antes).
 * - A empresa destino precisa ser do acesso, ativa e fora do balde "A classificar" (`exigirAcessoEmpresa` com escrita) e
 *   diferente da atual.
 * - A mesma etiqueta Aberta na mesma empresa é reaproveitada (`criarRetirada`): se a empresa destino já tem outra retirada
 *   Aberta (visível) com a mesma etiqueta, recusa, para não ficarem duas. A trava consultiva da etiqueta (espaço 3, a mesma
 *   do `criarRetirada`) impede que uma nasça no meio.
 * - Ordem das travas: retirada `FOR UPDATE` → trava da etiqueta → `conversas_retirada`. A conversa e as mensagens acompanham
 *   pelo `on update cascade` da chave composta; itens e fotos são ligados só pelo id da retirada (não guardam a empresa).
 *   As devoluções que chegaram pela etiqueta amarela nesta retirada não mudam (são registros próprios).
 * - Evento `empresa_alterada` na retirada: `{ antes, depois, motivo }`, como na devolução.
 */
export async function mudarEmpresaDaRetirada(
  db: Db,
  p: EntradaMudarEmpresaRetirada,
  usuario: UsuarioSessao,
  agora: Date = new Date(),
): Promise<{ empresa: string }> {
  exigirGestor(usuario, 'Só o Gestor muda a empresa de uma retirada.');
  const motivo = p.motivo.trim();
  if (motivo.length < MOTIVO_MIN) throw new ErroRetirada('Explique o motivo (pelo menos 3 letras).');
  if (motivo.length > MOTIVO_MAX) throw new ErroRetirada('Motivo: no máximo 500 caracteres.');
  return db.transaction(async (tx) => {
    const r = await travar(tx, p.retiradaId, usuario, { incluirApagada: true });
    if (r.apagadaEm) throw new ErroRetirada('Esta retirada está apagada: restaure-a antes de mudar a empresa.');
    const destino = await exigirAcessoEmpresa(tx, usuario, p.empresaId, { escrita: true }).catch((erro: unknown) => {
      if (erro instanceof ErroEmpresa) throw new ErroRetirada(erro.message);
      throw erro;
    });
    if (r.empresaId === destino.id) throw new ErroRetirada(`A retirada já é da empresa ${destino.nome}.`);

    // A mesma trava do `criarRetirada` (espaço 3 das travas por texto, pela etiqueta): nenhuma Aberta nasce no meio.
    await tx.execute(sql`select pg_advisory_xact_lock(3, hashtext(${r.codigoEtiqueta}))`);
    const [outra] = await tx
      .select({ codigo: retiradasFull.codigo })
      .from(retiradasFull)
      .where(
        and(
          eq(retiradasFull.codigoEtiqueta, r.codigoEtiqueta),
          eq(retiradasFull.situacao, 'ABERTA'),
          eq(retiradasFull.empresaId, destino.id),
          ne(retiradasFull.id, r.id),
          retiradaVisivel,
        ),
      )
      .orderBy(desc(retiradasFull.numero))
      .limit(1);
    if (outra) {
      throw new ErroRetirada(
        `A empresa ${destino.nome} já tem a ${outra.codigo} aberta com a mesma etiqueta (${r.codigoEtiqueta}). Continue por ela ou apague uma das duas antes de mudar a empresa.`,
      );
    }

    // Ordem das travas: retirada, depois a conversa. A conversa e as mensagens mudam junto pelo cascade da chave composta.
    await tx.select({ id: conversasRetirada.retiradaId }).from(conversasRetirada).where(eq(conversasRetirada.retiradaId, r.id)).for('update');
    const [antes] = r.empresaId ? await empresasPorId(tx, [r.empresaId]) : [];
    await tx.update(retiradasFull).set({ empresaId: destino.id }).where(eq(retiradasFull.id, r.id));
    await registrarEvento(tx, {
      entidade: 'retirada_full',
      entidadeId: r.id,
      acao: 'empresa_alterada',
      usuarioId: usuario.id,
      em: agora,
      dados: {
        antes: { empresaId: r.empresaId, nome: antes?.nome ?? null },
        depois: { empresaId: destino.id, nome: destino.nome },
        motivo,
        situacao: r.situacao,
      },
    });
    return { empresa: destino.nome };
  });
}
