'use client';

import { useActionState } from 'react';
import { ListaErros } from '@/components/ListaErros';
import { ALERTA_OK, BOTAO_SECUNDARIO } from '@/components/estilos';
import { definirEmpresasAcao, type EstadoEmpresasUsuario } from './acoes';

type Props = { usuario: { id: string; nome: string }; empresas: { id: string; nome: string }[]; marcadas: string[] };

const INICIAL: EstadoEmpresasUsuario = { erro: null, ok: false };

/**
 * (extra, E34; contrato §8.5) As empresas que o Operador acessa (pode ser mais de uma). Sem nenhuma marcada, ele vê "Peça
 * ao Gestor para liberar uma empresa para você". Caixas de 44 px para o dedo.
 */
export function EmpresasDoUsuario({ usuario, empresas, marcadas }: Props) {
  const [estado, enviar, salvando] = useActionState(definirEmpresasAcao.bind(null, usuario.id), INICIAL);
  return (
    <form action={enviar} className="flex flex-col gap-2">
      <fieldset className="flex flex-col gap-1">
        <legend className="text-sm font-semibold">
          Empresas (extra)<span className="sr-only"> de {usuario.nome}</span>
        </legend>
        {empresas.map((e) => (
          <label key={e.id} className="flex min-h-11 items-center gap-2 text-[15px]">
            <input type="checkbox" name="empresaId" value={e.id} defaultChecked={marcadas.includes(e.id)} className="size-5" />
            {e.nome}
          </label>
        ))}
      </fieldset>
      <div role="status" className="empty:hidden">
        {estado.ok && <p className={ALERTA_OK}>Empresas de {usuario.nome} salvas.</p>}
      </div>
      <ListaErros erros={estado.erro ? [estado.erro] : []} id={`erros-empresas-${usuario.id}`} />
      <button type="submit" disabled={salvando} aria-label={`Salvar empresas de ${usuario.nome}`} className={BOTAO_SECUNDARIO}>
        {salvando ? 'Salvando…' : 'Salvar empresas'}
      </button>
    </form>
  );
}
