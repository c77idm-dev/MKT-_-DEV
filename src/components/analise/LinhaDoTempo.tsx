import { formatarDataHora } from '@/lib/formatar';
import type { ItemLinhaDoTempo } from '@/modules/historico/linha-do-tempo';
import { VAZIO } from '../estilos';

/**
 * (extra, E34) A linha do tempo de uma devolução (o desenho do Operador: traço à esquerda, a mais nova em cima). Só
 * apresentação: a Bancada (Frente A) e o detalhe usam com o resultado de `linhaDoTempo`.
 */
export function LinhaDoTempo({ itens, vazio = 'Nada registrado ainda.' }: { itens: ItemLinhaDoTempo[]; vazio?: string }) {
  if (itens.length === 0) return <p className={VAZIO}>{vazio}</p>;
  return (
    <ol className="ml-1.5 flex flex-col border-l-2 border-borda" data-testid="linha-do-tempo">
      {itens.map((i) => (
        <li key={i.id} className="relative pb-3.5 pl-3.5 last:pb-1">
          <span aria-hidden className="absolute top-1.5 -left-[5px] size-2 rounded-full bg-borda-forte" />
          <p className="text-[13px]">
            <span className="font-semibold">{i.rotulo}</span>
            <span className="text-texto-2"> · {i.doUsuario ? 'você' : (i.quem ?? 'Sistema')}</span>
          </p>
          <p className="text-xs text-texto-2 [overflow-wrap:anywhere]">
            {formatarDataHora(i.em)}
            {i.detalhe ? ` · ${i.detalhe}` : ''}
          </p>
        </li>
      ))}
    </ol>
  );
}
