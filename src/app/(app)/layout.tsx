import type { ReactNode } from 'react';
import { AppShell } from '@/components/AppShell';
import { exigirUsuario } from '@/modules/auth/servidor';
import { empresasEAtiva } from '@/modules/empresas/escopo-servidor';
import { sair } from '../login/acoes';
import { trocarEmpresaPorIdAcao } from './empresa/acoes';

export default async function LayoutAreaLogada({ children }: { children: ReactNode }) {
  const usuario = await exigirUsuario();
  // (E34) As empresas que o usuário acessa e a ativa; a pílula do cabeçalho troca a ativa.
  const { permitidas, ativa } = await empresasEAtiva(usuario);
  return (
    <AppShell usuario={usuario} acaoSair={sair} empresas={permitidas} ativa={ativa} trocarEmpresa={trocarEmpresaPorIdAcao}>
      {children}
    </AppShell>
  );
}
