import { CANAIS, ROTULO_CANAL, type Canal } from '@/modules/devolucoes/dominio';
import { CAMPO, ROTULO } from './estilos';

/** Escolha do marketplace (canal) nos formulários. Começa sem escolha, para o operador não gravar o canal errado por descuido. */
/** (extra, E31) `inicial`: o marketplace já escolhido (o Operador escolheu ao receber o pacote desconhecido); o Gestor confere. */
export function SelectCanal({ id = 'canal', rotulo = 'Canal (obrigatório)', inicial = '' }: { id?: string; rotulo?: string; inicial?: Canal | '' }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className={ROTULO}>
        {rotulo}
      </label>
      <select id={id} name="canal" required defaultValue={inicial} className={CAMPO}>
        <option value="" disabled>
          Escolha o marketplace
        </option>
        {CANAIS.map((c) => (
          <option key={c} value={c}>
            {ROTULO_CANAL[c]}
          </option>
        ))}
      </select>
    </div>
  );
}
