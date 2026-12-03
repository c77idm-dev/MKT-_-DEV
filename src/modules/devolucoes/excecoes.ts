import { and, eq, inArray, sql } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { devolucoes, itensDevolucao, notasFiscais } from '@/db/schema';
import { ehUuid } from '@/lib/uuid';
import { devolucaoVisivel } from '@/modules/apagadas/filtro';
import { pode } from '@/modules/auth/permissoes';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { idsDosProdutos } from '@/modules/catalogo/produtos';
import { exigirAcessoDevolucao } from '@/modules/empresas/acesso';
import { registrarEvento } from '@/modules/historico/eventos';
import { descartarOkPendente } from '@/modules/mercado-livre/resultado';
import type { ResultadoCorrecao } from './correcoes';
import { contestacaoDa, descartarContestacao } from './contestacao-correcao';
import {
  chavePedido,
  codigosAtivosPorPedido,
  codigosNaoIdentificadosPorRastreio,
  expandirUnidades,
  mensagemLimiteUnidades,
  mensagemRastreioNaoIdentificado,
  validarNovaDevolucao,
  type EntradaNovaDevolucao,
} from './criar';
import { LIMITE_UNIDADES_DEVOLUCAO, type StatusDevolucao } from './dominio';
import { ErroDevolucao } from './erros';
import { travandoComEsperaCurta } from './espera-da-linha';
import { exigirTransicao } from './transicoes';

const MENSAGEM_NOTA_ATIVA = {
  PROCESSANDO: 'A NF de devolução está em processamento: espere o resultado antes de corrigir.',
  AUTORIZADA: 'A devolução tem NF de devolução autorizada: o Fiscal cancela a NF antes.',
} as const;

/**
 * (extra, emenda E29) O que já saiu do sistema não volta: as correções do Gestor que mexem na conferência ou no status
 * recusam a devolução com NF de devolução autorizada (o Fiscal cancela antes) ou ainda em processamento (a autorização
 * mudaria a devolução por baixo da correção). A rejeitada não conta: ela só sai de novo em Aguardando NF.
 */
export async function exigirSemNotaAtiva(tx: DbOuTx, devolucaoId: string): Promise<void> {
  const [nota] = await tx
    .select({ situacao: notasFiscais.situacao })
    .from(notasFiscais)
    .where(and(eq(notasFiscais.devolucaoId, devolucaoId), inArray(notasFiscais.situacao, ['PROCESSANDO', 'AUTORIZADA'])))
    .limit(1);
  if (nota) throw new ErroDevolucao(MENSAGEM_NOTA_ATIVA[nota.situacao as keyof typeof MENSAGEM_NOTA_ATIVA]);
}

/**
 * Onde o Gestor cancela ou marca como extraviada: antes da chegada (spec §5.2) e, desde a E29 (extra), enquanto a
 * conferência não terminou. Em Aguardando NF não: reabre-se a conferência antes (decisão do usuário de 30/11).
 */
const ENCERRAVEIS: readonly StatusDevolucao[] = [
  'PENDENTE_CHEGADA',
  'AGUARDANDO_CONFERENCIA',
  'EM_CONFERENCIA',
  // (extra, E34) Antes do "Guardei" o produto ainda não está no estoque (contrato §4.3).
  'AGUARDANDO_ANALISE',
  'AGUARDANDO_GUARDAR',
];
const MENSAGEM_SO_GESTOR = 'Só o Gestor cancela ou marca como extraviada uma devolução.';

/**
 * Spec §5.2: Pendente de chegada → Cancelada ou Extraviada, por ação manual do Gestor, com motivo no histórico.
 * (extra, emenda E29) Vale também em Aguardando conferência e Em conferência, só para o Gestor, e solta a trava da conferência.
 * Em Aguardando NF (já conferida) não vale: o Gestor reabre a conferência antes. O nome continua o da E24.
 * (revisão da E29) As pendências do ML saem junto: a contestação que ainda espera o Gestor é descartada (a enviada fica e a tela
 * avisa; a que falhou no envio e a de envio pedido saem junto, e a tela diz que o envio não vai) e o "OK" só pendente (modo bitbrain) sai de "Respostas para dar no ML", cada um com o seu evento.
 * A devolução é lida com trava (FOR UPDATE): se dois Gestores agem ao mesmo tempo, só um vence e só um evento é gravado.
 */
