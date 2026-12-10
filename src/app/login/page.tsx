import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { FaixaCodigoBarras } from '@/components/FaixaCodigoBarras';
import { configEntradaBitbrain, entradaBitbrainLigada, origemDoBitbrain, urlDeEntradaNoBitbrain } from '@/modules/auth/config-bitbrain';
import { paginaInicial } from '@/modules/auth/permissoes';
import { usuarioAtual } from '@/modules/auth/servidor';
import { AvisoSaiuBitbrain, mostrarAvisoBitbrain } from './AvisoSaiuBitbrain';
import { FormularioLogin } from './FormularioLogin';
import { MarcaLogin } from './MarcaLogin';

export const metadata: Metadata = { title: 'Entrar · Gestão de Devoluções' };

/**
 * Celular: faixa laranja da marca (bg-acao, texto escuro) no topo e o formulário numa folha branca que sobe por cima dela, com o
 * "Entrar" no pé, ao alcance do polegar. Computador (md): duas metades, a faixa à esquerda e o formulário à direita.
 * Altura: 100vh de reserva e 100dvh onde houver (no Tailwind v4 o `min-h-screen` sai depois do `min-h-dvh` no CSS e
 * ganharia dos dois juntos; o `supports-` garante que o dvh vence).
 */
export default async function PaginaLogin({ searchParams }: { searchParams: Promise<{ aviso?: string | string[] }> }) {
  // (E29) Com sessão, vai para a página inicial do perfil (o Operador, para a Bancada).
  const usuario = await usuarioAtual();
  if (usuario) redirect(paginaInicial(usuario.perfil));
  // (extra) Emblema do Bitbrain na marca: só com a entrada ligada e o endereço preenchido.
  const config = configEntradaBitbrain();
  const urlBitbrain = entradaBitbrainLigada(config) ? urlDeEntradaNoBitbrain(config) : null;
  const { aviso } = await searchParams;
  return (
    <main className="flex min-h-screen flex-col supports-[min-height:100dvh]:min-h-dvh bg-superficie md:grid md:grid-cols-2">
      <section
        aria-label="Gestão de Devoluções"
        className="flex flex-col overflow-hidden bg-acao pt-[env(safe-area-inset-top)] text-sobre-acao"
      >
        <FaixaCodigoBarras legenda="DEV · CONFERÊNCIA · NF" />
        <div className="flex flex-col gap-3 px-6 pt-7 pb-14 md:flex-1 md:justify-center md:gap-4 md:px-10 md:py-12 lg:px-16">
          <div className="flex flex-col gap-3 md:mx-auto md:w-full md:max-w-[380px] md:gap-4">
            <MarcaLogin urlBitbrain={urlBitbrain} />
            <p className="text-2xl font-bold md:text-4xl">Devoluções</p>
            {/* sobre-acao (#13201d) sobre bg-acao (#c97a2e): 5,0:1 (a legenda e as barras do código de barras usam a mesma cor). */}
            <p className="max-w-[30ch] text-[15px] leading-snug text-sobre-acao md:text-lg">
              Recebimento, conferência, NF e remessas num só lugar.
            </p>
          </div>
        </div>
      </section>
      <div className="-mt-6 flex flex-1 flex-col rounded-t-3xl bg-superficie px-6 pt-7 pb-[calc(1.5rem+env(safe-area-inset-bottom))] md:mt-0 md:items-center md:justify-center md:rounded-none md:px-10 md:py-12">
        <div className="flex w-full flex-1 flex-col md:max-w-[380px] md:flex-none">
          <h1 className="mb-5 text-2xl font-bold">Entrar</h1>
          {mostrarAvisoBitbrain(aviso, entradaBitbrainLigada(config)) ? <AvisoSaiuBitbrain urlBitbrain={origemDoBitbrain(config)} /> : null}
          <FormularioLogin />
          <p className="mt-4 text-center text-sm text-texto-2">Esqueceu a senha? Fale com o Gestor.</p>
        </div>
      </div>
    </main>
  );
}
