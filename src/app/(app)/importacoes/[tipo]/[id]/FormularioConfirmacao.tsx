'use client';

import { ListaErros } from '@/components/ListaErros';
import { RodapeFormulario } from '@/components/RodapeFormulario';
import { BOTAO_PRIMARIO, CAMPO, ROTULO } from '@/components/estilos';
import { useEnvioFormulario } from '@/components/useEnvioFormulario';
import type { Mapeamento } from '@/modules/importacao/tipos';
import type { EstadoConfirmacao } from '../acoes';
import { useAtualizandoPrevia } from './ImportacaoInterativa';

type Props = {
  acao: (anterior: EstadoConfirmacao, dados: FormData) => Promise<EstadoConfirmacao>;
  /** O mesmo mapeamento que gerou a prévia: é ele que vai ser gravado. */
  mapeamento: Mapeamento;
  habilitado: boolean;
  /** (extra, E34) Importação de devoluções: o Gestor escolhe a empresa delas (a ativa vem marcada). */
  empresas?: { opcoes: { id: string; nome: string }[]; ativa: string | null };
};

export function FormularioConfirmacao({ acao, mapeamento, habilitado, empresas }: Props) {
  const [estado, aoEnviar, pendente] = useEnvioFormulario(acao, { erros: [] });
  const atualizando = useAtualizandoPrevia();
  return (
    <form onSubmit={aoEnviar} className="contents">
      {Object.entries(mapeamento).map(([chave, cabecalho]) => (
        <input key={chave} type="hidden" name={`campo:${chave}`} value={cabecalho ?? ''} />
      ))}
      {empresas && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="importacao-empresa" className={ROTULO}>
            Empresa das devoluções (extra)
          </label>
          <select id="importacao-empresa" name="empresaId" required defaultValue={empresas.ativa ?? ''} className={CAMPO}>
            <option value="" disabled>
              Escolha a empresa
            </option>
            {empresas.opcoes.map((e) => (
              <option key={e.id} value={e.id}>
                {e.nome}
              </option>
            ))}
          </select>
        </div>
      )}
      <ListaErros erros={estado.erros} />
      {/* Sempre presente: leitores de tela anunciam o texto quando ele aparece, e o layout não pula. */}
      <p aria-live="polite" className="min-h-5 text-sm text-texto-2">
        {atualizando ? 'Atualizando a prévia…' : ''}
      </p>
      {!habilitado && !atualizando && <p className="text-sm text-texto-2">Ajuste as colunas até haver pelo menos uma linha pronta.</p>}
      <RodapeFormulario>
        <button type="submit" disabled={!habilitado || pendente || atualizando} className={BOTAO_PRIMARIO}>
          {pendente ? 'Importando…' : 'Confirmar importação'}
        </button>
      </RodapeFormulario>
    </form>
  );
}
