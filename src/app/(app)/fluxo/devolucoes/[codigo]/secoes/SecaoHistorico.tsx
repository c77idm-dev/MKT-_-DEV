import { LinhaDoTempo } from '@/components/analise/LinhaDoTempo';
import { CARTAO } from '@/components/estilos';
import { obterDb } from '@/db';
import { pode } from '@/modules/auth/permissoes';
import { usuarioAtual } from '@/modules/auth/servidor';
import { ErroEmpresa } from '@/modules/empresas/tipos';
import { linhaDoTempo, type ItemLinhaDoTempo } from '@/modules/historico/linha-do-tempo';

/**
 * (extra, E34) "Histórico desta devolução": a linha do tempo (contrato §7.2). Quem acompanha o fluxo (Gestor e Fiscal) vê
 * tudo; o Operador vê a visão dele (só se participou, sem NF, lote, ML interno nem dossiê).
 */
export type PropsSecaoHistorico = { devolucaoId: string; codigo: string };

export async function SecaoHistorico({ devolucaoId }: PropsSecaoHistorico) {
  const usuario = await usuarioAtual();
  if (!usuario) return null;
  let itens: ItemLinhaDoTempo[];
  try {
    itens = await linhaDoTempo(obterDb(), usuario, devolucaoId, pode(usuario.perfil, 'acompanhar') ? 'GESTOR' : 'OPERADOR');
  } catch (erro) {
    if (erro instanceof ErroEmpresa) return null;
    throw erro;
  }
  return (
    <section aria-labelledby={`titulo-linha-${devolucaoId}`} className={CARTAO} data-testid="secao-historico">
      <h2 id={`titulo-linha-${devolucaoId}`} className="mb-3 text-base font-bold">
        Histórico desta devolução
      </h2>
      <LinhaDoTempo itens={itens} />
    </section>
  );
}
