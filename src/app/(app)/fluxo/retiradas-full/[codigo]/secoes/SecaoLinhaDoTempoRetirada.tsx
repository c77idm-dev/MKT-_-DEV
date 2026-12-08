import { LinhaDoTempo } from '@/components/analise/LinhaDoTempo';
import { HistoricoRecolhido } from '@/components/HistoricoRecolhido';
import { obterDb } from '@/db';
import { pode } from '@/modules/auth/permissoes';
import { usuarioAtual } from '@/modules/auth/servidor';
import { ErroEmpresa } from '@/modules/empresas/tipos';
import type { ItemLinhaDoTempo } from '@/modules/historico/linha-do-tempo';
import { linhaDoTempoRetirada } from '@/modules/historico/linha-do-tempo-retirada';

/**
 * (extra, E35) "Histórico desta retirada": a linha do tempo (`linhaDoTempoRetirada`, componente `LinhaDoTempo` reaproveitado),
 * com a visão do Gestor/Fiscal (tudo) e a do Operador (só se participou, lista branca). Substitui a lista simples de eventos
 * da página da retirada; também aparece no painel da análise e no Histórico do Gestor.
 */
export type PropsSecaoLinhaDoTempoRetirada = { retiradaId: string; codigo: string };

export async function SecaoLinhaDoTempoRetirada({ retiradaId }: PropsSecaoLinhaDoTempoRetirada) {
  const usuario = await usuarioAtual();
  if (!usuario) return null;
  let itens: ItemLinhaDoTempo[];
  try {
    itens = await linhaDoTempoRetirada(obterDb(), usuario, retiradaId, pode(usuario.perfil, 'acompanhar') ? 'GESTOR' : 'OPERADOR');
  } catch (erro) {
    if (erro instanceof ErroEmpresa) return null;
    throw erro;
  }
  return (
    // (extra, 08/12) Recolhido: o usuário toca em "Histórico desta retirada (N)" para ver.
    <HistoricoRecolhido idTitulo={`titulo-linha-${retiradaId}`} titulo="Histórico desta retirada" total={itens.length} testId="secao-historico-retirada">
      <LinhaDoTempo itens={itens} />
    </HistoricoRecolhido>
  );
}
