import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { MarcaLogin } from '@/app/login/MarcaLogin';
import { FaixaCodigoBarras } from '@/components/FaixaCodigoBarras';
import { configEntradaBitbrain, soPeloBitbrain } from '@/modules/auth/config-bitbrain';
import { paginaInicial } from '@/modules/auth/permissoes';
import { usuarioAtual } from '@/modules/auth/servidor';
import { FormularioEmergencia } from './FormularioEmergencia';

export const metadata: Metadata = { title: 'Entrada de emergência · Gestão de Devoluções', robots: { index: false, follow: false } };
// Lê a chave e a sessão a cada pedido, não no build.
export const dynamic = 'force-dynamic';

/**
 * (extra, fase 2) Entrada de emergência dos Gestores, para quando o Bitbrain estiver fora do ar. Sem link em lugar nenhum do
 * sistema. Só existe com "só pelo Bitbrain" ligado (senão, 404). Mesmo visual da tela de login.
 */
export default async function PaginaEntradaDeEmergencia() {
  if (!soPeloBitbrain(configEntradaBitbrain())) notFound();
  const usuario = await usuarioAtual();
  if (usuario) redirect(paginaInicial(usuario.perfil));
  return (
    <main className="flex min-h-screen flex-col supports-[min-height:100dvh]:min-h-dvh bg-superficie md:grid md:grid-cols-2">
      <section aria-label="Gestão de Devoluções" className="flex flex-col overflow-hidden bg-acao pt-[env(safe-area-inset-top)] text-sobre-acao">
        <FaixaCodigoBarras legenda="DEV · CONFERÊNCIA · NF" />
        <div className="flex flex-col gap-3 px-6 pt-7 pb-14 md:flex-1 md:justify-center md:gap-4 md:px-10 md:py-12 lg:px-16">
          <div className="flex flex-col gap-3 md:mx-auto md:w-full md:max-w-[380px] md:gap-4">
            <MarcaLogin />
            <p className="text-2xl font-bold md:text-4xl">Devoluções</p>
          </div>
        </div>
      </section>
      <div className="-mt-6 flex flex-1 flex-col rounded-t-3xl bg-superficie px-6 pt-7 pb-[calc(1.5rem+env(safe-area-inset-bottom))] md:mt-0 md:items-center md:justify-center md:rounded-none md:px-10 md:py-12">
        <div className="flex w-full flex-1 flex-col md:max-w-[380px] md:flex-none">
          <h1 className="mb-2 text-2xl font-bold">Entrada de emergência</h1>
          <p className="mb-5 text-[15px] text-texto-2">Use só se o Bitbrain estiver fora do ar. Cada uso fica registrado e avisa os Gestores.</p>
          <FormularioEmergencia />
        </div>
      </div>
    </main>
  );
}
