import type { ReactNode } from 'react';
import { AppShell } from '@/components/AppShell';
import { configEntradaBitbrain, origemDoBitbrain } from '@/modules/auth/config-bitbrain';
import { exigirUsuario } from '@/modules/auth/servidor';
import { empresasEAtiva } from '@/modules/empresas/escopo-servidor';
import { sair } from '../login/acoes';
import { trocarEmpresaPorIdAcao } from './empresa/acoes';

export default async function LayoutAreaLogada({ children }: { children: ReactNode }) {
  const usuario = await exigirUsuario();
  // (E34) As empresas que o usuário acessa e a ativa; a pílula do cabeçalho troca a ativa.
  const { permitidas, ativa } = await empresasEAtiva(usuario);
  // (extra) Link "Bitbrain" no menu: só com a entrada ligada e `BITBRAIN_ENTRADA_URL` preenchida; o AppShell não lê ambiente.
  const urlBitbrain = origemDoBitbrain(configEntradaBitbrain());
  return (
    <AppShell
      usuario={usuario}
      acaoSair={sair}
      empresas={permitidas}
      ativa={ativa}
      trocarEmpresa={trocarEmpresaPorIdAcao}
      urlBitbrain={urlBitbrain}
    >
      {children}
    </AppShell>
  );
}
