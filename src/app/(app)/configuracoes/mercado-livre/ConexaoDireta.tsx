'use client';

import { ListaErros } from '@/components/ListaErros';
import { BOTAO_PERIGO, BOTAO_PRIMARIO, BOTAO_SECUNDARIO } from '@/components/estilos';
import { BotaoConfirmar } from '@/components/mercado-livre/BotaoConfirmar';
import { useEnvioFormulario } from '@/components/useEnvioFormulario';
import type { EstadoConta } from './acoes';
import type { ContaVista } from './tipos-bitbrain';

/** (extra) A ação recebe só o FormData (como as ações de conexão); o useActionState traz o estado anterior na frente. */
export type AcaoConexao = (dados: FormData) => Promise<EstadoConta>;

const INICIAL: EstadoConta = { erros: [] };

/** (extra) "Conexão: Bitbrain" ou "Conexão: Direta no ML · conectada em … por …", e o recado quando precisa reconectar. */
export function LinhaConexao({ conexao }: { conexao: ContaVista['conexao'] }) {
  if (conexao.tipo === 'bitbrain') return <span className="text-xs text-texto-2">Conexão: Bitbrain</span>;
  return (
    <>
      <span className="text-xs text-texto-2">
        Conexão: Direta no ML · conectada em {conexao.conectadaEm}
        {conexao.conectadaPorNome ? ` por ${conexao.conectadaPorNome}` : ''}
      </span>
      {conexao.situacao === 'RECONECTAR' && <span className="text-sm font-medium text-erro">O Mercado Livre recusou o acesso. Conecte de novo.</span>}
    </>
  );
}

type Props = {
  empresa: string;
  conexao: ContaVista['conexao'];
  podeConectar: boolean;
  vendedorRepetido: boolean;
  /** Texto de `vendedor_repetido`: vem do servidor (o módulo de origem importa o banco). */
  avisoVendedorRepetido: string;
  conectar: AcaoConexao;
  voltar: AcaoConexao;
};

/** (extra) Botões da conexão de cada conta: conectar direto, reconectar e voltar ao Bitbrain (com segundo toque). */
export function BotoesConexao({ empresa, conexao, podeConectar, vendedorRepetido, avisoVendedorRepetido, conectar, voltar }: Props) {
  const [estadoConectar, aoConectar, conectando] = useEnvioFormulario(
    (_anterior: EstadoConta, dados: FormData) => conectar(dados),
    INICIAL,
    `erros-conectar-${empresa}`,
  );
  const [estadoVoltar, aoVoltar, voltando] = useEnvioFormulario(
    (_anterior: EstadoConta, dados: FormData) => voltar(dados),
    INICIAL,
    `erros-voltar-${empresa}`,
  );
  const direta = conexao.tipo === 'direta';
  const reconectar = direta && conexao.situacao === 'RECONECTAR' && !vendedorRepetido;
  const conectarDireto = !direta && podeConectar && !vendedorRepetido;
  const ocupado = conectando || voltando;
  return (
    <>
      {vendedorRepetido && (!direta || conexao.situacao === 'RECONECTAR') && <p className="text-sm text-atencao [overflow-wrap:anywhere]">{avisoVendedorRepetido}</p>}
      {(conectarDireto || reconectar) && (
        <form onSubmit={aoConectar}>
          <input type="hidden" name="empresa" value={empresa} />
          <button type="submit" disabled={ocupado} className={`${reconectar ? BOTAO_PRIMARIO : BOTAO_SECUNDARIO} w-full sm:w-auto`}>
            {conectando ? 'Abrindo o Mercado Livre…' : reconectar ? 'Reconectar' : 'Conectar direto no ML'}
          </button>
        </form>
      )}
      <ListaErros erros={estadoConectar.erros} id={`erros-conectar-${empresa}`} />
      {direta && (
        <form onSubmit={aoVoltar}>
          <input type="hidden" name="empresa" value={empresa} />
          <BotaoConfirmar
            rotulo="Voltar ao Bitbrain"
            rotuloConfirmar="Toque de novo para voltar ao Bitbrain"
            desabilitado={ocupado}
            pendente={voltando}
            rotuloPendente="Voltando…"
            className={`${BOTAO_PERIGO} w-full sm:w-auto`}
          />
        </form>
      )}
      <ListaErros erros={estadoVoltar.erros} id={`erros-voltar-${empresa}`} />
    </>
  );
}
