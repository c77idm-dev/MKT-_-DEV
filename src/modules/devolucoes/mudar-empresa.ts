import { and, desc, eq, isNotNull } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { conversas, devolucoes, empresas, itensDevolucao, reclamacoesMl } from '@/db/schema';
import { ehUuid } from '@/lib/uuid';
import { pode } from '@/modules/auth/permissoes';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { empresasPorId, exigirAcessoDevolucao, exigirAcessoEmpresa } from '@/modules/empresas/acesso';
import { registrarEvento } from '@/modules/historico/eventos';
import { AVISOS_CORRECAO } from './avisos-correcao';
import type { ResultadoCorrecao } from './correcoes';
import { ErroDevolucao } from './erros';
import { travandoComEsperaCurta } from './espera-da-linha';

export type EntradaMudarEmpresa = { devolucaoId: string; empresaId: string; motivo: string };

/** Mesmo limite do motivo de cancelar (`encerrarPendente`). */
const MOTIVO_MIN = 3;
const MOTIVO_MAX = 500;

/**
 * (extra, E34; contrato §8.5) "Mudar de empresa" do Corrigir (Gestor): corrige a empresa da devolução. A ordem das travas
 * é a do projeto (devolução `FOR UPDATE` com espera curta, depois `conversas`); a conversa e as mensagens acompanham pelo
 * `on update cascade` da chave composta (R3: não se atualizam à mão). Recusa a apagada (restaure antes), a devolução com
 * unidade num lote (o lote é de um fornecedor só e já reúne as empresas, pergunta 10) e a empresa destino inativa ou o
 * balde "A classificar". A devolução do ML cuja conta é de outra empresa também muda (é correção), com aviso: a
 * sincronização nunca sobrescreve a empresa já gravada (R2).
 */
export async function mudarEmpresaDaDevolucao(
  db: Db,
  p: EntradaMudarEmpresa,
  usuario: UsuarioSessao,
  agora: Date = new Date(),
): Promise<ResultadoCorrecao> {
  if (!pode(usuario.perfil, 'administrar')) throw new ErroDevolucao('Só o Gestor muda a empresa de uma devolução.');
  const motivo = p.motivo.trim();
  if (motivo.length < MOTIVO_MIN) throw new ErroDevolucao('Explique o motivo (pelo menos 3 letras).');
  if (motivo.length > MOTIVO_MAX) throw new ErroDevolucao('Motivo: no máximo 500 caracteres.');
  if (!ehUuid(p.devolucaoId)) throw new ErroDevolucao('Devolução não encontrada.');
  return db.transaction(async (tx) => {
    await exigirAcessoDevolucao(tx, usuario, p.devolucaoId);
    const [dev] = await travandoComEsperaCurta(tx, () =>
      tx
        .select({ id: devolucoes.id, empresaId: devolucoes.empresaId, apagadaEm: devolucoes.apagadaEm })
        .from(devolucoes)
        .where(eq(devolucoes.id, p.devolucaoId))
        .for('update'),
    );
    if (!dev) throw new ErroDevolucao('Devolução não encontrada.');
    if (dev.apagadaEm) throw new ErroDevolucao('Esta devolução está apagada: restaure-a antes de mudar a empresa.');
    const destino = await exigirAcessoEmpresa(tx, usuario, p.empresaId, { escrita: true });
    if (dev.empresaId === destino.id) throw new ErroDevolucao(`A devolução já é da empresa ${destino.nome}.`);
    const [emLote] = await tx
      .select({ unidade: itensDevolucao.unidade })
      .from(itensDevolucao)
      .where(and(eq(itensDevolucao.devolucaoId, dev.id), isNotNull(itensDevolucao.loteId)))
      .limit(1);
    if (emLote) throw new ErroDevolucao(`A unidade ${emLote.unidade} está num lote: a empresa não muda enquanto ela estiver num lote.`);
    // Ordem das travas (§5.2): devolução, depois a conversa. A conversa muda junto pelo cascade da chave composta.
    await tx.select({ id: conversas.devolucaoId }).from(conversas).where(eq(conversas.devolucaoId, dev.id)).for('update');
    const [antes] = dev.empresaId ? await empresasPorId(tx, [dev.empresaId]) : [];
    await tx.update(devolucoes).set({ empresaId: destino.id, atualizadaEm: agora }).where(eq(devolucoes.id, dev.id));

    // A conta do ML da devolução (a reclamação mais recente) pertence a outra empresa: muda assim mesmo, com aviso.
    const [conta] = await tx
      .select({ empresaId: empresas.id, nome: empresas.nome })
      .from(reclamacoesMl)
      .innerJoin(empresas, eq(empresas.contaBitbrain, reclamacoesMl.conta))
      .where(eq(reclamacoesMl.devolucaoId, dev.id))
      .orderBy(desc(reclamacoesMl.sincronizadaEm))
      .limit(1);
    const aviso = conta && conta.empresaId !== destino.id ? AVISOS_CORRECAO.conta_ml_outra_empresa : null;
    await registrarEvento(tx, {
      entidade: 'devolucao',
      entidadeId: dev.id,
      acao: 'empresa_alterada',
      usuarioId: usuario.id,
      em: agora,
      dados: {
        antes: { empresaId: dev.empresaId, nome: antes?.nome ?? null },
        depois: { empresaId: destino.id, nome: destino.nome },
        motivo,
        ...(aviso ? { contaMLDeOutraEmpresa: conta?.nome ?? null } : {}),
      },
    });
    return { aviso };
  });
}

/** (extra, E34) Para a confirmação na tela: a empresa da conta do ML da devolução (null fora do ML ou sem empresa da conta). */
export async function empresaDaContaML(db: Db, devolucaoId: string): Promise<{ id: string; nome: string } | null> {
  if (!ehUuid(devolucaoId)) return null;
  const [conta] = await db
    .select({ id: empresas.id, nome: empresas.nome })
    .from(reclamacoesMl)
    .innerJoin(empresas, eq(empresas.contaBitbrain, reclamacoesMl.conta))
    .where(eq(reclamacoesMl.devolucaoId, devolucaoId))
    .orderBy(desc(reclamacoesMl.sincronizadaEm))
    .limit(1);
  return conta ? { id: conta.id, nome: conta.nome } : null;
}
