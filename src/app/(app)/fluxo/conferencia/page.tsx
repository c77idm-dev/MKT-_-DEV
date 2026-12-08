import type { Metadata } from 'next';
import Link from 'next/link';
import { LINK_VOLTAR } from '@/components/estilos';
import { RegistrarServiceWorker } from '@/components/pwa/RegistrarServiceWorker';
import { exigirPermissao } from '@/modules/auth/servidor';
import { voltarPara } from '@/modules/bancada/dominio';
import { abrirConferenciaAcao } from './acoes';
import { FormularioConferirPacote } from './FormularioConferirPacote';

export const metadata: Metadata = { title: 'Conferir pacote · Gestão de Devoluções' };

/** (extra, decisão 13) Na bancada: lê a etiqueta do pacote e abre a conferência dele. */
export default async function PaginaConferirPacote() {
  const usuario = await exigirPermissao('operar_devolucoes');
  // (revisão da E29) O Operador não abre a etapa 2: o "voltar" dele é a Bancada.
  const voltar = voltarPara(usuario.perfil, { href: '/fluxo/etapa/2', rotulo: 'Pedidos Chegados - Aguardando Conferência' });
  return (
    // (extra, 08/12) Mais larga no computador (lg).
    <div className="mx-auto flex w-full max-w-md flex-col gap-3 lg:max-w-2xl">
      <RegistrarServiceWorker />
      <Link href={voltar.href} className={`${LINK_VOLTAR} self-start`}>
        ← {voltar.rotulo}
      </Link>
      <div>
        <h1 className="text-xl font-bold">Conferir pacote</h1>
        <p className="text-sm text-texto-2">Leia a etiqueta de rastreio do pacote, ou digite o código DEV ou o número do pedido do ML (extra), para abrir a conferência.</p>
      </div>
      <FormularioConferirPacote acao={abrirConferenciaAcao} />
    </div>
  );
}
