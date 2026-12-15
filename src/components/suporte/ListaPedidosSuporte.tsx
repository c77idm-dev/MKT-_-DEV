import Link from 'next/link';
import { ITEM_LISTA, VAZIO } from '@/components/estilos';
import { ROTULO_SITUACAO, ROTULO_TIPO, type PedidoResumo } from '@/modules/suporte/contrato';

/** "agora", "há 5 min", "há 2 h" ou a data (dd/mm, horário de Brasília). */
export function quandoMudou(iso: string, agora: number = Date.now()): string {
  const minutos = Math.floor((agora - new Date(iso).getTime()) / 60_000);
  if (minutos < 1) return 'agora';
  if (minutos < 60) return `há ${minutos} min`;
  if (minutos < 24 * 60) return `há ${Math.floor(minutos / 60)} h`;
  return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' }).format(new Date(iso));
}

const COR_SITUACAO: Record<PedidoResumo['status'], string> = {
  aberta: 'text-destaque',
  andamento: 'text-atencao',
  resolvida: 'text-bom',
};

/**
 * (extra, E39) Os pedidos de suporte da pessoa, do mais recente para o mais antigo. Cada cartão leva à conversa. Usada na
 * `/suporte` e na aba "Suporte do sistema" do registro (com `referencia`).
 */
export function ListaPedidosSuporte({ pedidos, referencia }: { pedidos: PedidoResumo[]; referencia?: string }) {
  if (pedidos.length === 0) {
    return <p className={VAZIO}>{referencia ? `Nenhum pedido sobre ${referencia} ainda.` : 'Você ainda não pediu nada ao suporte'}</p>;
  }
  const ordenados = [...pedidos].sort((a, b) => b.atualizada_em.localeCompare(a.atualizada_em));
  return (
    <ul className="flex flex-col gap-2" data-testid="lista-pedidos-suporte">
      {ordenados.map((p) => (
        <li key={p.id}>
          <Link href={`/suporte/${p.id}`} className={ITEM_LISTA}>
            <span className="flex items-start justify-between gap-3">
              <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{`${ROTULO_TIPO[p.tipo]} · ${p.titulo}`}</span>
              <span className={`shrink-0 text-sm font-semibold ${COR_SITUACAO[p.status]}`}>{ROTULO_SITUACAO[p.status]}</span>
            </span>
            <span className="flex items-center justify-between gap-3 text-sm text-texto-2">
              <span>{[p.referencia, quandoMudou(p.atualizada_em)].filter(Boolean).join(' · ')}</span>
              {p.nao_lidas > 0 && (
                <span className="rounded-full bg-acao px-2 py-0.5 text-xs font-semibold text-sobre-acao">
                  {p.nao_lidas === 1 ? '1 nova' : `${p.nao_lidas} novas`}
                </span>
              )}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
