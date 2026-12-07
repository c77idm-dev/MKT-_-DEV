import { and, desc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import type { Db, DbOuTx } from '@/db/client';
import { evidencias, itensRetiradaFull, retiradasFull } from '@/db/schema';
import { pode } from '@/modules/auth/permissoes';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { exigirAcessoRetirada } from '@/modules/empresas/acesso';
import { registrarEvento } from '@/modules/historico/eventos';
import { FLUXO_RETIRADA_E35, type SituacaoRetirada } from './dominio';
import { ErroRetirada } from './erros';
import { MENSAGEM_FLUXO_ANTIGO, semAcessoComoNaoEncontrada, travarRetirada } from './retiradas';
import { exigirTransicaoRetirada } from './transicoes';

/** (extra, E35) As recusas do "Guardei" (as mesmas da devolução, E34 R4). */
export const MENSAGEM_DECISAO_MUDOU_RETIRADA = 'A decisão mudou. Confira e guarde de novo.';
export const MENSAGEM_AGUARDE_GESTOR_RETIRADA = 'Aguarde o Gestor confirmar a edição.';
export const MENSAGEM_EDITADA_RETIRADA = 'A retirada foi editada. Confira e guarde de novo.';
export const MENSAGEM_FALTA_FOTO_GUARDADO_RETIRADA = 'Tire a foto do produto guardado no estoque.';

/**
 * (extra, E35) O fim comum dos dois fluxos da retirada (o "Concluir retirada" da v1 e o "Guardei" da v2), já com a retirada
 * travada: o item Bom entra na planilha Volta ao armazém (mantém a primeira data, E29), o que não é Bom perde a data (E30);
 * a retirada fica CONFERIDA com `concluida_em` (+ `extras`, ex. `guardada_em/por`) e o evento é gravado.
 */
export async function finalizarRetirada(
  tx: DbOuTx,
  p: {
    retiradaId: string;
    usuario: UsuarioSessao;
    agora: Date;
    de: SituacaoRetirada;
    evento: { acao: string; dados?: Record<string, unknown> };
    extras?: Partial<typeof retiradasFull.$inferInsert>;
  },
): Promise<void> {
  await tx
    .update(itensRetiradaFull)
    .set({ entrouNaPlanilhaEm: sql`coalesce(${itensRetiradaFull.entrouNaPlanilhaEm}, ${p.agora.toISOString()}::timestamptz)` })
    .where(and(eq(itensRetiradaFull.retiradaId, p.retiradaId), eq(itensRetiradaFull.destino, 'BOM')));
  // (extra, E30, revisão) O item que deixou de ser Bom perde a data: se o Gestor o trocar para Bom depois, ele entra na data da troca.
  await tx
    .update(itensRetiradaFull)
    .set({ entrouNaPlanilhaEm: null })
    .where(and(eq(itensRetiradaFull.retiradaId, p.retiradaId), ne(itensRetiradaFull.destino, 'BOM')));
  await tx
    .update(retiradasFull)
    .set({ ...p.extras, situacao: 'CONFERIDA', concluidaEm: p.agora })
    .where(eq(retiradasFull.id, p.retiradaId));
  await registrarEvento(tx, {
    entidade: 'retirada_full',
    entidadeId: p.retiradaId,
    acao: p.evento.acao,
    de: p.de,
    para: 'CONFERIDA',
    usuarioId: p.usuario.id,
    em: p.agora,
    ...(p.evento.dados ? { dados: p.evento.dados } : {}),
  });
}

/**
 * (extra, E35, §6) "Guardei no estoque" da retirada do fluxo novo: AGUARDANDO_GUARDAR → CONFERIDA, por quem opera e acessa a
 * empresa (conferida dentro da trava, R4). Recusa: edição do Operador depois da decisão ainda não aceita pelo Gestor
 * (`editada_apos_decisao_em`); `decisaoVersao`/`dadosVersao` diferentes das que a tela mostrou; sem a foto GUARDADO
 * (recebida, processando ou pronta; a que falhou não vale); item sem destino. Depois, `finalizarRetirada`: o Bom entra na planilha
 * Volta ao armazém agora (`entrou_na_planilha_em`), o Problema vai para a lista "Estoque Problema das retiradas". Nada vai ao ML.
 * Idempotente: repetir depois de guardada, com a mesma decisão, devolve sucesso.
 */
export async function guardarRetirada(
  db: Db,
  p: { retiradaId: string; dadosVersao: number; decisaoVersao: number },
  usuario: UsuarioSessao,
  agora: Date = new Date(),
): Promise<{ situacao: 'CONFERIDA' }> {
  if (!pode(usuario.perfil, 'operar_devolucoes')) throw new ErroRetirada('Seu perfil não guarda retiradas do Full.');
  exigirTransicaoRetirada({ de: 'AGUARDANDO_GUARDAR', para: 'CONFERIDA', ator: usuario.perfil }, 'Seu perfil não guarda retiradas do Full.');
  return db.transaction(async (tx) => {
    const r = await travarRetirada(tx, p.retiradaId, usuario);
    // R4: a empresa é conferida dentro da trava (também em `travarRetirada`); fora do acesso, "Retirada não encontrada.".
    await semAcessoComoNaoEncontrada(exigirAcessoRetirada(tx, usuario, p.retiradaId));
    if (r.fluxoVersao !== FLUXO_RETIRADA_E35) throw new ErroRetirada(MENSAGEM_FLUXO_ANTIGO);
    if (r.situacao === 'CONFERIDA' && r.guardadaEm && r.decisaoVersao === p.decisaoVersao) return { situacao: 'CONFERIDA' as const };
    if (r.situacao === 'AGUARDANDO_ANALISE') throw new ErroRetirada('O Gestor ainda não decidiu esta retirada.');
    if (r.situacao !== 'AGUARDANDO_GUARDAR') throw new ErroRetirada('Esta retirada não está para guardar.');
    if (r.editadaAposDecisaoEm) throw new ErroRetirada(MENSAGEM_AGUARDE_GESTOR_RETIRADA);
    if (r.decisaoVersao !== p.decisaoVersao) throw new ErroRetirada(MENSAGEM_DECISAO_MUDOU_RETIRADA);
    if (r.dadosVersao !== p.dadosVersao) throw new ErroRetirada(MENSAGEM_EDITADA_RETIRADA);

    const [foto] = await tx
      .select({ id: evidencias.id, sha256Final: evidencias.sha256Final })
      .from(evidencias)
      .where(
        and(
          eq(evidencias.retiradaId, p.retiradaId),
          isNull(evidencias.itemRetiradaId),
          eq(evidencias.tipo, 'GUARDADO'),
          inArray(evidencias.situacaoProcessamento, ['RECEBIDA', 'PROCESSANDO', 'PRONTA']),
        ),
      )
      .orderBy(desc(evidencias.enviadoEm))
      .limit(1);
    if (!foto) throw new ErroRetirada(MENSAGEM_FALTA_FOTO_GUARDADO_RETIRADA);

    const itens = await tx
      .select({ destino: itensRetiradaFull.destino, quantidade: itensRetiradaFull.quantidade })
      .from(itensRetiradaFull)
      .where(eq(itensRetiradaFull.retiradaId, p.retiradaId));
    if (itens.length === 0 || itens.some((i) => !i.destino)) throw new ErroRetirada('A decisão do Gestor está incompleta. Fale com o Gestor.');
    const bom = itens.filter((i) => i.destino === 'BOM');
    const problema = itens.filter((i) => i.destino === 'PROBLEMA');
    const soma = (lista: { quantidade: number }[]) => lista.reduce((n, i) => n + i.quantidade, 0);
    await finalizarRetirada(tx, {
      retiradaId: p.retiradaId,
      usuario,
      agora,
      de: 'AGUARDANDO_GUARDAR',
      evento: {
        acao: 'retirada_full_guardada',
        dados: {
          decisaoVersao: r.decisaoVersao,
          itensBom: bom.length,
          itensProblema: problema.length,
          unidadesBom: soma(bom),
          unidadesProblema: soma(problema),
          evidenciaId: foto.id,
          sha256Final: foto.sha256Final,
        },
      },
      extras: { guardadaEm: agora, guardadaPor: usuario.id },
    });
    return { situacao: 'CONFERIDA' as const };
  });
}
