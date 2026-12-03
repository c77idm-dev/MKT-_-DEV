import { createHash, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { devolucoes, evidencias, itensDevolucao } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import type { DadosNovaDevolucao } from '@/modules/devolucoes/criar';
import { FOTOS_DO_PACOTE_V2, type SituacaoProcessamento, type TipoEvidencia } from '@/modules/midia/dominio';
import { criarDevolucaoV2, type EstadoV2 } from '../../../tests/helpers/fabricas';

/**
 * SÓ PARA TESTES (integração e e2e da Frente B). A fábrica `criarDevolucaoV2` nasce pelo interruptor FLUXO_DAS_NOVAS (1 até a
 * integração da E34) e o CHECK `devolucoes_fluxo_estados_v2` recusa Aguardando análise/guardar no fluxo 1: aqui a devolução
 * nasce em conferência, vira fluxo 2 e só então vai ao estado pedido, com os mesmos campos da fábrica.
 * Pedido ao integrador: `fluxoVersao: 2` no `set` de `criarDevolucaoV2`; depois disso esta função vira um atalho.
 */
export async function devolucaoV2Teste(
  db: DbOuTx,
  p: {
    status: EstadoV2;
    empresaId?: string;
    criador: UsuarioSessao;
    operador?: UsuarioSessao;
    gestor?: UsuarioSessao;
    dados?: Partial<DadosNovaDevolucao>;
    destino?: 'BOM' | 'PROBLEMA';
    /** Cria as 12 fotos do pacote nesta situação (padrão: PRONTA). `false`: sem fotos. */
    fotos?: SituacaoProcessamento | false;
  },
) {
  const ordem: EstadoV2[] = ['PENDENTE_CHEGADA', 'AGUARDANDO_CONFERENCIA', 'EM_CONFERENCIA', 'AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR', 'AGUARDANDO_NF'];
  const alcancou = (e: EstadoV2) => ordem.indexOf(p.status) >= ordem.indexOf(e);
  const inicial: EstadoV2 = alcancou('AGUARDANDO_ANALISE') ? 'EM_CONFERENCIA' : p.status;
  const criada = await criarDevolucaoV2(db, { ...p, status: inicial });
  const agora = new Date();
  const op = p.operador?.id ?? null;
  const ge = p.gestor?.id ?? null;
  const destino = p.destino ?? 'BOM';
  await db
    .update(devolucoes)
    .set({
      fluxoVersao: 2,
      status: p.status,
      ...(alcancou('AGUARDANDO_ANALISE') ? { enviadaAnaliseEm: agora, enviadaAnalisePor: op, dadosVersao: 1, conferenteId: null } : {}),
      ...(alcancou('AGUARDANDO_GUARDAR') ? { analisadaEm: agora, analisadaPor: ge, decisaoVersao: 1 } : {}),
      ...(alcancou('AGUARDANDO_NF') ? { guardadaEm: agora, guardadaPor: op, conferidaEm: agora } : {}),
    })
    .where(eq(devolucoes.id, criada.id));
  if (alcancou('AGUARDANDO_GUARDAR')) {
    await db
      .update(itensDevolucao)
      .set({
        destino,
        motivo: destino === 'PROBLEMA' ? 'AVARIADO' : null,
        ...(alcancou('AGUARDANDO_NF') ? { status: 'AGUARDANDO_NF' as const } : {}),
      })
      .where(eq(itensDevolucao.devolucaoId, criada.id));
  }
  const fotos = p.fotos === false || !alcancou('EM_CONFERENCIA') ? {} : await fotosV2Teste(db, criada.id, { situacao: p.fotos ?? 'PRONTA', usuarioId: op });
  return { ...criada, fotos };
}

/** As 12 fotos do pacote (ou só `tipos`), com hash final distinto por foto. Devolve o id de cada tipo. */
export async function fotosV2Teste(
  db: DbOuTx,
  devolucaoId: string,
  o: { situacao?: SituacaoProcessamento; usuarioId?: string | null; tipos?: readonly TipoEvidencia[] } = {},
): Promise<Partial<Record<TipoEvidencia, string>>> {
  const ids: Partial<Record<TipoEvidencia, string>> = {};
  const situacao = o.situacao ?? 'PRONTA';
  for (const tipo of o.tipos ?? FOTOS_DO_PACOTE_V2) {
    const id = randomUUID();
    const pronta = situacao === 'PRONTA';
    await db.insert(evidencias).values({
      id,
      devolucaoId,
      tipo,
      tipoConteudo: 'image/jpeg',
      caminho: pronta ? `devolucoes/${devolucaoId}/${id}.jpg` : null,
      provedor: pronta ? 'disco' : null,
      tamanhoOriginal: 1000,
      tamanho: pronta ? 900 : null,
      sha256Original: createHash('sha256').update(`original-${id}`).digest('hex'),
      sha256Final: pronta ? createHash('sha256').update(`final-${id}`).digest('hex') : null,
      situacaoProcessamento: situacao,
      idCliente: randomUUID(),
      enviadoPor: o.usuarioId ?? null,
      processadoEm: pronta ? new Date() : null,
    });
    ids[tipo] = id;
  }
  return ids;
}
