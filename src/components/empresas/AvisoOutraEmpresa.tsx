import { trocarEmpresaAcao } from '@/app/(app)/empresa/acoes';
import { ALERTA_ATENCAO, BOTAO_SECUNDARIO } from '@/components/estilos';

/**
 * (extra, E34; contrato R9-8) A tela aberta de um registro de outra empresa (que a pessoa acessa) avisa de quem ele é e
 * oferece trocar a empresa ativa, em vez de responder "não encontrada". A troca é a mesma da pílula do cabeçalho
 * (`trocarEmpresaAcao`, que confere o acesso e volta para esta tela). Alvo de 44 px.
 */
export function AvisoOutraEmpresa({ empresa, voltar, oQue }: { empresa: { id: string; nome: string }; voltar: string; oQue: string }) {
  return (
    <div role="note" data-testid="aviso-outra-empresa" className={`${ALERTA_ATENCAO} flex flex-wrap items-center justify-between gap-2`}>
      <p>
        {oQue} é da empresa <strong>{empresa.nome}</strong>. (extra)
      </p>
      <form action={trocarEmpresaAcao}>
        <input type="hidden" name="empresaId" value={empresa.id} />
        <input type="hidden" name="voltar" value={voltar} />
        <button type="submit" className={`${BOTAO_SECUNDARIO} min-h-11`}>
          Trocar para {empresa.nome}
        </button>
      </form>
    </div>
  );
}
