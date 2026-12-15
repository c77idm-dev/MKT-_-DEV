import Link from 'next/link';
import { DICA_GRUPO, GRUPOS, ROTULO_GRUPO, type Grupo } from '@/modules/planilha/dominio';
import type { ContagemGrupos } from '@/modules/planilha/consulta';
import { urlPlanilha, type ParametrosPlanilha } from '@/modules/planilha/parametros';
import { IconePlanilha, type NomeIcone } from './IconesPlanilha';

/**
 * Cor do número e do ícone de cada cartão (só tokens do tema; "Em andamento" usa o azul informativo). (extra, 11/12)
 * "Canceladas e extraviadas" no vermelho do erro, como o selo dessas linhas, nunca no verde de "bom".
 */
const TONS: Record<Grupo | 'TOTAL', { numero: string; icone: string; nome: NomeIcone }> = {
  TOTAL: { numero: 'text-texto', icone: 'bg-fundo text-texto-2', nome: 'caixa' },
  PENDENTES: { numero: 'text-atencao', icone: 'bg-atencao-suave text-atencao', nome: 'relogio' },
  EM_ANDAMENTO: { numero: 'text-info', icone: 'bg-info-suave text-info', nome: 'caminhao' },
  CONCLUIDAS: { numero: 'text-bom', icone: 'bg-bom-suave text-bom', nome: 'check' },
  CANCELADAS: { numero: 'text-erro', icone: 'bg-erro-suave text-erro', nome: 'alerta' },
};

/**
 * (extra, E33) Os cartões do topo da planilha: Total, Pendentes, Em andamento, Concluídas e (extra, 11/12) Canceladas e
 * extraviadas. Cada um é um link que liga o
 * grupo como filtro (`?grupo=`); o ativo fica destacado e um novo toque nele limpa o filtro. Os números respeitam a busca, o
 * período e os filtros, menos o do próprio cartão (por isso somam o Total). (extra, E34 D) Número grande colorido e ícone à direita.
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
    <ul aria-label="Resumo por situação" className="grid grid-cols-5 gap-3">
      {itens.map((c) => {
        const ativo = c.id === 'TOTAL' ? !atual.grupo : atual.grupo === c.id;
        const href = c.id === 'TOTAL' || ativo ? urlPlanilha(atual, { grupo: null }) : urlPlanilha(atual, { grupo: c.id });
        const tom = TONS[c.id];
        return (
          <li key={c.id}>
            <Link
              href={href}
              title={c.dica}
              aria-current={ativo ? 'true' : undefined}
              className={`flex min-h-24 items-center justify-between gap-3 rounded-xl border bg-superficie p-4 hover:border-destaque ${
                ativo ? 'border-destaque ring-2 ring-destaque' : 'border-borda'
              }`}
            >
              <span className="flex flex-col gap-1">
                <span className="text-sm font-semibold text-texto-2">{c.rotulo}</span>
                <span className={`text-3xl font-bold tabular-nums ${tom.numero}`}>{c.valor}</span>
              </span>
              <span aria-hidden="true" className={`flex size-11 shrink-0 items-center justify-center rounded-full ${tom.icone}`}>
                <IconePlanilha nome={tom.nome} tamanho={22} />
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
