import type { ReactNode } from 'react';
import { obterDb } from '@/db';
import { pode } from '@/modules/auth/permissoes';
import { obterDadosCorrecao } from '@/modules/devolucoes/correcoes-tela';
import { empresaDaContaML } from '@/modules/devolucoes/mudar-empresa';
import { empresasDoUsuario } from '@/modules/empresas/acesso';
import {
  apagarAcao,
  corrigirDadosAcao,
  desfazerChegadaAcao,
  encerrarAcao,
  mudarEmpresaAcao,
  reabrirConferenciaAcao,
  trocarEstoqueAcao,
} from '../acoes';
import { PainelCorrigir, type DadosMudarEmpresa } from '../CorrigirGestor';
import type { PropsSecao } from './tipos';

/**
 * Corrigir (Gestor) (extra, emenda E29): busca o que a seção precisa (a NF ativa e o lote de cada unidade) e liga as
 * ações à devolução. Só o Gestor; cada ação do servidor exige `administrar` de novo. (extra, E34) Mais o "Mudar de
 * empresa", com as empresas que recebem registro (ativas, fora do balde) e o aviso da conta do ML.
 */
export async function SecaoCorrigir({ devolucaoId, codigo, usuario }: PropsSecao): Promise<ReactNode> {
  if (!pode(usuario.perfil, 'administrar')) return null;
  const db = obterDb();
  const dados = await obterDadosCorrecao(db, usuario, devolucaoId);
  if (!dados) return null;
  const [permitidas, contaML] = await Promise.all([empresasDoUsuario(db, usuario), empresaDaContaML(db, devolucaoId)]);
  const empresas: DadosMudarEmpresa = {
    atual: permitidas.find((e) => e.id === dados.empresaId)?.nome ?? null,
    opcoes: permitidas.filter((e) => e.ativa && !e.aClassificar && e.id !== dados.empresaId).map((e) => ({ id: e.id, nome: e.nome })),
    contaML: contaML && contaML.id !== dados.empresaId ? contaML.nome : null,
  };
  return (
    <PainelCorrigir
      codigo={codigo}
      perfil={usuario.perfil}
      dados={dados}
      empresas={empresas}
      acoes={{
        trocarEstoque: trocarEstoqueAcao.bind(null, devolucaoId, codigo),
        reabrir: reabrirConferenciaAcao.bind(null, devolucaoId, codigo),
        desfazer: desfazerChegadaAcao.bind(null, devolucaoId, codigo),
        corrigirDados: corrigirDadosAcao.bind(null, devolucaoId, codigo),
        apagar: apagarAcao.bind(null, devolucaoId, codigo),
        encerrar: encerrarAcao.bind(null, devolucaoId, codigo),
        mudarEmpresa: mudarEmpresaAcao.bind(null, devolucaoId, codigo),
      }}
    />
  );
}
