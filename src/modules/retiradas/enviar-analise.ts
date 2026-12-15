import { and, asc, eq, inArray, notInArray } from 'drizzle-orm';
import type { Db } from '@/db/client';
import { evidencias, itensRetiradaFull, produtos, retiradasFull } from '@/db/schema';
import { rotuloDoItemRetirada } from '@/components/retiradas/rotuloItem';
import { pode } from '@/modules/auth/permissoes';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { lerConfiguracao } from '@/modules/configuracoes/ler';
import { exigirAcessoRetirada } from '@/modules/empresas/acesso';
import { registrarEvento } from '@/modules/historico/eventos';
import { FOTOS_DO_PACOTE_V2, type TipoEvidencia } from '@/modules/midia/dominio';
import { contarChegadasEtiquetaAmarela } from './consultas';
import { FLUXO_RETIRADA_E35 } from './dominio';
import { ErroRetirada } from './erros';
import { fotosExigidasDoItem, pendenciasDoEnvioRetirada } from './regras-v2';
import { MENSAGEM_FLUXO_ANTIGO, semAcessoComoNaoEncontrada, travarRetirada } from './retiradas';
import { exigirTransicaoRetirada } from './transicoes';

/** (extra, E35) O que ainda falta para enviar (a tela mostra a lista; a mensagem junta tudo). */
export class ErroPendenciasRetirada extends ErroRetirada {
  readonly pendencias: string[];
  constructor(pendencias: string[]) {
    super(`Falta: ${pendencias.join('; ')}.`);
    this.name = 'ErroPendenciasRetirada';
    this.pendencias = pendencias;
  }
}

/**
 * As fotos que contam no envio: a etiqueta da retirada, as 12 de cada item e (extra, 11/12) o Vídeo de Prova de cada item
 * (o GUARDADO e o CHAT não).
 */
const CONTAM: TipoEvidencia[] = ['FOTO_1_ETIQUETA', ...FOTOS_DO_PACOTE_V2, 'VIDEO_PROVA'];

/**
 * (extra, E35, §2, R3, R4) "Enviar para o Gestor analisar": ABERTA → AGUARDANDO_ANALISE, retirada do fluxo 2, por quem opera e
 * acessa a empresa (conferida dentro da trava). Exige: pelo menos 1 item (a retirada só com chegadas da etiqueta amarela conclui
 * direto, D19), a foto da etiqueta da retirada e, em cada item, as 12 (sem o Defeito no item "Sem defeito"), nenhuma que falhou e
 * todas PRONTAS (o Gestor decide sobre fotos processadas). (extra, 11/12) E o Vídeo de Prova de cada item quando a configuração
 * "Vídeo de Prova obrigatório" exige (`videoExigidoNaRetirada`): como na devolução, o vídeo só precisa ter subido e não ter
 * falhado (a conversão é demorada; o Gestor o vê quando ficar pronto). Sobe `dados_versao`, grava quem e quando enviou, zera o pedido de
 * correção do Gestor e grava `retirada_full_enviada_para_analise`. Os itens e as quantidades congelam (D10).
 * Idempotente: repetir já em AGUARDANDO_ANALISE (toque duplo, reenvio sem sinal) devolve sucesso sem mudar nada.
 */
