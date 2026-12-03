import { obterDb } from '@/db';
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
  atual,
  afetamReputacao,
  podeCorrigir,
}: {
  atual: ParametrosPlanilha;
  afetamReputacao: number;
  podeCorrigir: boolean;
}) {
  const resultado = await consultarPlanilha(obterDb(), atual);
  return (
    <section aria-label="Planilha de devoluções e retiradas" className="flex flex-col gap-4">
      <CartoesPlanilha atual={atual} contagem={resultado.contagem} />
      <BarraPlanilha atual={atual} afetamReputacao={afetamReputacao} />
      <TabelaPlanilha atual={atual} linhas={resultado.linhas} podeCorrigir={podeCorrigir} />
      <RodapePlanilha atual={atual} pagina={resultado.pagina} totalPaginas={resultado.totalPaginas} total={resultado.total} />
    </section>
  );
}
