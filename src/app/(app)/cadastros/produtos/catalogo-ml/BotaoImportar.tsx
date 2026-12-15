'use client';

import { ListaErros } from '@/components/ListaErros';
import { ALERTA_OK, BOTAO_PRIMARIO } from '@/components/estilos';
import { useEnvioFormulario } from '@/components/useEnvioFormulario';
import { ESTADO_INICIAL_IMPORTACAO, type EstadoImportacao } from './tipos';

type Props = { acao: (anterior: EstadoImportacao, dados: FormData) => Promise<EstadoImportacao> };

/** (extra) O botão "Importar catálogo do ML": 56 px e largura total no celular; a resposta vai em role="status". */
export function BotaoImportar({ acao }: Props) {
  const [estado, enviar, pendente] = useEnvioFormulario(acao, ESTADO_INICIAL_IMPORTACAO, 'erros-importar-catalogo');
  return (
    <form onSubmit={enviar} className="flex flex-col gap-2">
      <button type="submit" disabled={pendente} className={`${BOTAO_PRIMARIO} min-h-14 w-full sm:w-auto`}>
        {pendente ? 'Pedindo…' : 'Importar catálogo do ML'}
      </button>
      <div aria-live="polite" className="flex flex-col gap-2">
        {estado.ok ? (
          <p role="status" className={ALERTA_OK}>
            {estado.ok}
          </p>
        ) : null}
        <ListaErros erros={estado.erros} id="erros-importar-catalogo" />
      </div>
    </form>
  );
}
