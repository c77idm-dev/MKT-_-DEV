import { QuadroMotivoCliente } from '@/components/conferencia/QuadroMotivoCliente';
import type { MotivoDoItem } from '@/modules/retiradas/motivo-do-pedido';

export const SEM_RECLAMACAO = 'Reclamação ainda não encontrada para este pedido.';
export const SEM_RECLAMACAO_BUSCANDO =
  'Reclamação ainda não encontrada. A busca das reclamações antigas no Mercado Livre ainda está terminando: abra a retirada de novo mais tarde.';

/**
 * (extra, 14/12) O que o cliente reclamou, no item da Retirada do Full com o pedido da etiqueta amarela: o mesmo quadro
 * "Motivo do cliente" da conferência (o motivo e, recolhível, o que o cliente disse). Sem reclamação achada, uma linha
 * curta (não é erro). Sem 'use client': serve à tela do Operador e à análise do Gestor (servidor).
 */
export function MotivoDoItemRetirada({ motivo, idItem }: { motivo: MotivoDoItem; idItem: string }) {
  if (motivo.tipo === 'achado') return <QuadroMotivoCliente motivo={motivo.motivo} idTitulo={`motivo-cliente-${idItem}`} nivel={4} />;
  return (
    <p role="note" className="rounded-lg border border-dashed border-borda-forte px-3 py-2 text-[13px] text-texto-2" data-testid={`sem-reclamacao-${idItem}`}>
      {motivo.buscando ? SEM_RECLAMACAO_BUSCANDO : SEM_RECLAMACAO}
    </p>
  );
}