export async function encerrarPendente(
  db: DbOuTx,
  id: string,
  para: 'CANCELADA' | 'EXTRAVIADA',
  motivoBruto: string,
  usuario: UsuarioSessao,
  agora: Date = new Date(),
): Promise<ResultadoCorrecao> {
  exigirTransicao({ de: 'PENDENTE_CHEGADA', para, ator: usuario.perfil }, MENSAGEM_SO_GESTOR);
  const motivo = motivoBruto.trim();
  if (motivo.length < 3) throw new ErroDevolucao('Explique o motivo (pelo menos 3 letras).');
  if (motivo.length > 500) throw new ErroDevolucao('Motivo: no máximo 500 caracteres.');
  if (!ehUuid(id)) throw new ErroDevolucao('Devolução não encontrada.');
  return db.transaction(async (tx) => {
    // (extra, E34) Fora do acesso à empresa da devolução: "não encontrada", como o id que não existe.
    await exigirAcessoDevolucao(tx, usuario, id);
    const [d] = await travandoComEsperaCurta(tx, () =>
      tx
        .select({ status: devolucoes.status, conferenteId: devolucoes.conferenteId })
        .from(devolucoes)
        .where(and(eq(devolucoes.id, id), devolucaoVisivel))
        .for('update'),
    );
    if (!d) throw new ErroDevolucao('Devolução não encontrada.');
    if (!ENCERRAVEIS.includes(d.status)) {
      throw new ErroDevolucao(
        d.status === 'AGUARDANDO_NF'
          ? 'Para cancelar uma devolução já conferida, reabra a conferência primeiro.'
          : 'Só dá para cancelar ou marcar como extraviada uma devolução Pendente de chegada, em Aguardando conferência, Em conferência, Aguardando análise do Gestor ou Aguardando guardar.',
      );
    }
    exigirTransicao({ de: d.status, para, ator: usuario.perfil }, MENSAGEM_SO_GESTOR);
    const soltarTrava = d.status === 'EM_CONFERENCIA';
    await tx
      .update(devolucoes)
      .set({ status: para, atualizadaEm: agora, ...(soltarTrava ? { conferenteId: null, conferenciaIniciadaEm: null } : {}) })
      .where(eq(devolucoes.id, id));
    // A que falhou no envio e a de envio pedido saem junto (nada mais as envia; a tela avisa da pedida); só a enviada fica.
    const antesDaContestacao = await contestacaoDa(tx, id, { travar: true });
    const { descartada, aviso } = await descartarContestacao(tx, id, { encerrando: true });
    await descartarOkPendente(tx, id, agora, usuario.id, `Devolução ${para === 'CANCELADA' ? 'cancelada' : 'marcada como extraviada'} pelo Gestor.`);
    await registrarEvento(tx, {
      entidade: 'devolucao',
      entidadeId: id,
      acao: para === 'CANCELADA' ? 'cancelada' : 'extraviada',
      de: d.status,
      para,
      usuarioId: usuario.id,
      dados: {
        motivo,
        antes: { status: d.status, ...(soltarTrava ? { conferenteId: d.conferenteId } : {}) },
        depois: { status: para, ...(soltarTrava ? { conferenteId: null } : {}) },
        ...(descartada ? { contestacaoDescartada: descartada } : {}),
        ...(descartada && antesDaContestacao?.status === 'FALHOU' ? { contestacaoDescartadaFalhou: true } : {}),
        ...(descartada && antesDaContestacao?.status === 'AGUARDANDO_GESTOR' && antesDaContestacao.revisadoPor ? { contestacaoDescartadaEnvioPedido: true } : {}),
      },
      em: agora,
    });
    return { aviso };
  });
}

async function codigoDaDevolucao(db: DbOuTx, id: string): Promise<string | null> {
  const [d] = await db.select({ codigo: devolucoes.codigo }).from(devolucoes).where(eq(devolucoes.id, id)).limit(1);
  return d?.codigo ?? null;
}

/**
 * Spec §5.2: depois que o pedido certo é descoberto, o Gestor liga o pacote não identificado a ele e a marca sai.
 * Preenche canal, pedido, reclamação, transportadora e (opcionalmente) os itens. "Juntar duas devoluções" fica para depois.
 * O UPDATE é condicional a `nao_identificada`: se dois Gestores identificam ao mesmo tempo, só um vence.
 * (extra, E32) Se o Operador já informou os produtos no Recebimento, as unidades existem e ficam como estão: a identificação
 * liga canal e pedido (o pedido de referência do Operador é substituído) e recusa itens novos; a própria devolução não conta
 * como "outra" com o mesmo pedido.
 */
