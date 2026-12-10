'use client';

import { CAMPO, ROTULO } from '@/components/estilos';
import { OPCAO } from '@/components/conferencia/PassoDestino';
import { ROTULO_DESTINO, ROTULO_MOTIVO, type DestinoItem, type MotivoItem } from '@/modules/devolucoes/dominio';
import { MOTIVOS_PROBLEMA_RETIRADA, TAMANHO_OBSERVACAO } from '@/modules/retiradas/dominio';

/** O que o Operador marcou para o item da retirada (a tela guarda também o que ainda não foi salvo). */
export type EscolhaItem = { destino: DestinoItem | null; motivo: MotivoItem | null; observacao: string };

type Props = {
  /** Id do item: base dos ids e do nome do grupo de opções. */
  id: string;
  legenda: string;
  valor: EscolhaItem;
  aoMudar: (parcial: Partial<EscolhaItem>, salvarAgora?: boolean) => void;
};

/**
 * (extra, E30) A decisão do item da Retirada do Full, no mesmo padrão do PassoDestino da conferência: Estoque Bom ou
 * Estoque Problema (com motivo), observação opcional. Salva ao escolher (`salvarAgora`); Problema só salva com o motivo.
 */
export function EscolhaDestino({ id, legenda, valor, aoMudar }: Props) {
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-2 text-sm font-bold">{legenda}</legend>
      <div className="grid grid-cols-2 gap-2">
        <label className={`${OPCAO} has-[:checked]:border-bom has-[:checked]:bg-bom-suave has-[:checked]:text-bom`}>
          <input type="radio" name={`destino-${id}`} checked={valor.destino === 'BOM'} onChange={() => aoMudar({ destino: 'BOM', motivo: null }, true)} className="size-5 accent-bom" />
          {ROTULO_DESTINO.BOM}
        </label>
        <label className={`${OPCAO} has-[:checked]:border-problema has-[:checked]:bg-problema-suave has-[:checked]:text-problema`}>
          <input
            type="radio"
            name={`destino-${id}`}
            checked={valor.destino === 'PROBLEMA'}
            onChange={() => aoMudar({ destino: 'PROBLEMA' }, valor.motivo !== null)}
            className="size-5 accent-problema"
          />
          {ROTULO_DESTINO.PROBLEMA}
        </label>
      </div>
      {valor.destino === 'PROBLEMA' && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`motivo-${id}`} className={ROTULO}>
            Motivo do problema
          </label>
          <select
            id={`motivo-${id}`}
            value={valor.motivo ?? ''}
            onChange={(e) => aoMudar({ motivo: (e.target.value || null) as MotivoItem | null }, e.target.value !== '')}
            className={CAMPO}
          >
            <option value="">Escolha o motivo</option>
            {MOTIVOS_PROBLEMA_RETIRADA.map((m) => (
              <option key={m} value={m}>
                {ROTULO_MOTIVO[m]}
              </option>
            ))}
          </select>
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`observacao-${id}`} className={ROTULO}>
          Observação (opcional)
        </label>
        <textarea
          id={`observacao-${id}`}
          value={valor.observacao}
          onChange={(e) => aoMudar({ observacao: e.target.value })}
          onBlur={() => aoMudar({}, true)}
          maxLength={TAMANHO_OBSERVACAO}
          rows={2}
          className={`${CAMPO} min-h-20 py-2`}
        />
      </div>
    </fieldset>
  );
}
