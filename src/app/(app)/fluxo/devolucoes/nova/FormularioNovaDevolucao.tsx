'use client';

import { CampoTexto } from '@/components/CampoTexto';
import { CamposItens } from '@/components/CamposItens';
import { ListaErros } from '@/components/ListaErros';
import { RodapeFormulario } from '@/components/RodapeFormulario';
import { SelectCanal } from '@/components/SelectCanal';
import { BOTAO_PRIMARIO, CARTAO, DUAS_COLUNAS_PC } from '@/components/estilos';
import { useEnvioFormulario } from '@/components/useEnvioFormulario';
import { criarDevolucaoAcao } from './acoes';

/** Campos da spec §6.1: canal, pedido, ID da reclamação, rastreio, transportadora e itens por SKU e quantidade. */
export function FormularioNovaDevolucao() {
  const [estado, aoEnviar, pendente] = useEnvioFormulario(criarDevolucaoAcao, { erros: [] });
  return (
    <form onSubmit={aoEnviar} className={`${CARTAO} flex flex-col gap-4`}>
      {/* (extra, 08/12) No computador, os campos em duas colunas; no celular o div é `contents`. */}
      <div className={DUAS_COLUNAS_PC}>
        <SelectCanal id="canal" />
        <CampoTexto nome="pedido" rotulo="Número do pedido (obrigatório)" obrigatorio mono maximo={60} />
        <CampoTexto nome="reclamacao" rotulo="ID da reclamação" mono maximo={60} />
        <CampoTexto nome="rastreio" rotulo="Código de rastreamento" mono maiusculas maximo={60} />
        <CampoTexto nome="transportadora" rotulo="Transportadora" maximo={60} />
      </div>
      <CamposItens />
      <ListaErros erros={estado.erros} />
      <RodapeFormulario>
        <button type="submit" disabled={pendente} className={BOTAO_PRIMARIO}>
          {pendente ? 'Cadastrando…' : 'Cadastrar devolução'}
        </button>
      </RodapeFormulario>
    </form>
  );
}
