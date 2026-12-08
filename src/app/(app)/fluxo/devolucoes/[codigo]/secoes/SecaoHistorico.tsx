import { LinhaDoTempo } from '@/components/analise/LinhaDoTempo';
import { HistoricoRecolhido } from '@/components/HistoricoRecolhido';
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
    // (extra, 08/12) Recolhido: o usuário toca em "Histórico desta devolução (N)" para ver.
    <HistoricoRecolhido idTitulo={`titulo-linha-${devolucaoId}`} titulo="Histórico desta devolução" total={itens.length} testId="secao-historico">
      <LinhaDoTempo itens={itens} />
    </HistoricoRecolhido>
  );
}