export async function enviarRetiradaParaAnalise(
  db: Db,
  retiradaId: string,
  usuario: UsuarioSessao,
  agora: Date = new Date(),
): Promise<{ dadosVersao: number }> {
  if (!pode(usuario.perfil, 'operar_devolucoes')) throw new ErroRetirada('Seu perfil não pode registrar retiradas do Full.');
  exigirTransicaoRetirada({ de: 'ABERTA', para: 'AGUARDANDO_ANALISE', ator: usuario.perfil }, 'Seu perfil não pode registrar retiradas do Full.');
  return db.transaction(async (tx) => {
    const r = await travarRetirada(tx, retiradaId, usuario);
    // R4: a empresa é conferida dentro da trava (também em `travarRetirada`); fora do acesso, "Retirada não encontrada.".
    await semAcessoComoNaoEncontrada(exigirAcessoRetirada(tx, usuario, retiradaId));
    if (r.fluxoVersao !== FLUXO_RETIRADA_E35) throw new ErroRetirada(MENSAGEM_FLUXO_ANTIGO);
    if (r.situacao === 'AGUARDANDO_ANALISE') return { dadosVersao: r.dadosVersao };
    if (r.situacao !== 'ABERTA') throw new ErroRetirada('Esta retirada já foi enviada para o Gestor.');

    const itens = await tx
      .select({
        id: itensRetiradaFull.id,
        sku: produtos.sku,
        descricaoProduto: produtos.descricao,
        descricao: itensRetiradaFull.descricao,
        quantidade: itensRetiradaFull.quantidade,
        semDefeito: itensRetiradaFull.semDefeito,
      })
      .from(itensRetiradaFull)
      .leftJoin(produtos, eq(produtos.id, itensRetiradaFull.produtoId))
      .where(eq(itensRetiradaFull.retiradaId, retiradaId))
      .orderBy(asc(itensRetiradaFull.criadoEm), asc(itensRetiradaFull.id));
    if (itens.length === 0 && (await contarChegadasEtiquetaAmarela(tx, r.codigo)) > 0) {
      throw new ErroRetirada('Esta retirada não tem produto bipado: conclua com "Concluir retirada".');
    }
    const fotos = await tx
      .select({ tipo: evidencias.tipo, itemId: evidencias.itemRetiradaId, situacao: evidencias.situacaoProcessamento })
      .from(evidencias)
      .where(
        and(
          eq(evidencias.retiradaId, retiradaId),
          eq(evidencias.origemChat, false),
          inArray(evidencias.tipo, CONTAM),
          notInArray(evidencias.situacaoProcessamento, ['FALHOU', 'APAGADA']),
        ),
      );
    const etiqueta = fotos.filter((f) => f.tipo === 'FOTO_1_ETIQUETA' && f.itemId === null);
    const config = await lerConfiguracao(tx);
    const pendencias = pendenciasDoEnvioRetirada({
      fotoEtiqueta: etiqueta.length > 0,
      itens: itens.map((i, n) => ({
        id: i.id,
        rotulo: rotuloDoItemRetirada(n + 1, { sku: i.sku, descricao: i.descricaoProduto ?? i.descricao ?? '' }),
        semDefeito: i.semDefeito,
        fotos: fotos.filter((f) => f.itemId === i.id),
      })),
      chegadasEtiquetaAmarela: 0,
      videoObrigatorio: config.videoObrigatorio,
    });
    if (pendencias.length > 0) throw new ErroPendenciasRetirada(pendencias);

    // As exigidas (a etiqueta e as do item) precisam estar PRONTAS: o Gestor decide sobre fotos processadas (R3).
    const exigidas = [
      ...etiqueta,
      ...itens.flatMap((i) => {
        const tipos = new Set<TipoEvidencia>(fotosExigidasDoItem({ semDefeito: i.semDefeito }));
        return fotos.filter((f) => f.itemId === i.id && tipos.has(f.tipo));
      }),
    ];
    const processando = exigidas.filter((f) => f.situacao !== 'PRONTA').length;
    if (processando > 0) {
      throw new ErroRetirada(
        processando === 1
          ? 'Aguarde: 1 foto ainda está sendo processada. Tente de novo em instantes.'
          : `Aguarde: ${processando} fotos ainda estão sendo processadas. Tente de novo em instantes.`,
      );
    }

    const dadosVersao = r.dadosVersao + 1;
    await tx
      .update(retiradasFull)
      .set({
        situacao: 'AGUARDANDO_ANALISE',
        enviadaAnaliseEm: agora,
        enviadaAnalisePor: usuario.id,
        dadosVersao,
        correcaoPedidaMotivo: null,
        correcaoPedidaEm: null,
      })
      .where(eq(retiradasFull.id, retiradaId));
    await registrarEvento(tx, {
      entidade: 'retirada_full',
      entidadeId: retiradaId,
      acao: 'retirada_full_enviada_para_analise',
      de: 'ABERTA',
      para: 'AGUARDANDO_ANALISE',
      usuarioId: usuario.id,
      em: agora,
      dados: {
        itens: itens.length,
        unidades: itens.reduce((n, i) => n + i.quantidade, 0),
        fotos: exigidas.length,
        videos: fotos.filter((f) => f.tipo === 'VIDEO_PROVA' && f.itemId !== null && itens.some((i) => i.id === f.itemId)).length,
        semDefeito: itens.filter((i) => i.semDefeito).map((i) => i.id),
        dadosVersao,
      },
    });
    return { dadosVersao };
  });
}
