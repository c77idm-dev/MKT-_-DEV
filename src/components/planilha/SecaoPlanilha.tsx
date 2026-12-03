import { obterDb } from '@/db';
import type { Escopo } from '@/modules/empresas/tipos';
import { consultarPlanilha } from '@/modules/planilha/consulta';
import type { ParametrosPlanilha } from '@/modules/planilha/parametros';
import { BarraPlanilha } from './BarraPlanilha';
import { CartoesPlanilha } from './CartoesPlanilha';
import { RodapePlanilha } from './RodapePlanilha';
import { TabelaPlanilha } from './TabelaPlanilha';

/**
 * (extra, E33) A Planilha do Gestor: cartões que filtram, barra de ferramentas, a tabela e o rodapé. Tudo vem de uma consulta só
 * (devoluções e Retiradas do Full juntas) feita no servidor com os parâmetros já validados da URL.
 */
export async function SecaoPlanilha({
  escopo,
  atual,
  afetamReputacao,
  podeCorrigir,
  paraDecidir,
}: {
  /** (E34) A empresa da tela: a planilha só mostra o que é dela. */
  escopo: Escopo;
  atual: ParametrosPlanilha;
  afetamReputacao: number;
  podeCorrigir: boolean;
  /** (extra, E34 D) Contagem "para decidir" (Frente B); sem ela, o atalho não aparece. */
  paraDecidir?: number | null;
}) {
  const resultado = await consultarPlanilha(obterDb(), escopo, atual);
  return (
    <section aria-label="Planilha de devoluções e retiradas" className="flex flex-col gap-4">
      <CartoesPlanilha atual={atual} contagem={resultado.contagem} />
      <BarraPlanilha atual={atual} afetamReputacao={afetamReputacao} paraDecidir={paraDecidir} />
      <TabelaPlanilha atual={atual} linhas={resultado.linhas} podeCorrigir={podeCorrigir} />
      <RodapePlanilha atual={atual} pagina={resultado.pagina} totalPaginas={resultado.totalPaginas} total={resultado.total} />
    </section>
  );
}
