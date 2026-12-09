import { FaixaCodigoBarras } from '@/components/FaixaCodigoBarras';
import { MarcaLogin } from '@/app/login/MarcaLogin';
import { configEntradaBitbrain, entradaBitbrainLigada, urlDeEntradaNoBitbrain } from '@/modules/auth/config-bitbrain';

/**
 * (extra) Tela de aviso da entrada pelo Bitbrain, sem login: o visual da tela de login (faixa verde no topo e folha
 * branca por cima, celular primeiro) com um título, um texto e o botão de volta ao Bitbrain (ou ao login, sem o endereço).
 */
export function AvisoEntrada({ titulo, texto }: { titulo: string; texto: string }) {
  // Com a entrada desligada o /entrar recusa tudo: o botão de volta ao Bitbrain levaria a um laço.
  const config = configEntradaBitbrain();
  const bitbrain = entradaBitbrainLigada(config) ? urlDeEntradaNoBitbrain(config) : null;
  const botao =
    'flex h-12 w-full items-center justify-center rounded-full bg-destaque text-[15px] font-semibold text-white hover:bg-destaque-escuro';
  return (
    <main className="flex min-h-screen flex-col supports-[min-height:100dvh]:min-h-dvh bg-superficie md:grid md:grid-cols-2">
      <section aria-label="Gestão de Devoluções" className="flex flex-col overflow-hidden bg-destaque pt-[env(safe-area-inset-top)] text-white">
        <FaixaCodigoBarras legenda="DEV · CONFERÊNCIA · NF" />
        <div className="flex flex-col gap-3 px-6 pt-7 pb-14 md:flex-1 md:justify-center md:gap-4 md:px-10 md:py-12 lg:px-16">
          <div className="flex flex-col gap-3 md:mx-auto md:w-full md:max-w-[380px] md:gap-4">
            <MarcaLogin />
            <p className="text-2xl font-bold md:text-4xl">Devoluções</p>
          </div>
        </div>
      </section>
      <div className="-mt-6 flex flex-1 flex-col rounded-t-3xl bg-superficie px-6 pt-7 pb-[calc(1.5rem+env(safe-area-inset-bottom))] md:mt-0 md:items-center md:justify-center md:rounded-none md:px-10 md:py-12">
        <div className="flex w-full flex-1 flex-col gap-3 md:max-w-[380px] md:flex-none">
          <h1 className="text-2xl font-bold">{titulo}</h1>
          <p className="text-[15px] text-texto-2">{texto}</p>
          <div aria-hidden className="flex-1 md:hidden" />
          {bitbrain ? (
            <a href={bitbrain} className={`${botao} mt-4`}>
              Voltar ao Bitbrain
            </a>
          ) : (
            <a href="/login" className={`${botao} mt-4`}>
              Ir para o login
            </a>
          )}
        </div>
      </div>
    </main>
  );
}
