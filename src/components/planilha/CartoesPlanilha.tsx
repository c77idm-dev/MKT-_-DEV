import Link from 'next/link';
import { DICA_GRUPO, GRUPOS, ROTULO_GRUPO, type Grupo } from '@/modules/planilha/dominio';
import type { ContagemGrupos } from '@/modules/planilha/consulta';
import { urlPlanilha, type ParametrosPlanilha } from '@/modules/planilha/parametros';

const TONS: Record<Grupo | 'TOTAL', string> = {
  TOTAL: 'border-t-texto-2',
  PENDENTES: 'border-t-atencao',
  EM_ANDAMENTO: 'border-t-destaque',
  CONCLUIDAS: 'border-t-bom',
};

/**
 * (extra, E33) Os 4 cartões do topo da planilha: Total, Pendentes, Em andamento e Concluídas. Cada um é um link que liga o
 * grupo como filtro (`?grupo=`); o ativo fica destacado e um novo toque nele limpa o filtro. Os números respeitam a busca, o
 * período e os filtros, menos o do próprio cartão (por isso somam o Total).
 */
export function CartoesPlanilha({ atual, contagem }: { atual: ParametrosPlanilha; contagem: ContagemGrupos }) {
  const itens: {
    id: Grupo | 'TOTAL';
    rotulo: string;
    valor: number;
    dica?: string;
  }[] = [
    { id: 'TOTAL', rotulo: 'Total', valor: contagem.total },
    ...GRUPOS.map((g) => ({
      id: g,
      rotulo: ROTULO_GRUPO[g],
      valor: contagem[g],
      dica: DICA_GRUPO[g],
    })),
  ];
  return (
    <ul aria-label="Resumo por situação" className="grid grid-cols-4 gap-3">
      {itens.map((c) => {
        const ativo = c.id === 'TOTAL' ? !atual.grupo : atual.grupo === c.id;
        const href = c.id === 'TOTAL' || ativo ? urlPlanilha(atual, { grupo: null }) : urlPlanilha(atual, { grupo: c.id });
        return (
          <li key={c.id}>
            <Link
              href={href}
              title={c.dica}
              aria-current={ativo ? 'true' : undefined}
              className={`flex min-h-20 flex-col justify-between gap-1 rounded-xl border border-t-4 bg-superficie p-3 hover:border-destaque ${TONS[c.id]} ${
                ativo ? 'border-destaque ring-2 ring-destaque' : 'border-borda'
              }`}
            >
              <span className="text-sm font-semibold text-texto-2">{c.rotulo}</span>
              <span className="text-2xl font-bold tabular-nums">{c.valor}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