export async function identificarDevolucao(
  db: DbOuTx,
  id: string,
  entrada: EntradaNovaDevolucao,
  usuario: UsuarioSessao,
  agora: Date = new Date(),
): Promise<void> {
  if (!pode(usuario.perfil, 'administrar')) throw new ErroDevolucao('Só o Gestor identifica um pacote não identificado.');
  if (!ehUuid(id)) throw new ErroDevolucao('Devolução não encontrada.');
  await exigirAcessoDevolucao(db, usuario, id);
  const { dados, erros } = validarNovaDevolucao(entrada, { exigirItens: false });
  if (!dados) throw new ErroDevolucao(erros.join('; '));
  // Conferência de pedido duplicado fora da transação: padrão aceito (PF7), a corrida é estreita e o Gestor revê.
  const outra = (await codigosAtivosPorPedido(db, [{ canal: dados.canal, pedido: dados.pedido }])).get(chavePedido(dados.canal, dados.pedido));
  if (outra && outra !== (await codigoDaDevolucao(db, id))) {
    throw new ErroDevolucao(`O pedido já tem a devolução ${outra}. Se ela ainda está pendente de chegada, cancele-a e tente de novo.`);
  }
  // Rastreio informado que já é de OUTRO pacote não identificado ativo: o próprio pacote não conta.
  if (dados.rastreio) {
    const outroPacote = (await codigosNaoIdentificadosPorRastreio(db, [dados.rastreio], id)).get(dados.rastreio);
    if (outroPacote) throw new ErroDevolucao(mensagemRastreioNaoIdentificado(outroPacote));
  }
  const unidades = expandirUnidades(dados.itens);
  const produtosPorSku = await idsDosProdutos(db, [...new Set(unidades)]);

  await db.transaction(async (tx) => {
    const [atualizada] = await tx
      .update(devolucoes)
      .set({
        canal: dados.canal,
        pedidosExternos: [dados.pedido],
        reclamacaoId: dados.reclamacaoId,
        transportadora: dados.transportadora,
        naoIdentificada: false,
        atualizadaEm: agora,
      })
      .where(and(eq(devolucoes.id, id), eq(devolucoes.naoIdentificada, true), devolucaoVisivel))
      .returning({ id: devolucoes.id });
    if (!atualizada) {
      const [existe] = await tx.select({ id: devolucoes.id }).from(devolucoes).where(and(eq(devolucoes.id, id), devolucaoVisivel)).limit(1);
      if (!existe) throw new ErroDevolucao('Devolução não encontrada.');
      throw new ErroDevolucao('Esta devolução já foi identificada.');
    }
    // (extra, E32) Unidades já criadas (o Operador informou os produtos no Recebimento): identificar só liga o pedido e não
    // recria nada; itens informados aqui seriam somados às que existem, então são recusados (a transação desfaz o resto).
    const [{ existentes }] = await tx
      .select({ existentes: sql<number>`count(*)::int` })
      .from(itensDevolucao)
      .where(eq(itensDevolucao.devolucaoId, id));
    if (existentes > 0 && unidades.length > 0) {
      throw new ErroDevolucao(
        `Esta devolução já tem ${existentes} ${existentes === 1 ? 'unidade' : 'unidades'} (informadas no Recebimento): deixe os itens em branco. Para mudar as unidades, use Corrigir.`,
      );
    }
    if (unidades.length > 0) {
      const [{ maior }] = await tx
        .select({ maior: sql<number>`coalesce(max(${itensDevolucao.unidade}), 0)::int` })
        .from(itensDevolucao)
        .where(eq(itensDevolucao.devolucaoId, id));
      if (maior + unidades.length > LIMITE_UNIDADES_DEVOLUCAO) throw new ErroDevolucao(mensagemLimiteUnidades(maior + unidades.length));
      await tx.insert(itensDevolucao).values(
        unidades.map((sku, i) => ({ devolucaoId: id, unidade: maior + i + 1, sku, produtoEsperadoId: produtosPorSku.get(sku) ?? null })),
      );
    }
    await registrarEvento(tx, {
      entidade: 'devolucao',
      entidadeId: id,
      acao: 'identificada',
      usuarioId: usuario.id,
      dados: { canal: dados.canal, pedido: dados.pedido, unidades: unidades.length },
      em: agora,
    });
  });
}
