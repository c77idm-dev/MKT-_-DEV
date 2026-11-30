import { ROTULO_DESTINO, ROTULO_MOTIVO, type DestinoItem, type MotivoItem } from '@/modules/devolucoes/dominio';

type EstadoDestino = { destino?: DestinoItem | null; motivo?: MotivoItem | null; observacao?: string | null };

function texto(e: EstadoDestino | undefined): string {
  if (!e?.destino) return 'sem destino';
  const motivo = e.destino === 'PROBLEMA' && e.motivo && e.motivo in ROTULO_MOTIVO ? ` (${ROTULO_MOTIVO[e.motivo]})` : '';
  return `${ROTULO_DESTINO[e.destino]}${motivo}`;
}

/**
 * (extra, E30) A linha de detalhe do evento de destino no histórico da retirada: qual item e o que ficou decidido (e,
 * na troca do Gestor, o que era antes). `nomeDoItem` devolve a descrição do item pelo id (vazio se ele já foi removido).
 */
export function detalheDoEventoRetirada(acao: string, dados: Record<string, unknown> | null, nomeDoItem: (itemId: string) => string | null): string | null {
  if (!dados) return null;
  const nome = typeof dados.itemId === 'string' ? nomeDoItem(dados.itemId) : null;
  const com = (texto: string) => (nome ? `${nome}: ${texto}` : texto);
  if (acao === 'retirada_full_item_dividido') {
    const nova = dados.novaLinha as (EstadoDestino & { quantidade?: number }) | undefined;
    const qtd = nova?.quantidade ?? 0;
    return com(`dividido: ${qtd} ${qtd === 1 ? 'unidade' : 'unidades'} para ${texto(nova)}`);
  }
  if (acao === 'retirada_full_itens_juntados') {
    const depois = dados.depois as { quantidade?: number } | undefined;
    return com(`linhas juntadas (${depois?.quantidade ?? 0} ${depois?.quantidade === 1 ? 'unidade' : 'unidades'})`);
  }
  if (acao !== 'retirada_full_destino_decidido' && acao !== 'retirada_destino_trocado') return null;
  const depois = texto(dados.depois as EstadoDestino | undefined);
  const antes = acao === 'retirada_destino_trocado' || (dados.antes as EstadoDestino | undefined)?.destino ? texto(dados.antes as EstadoDestino | undefined) : null;
  const mudanca = antes ? `de ${antes} para ${depois}` : depois;
  return nome ? `${nome}: ${mudanca}` : mudanca;
}
