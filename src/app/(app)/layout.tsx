import type { ReactNode } from 'react';
import { AppShell } from '@/components/AppShell';
import { alertasDaRequisicao } from '@/modules/acabamento/alertas-servidor';
import { configEntradaBitbrain, origemDoBitbrain } from '@/modules/auth/config-bitbrain';
import { exigirUsuario } from '@/modules/auth/servidor';
import { pode } from '@/modules/auth/permissoes';
import { empresasEAtiva } from '@/modules/empresas/escopo-servidor';
import { configSuporte } from '@/modules/suporte/config';
import { escopoDe } from '@/modules/empresas/escopo';
import { sair } from '../login/acoes';
import { trocarEmpresaPorIdAcao } from './empresa/acoes';

export default async function LayoutAreaLogada({ children }: { children: ReactNode }) {
  const usuario = await exigirUsuario();
  // (E34) As empresas que o usuário acessa e a ativa; a pílula do cabeçalho troca a ativa.
  const { permitidas, ativa } = await empresasEAtiva(usuario);
  // (extra) Link "Bitbrain" no menu: só com a entrada ligada e `BITBRAIN_ENTRADA_URL` preenchida; o AppShell não lê ambiente.
  const urlBitbrain = origemDoBitbrain(configEntradaBitbrain());
  // (extra, item 3) O botão "Alertas" do cabeçalho: só para quem vê os alertas no Fluxo (`acompanhar`) e tem empresa ativa.
  // Se a consulta falhar, o cabeçalho segue sem o botão em vez de derrubar toda página.
  const alertas =
    ativa && pode(usuario.perfil, 'acompanhar')
      ? await alertasDaRequisicao(escopoDe(ativa, usuario)).catch((erro: unknown) => {
          console.error('Alertas do cabeçalho indisponíveis', erro);
          return undefined;
        })
      : undefined;
  return (
    <AppShell
      usuario={usuario}
      acaoSair={sair}
      empresas={permitidas}
      ativa={ativa}
      trocarEmpresa={trocarEmpresaPorIdAcao}
      urlBitbrain={urlBitbrain}
      alertas={alertas}
      suporte={configSuporte().ligado}
    >
      {children}
    </AppShell>
  );
}
