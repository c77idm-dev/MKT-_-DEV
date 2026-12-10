import { EmblemaBitbrain } from '@/components/EmblemaBitbrain';

/**
 * Marca provisória da tela de login: o mesmo desenho de setas do ícone do PWA (`IconeApp`), no tom escuro (sobre-acao) sobre o laranja da faixa.
 * Quando a logo de verdade chegar, troca-se só este arquivo. É decorativa: o nome vem do título ao lado.
 *
 * (extra) Com `urlBitbrain`, o emblema do Bitbrain aparece menor, atrás do das Devoluções, à direita; com o mouse ou o
 * foco ele sai mais um pouco e mostra "Entrar pelo Bitbrain". É um link (não troca a tela). O `<a>` começa onde acaba o
 * emblema das Devoluções (48 px) e tem 44 x 44 px: toda a área do link recebe toque. Só o círculo de dentro se mexe
 * (começa 24 px para a esquerda, por trás da marca), então a área clicável não encolhe. Conjunto: 92 px de largura. Sem `urlBitbrain`, a marca é a de sempre.
 */
export function MarcaLogin({ urlBitbrain = null }: { urlBitbrain?: string | null }) {
  const emblemaDevolucoes = (
    <div
      aria-hidden
      className="relative z-10 flex size-12 shrink-0 items-center justify-center rounded-xl border border-sobre-acao/30 bg-sobre-acao/10 text-sobre-acao"
    >
      <svg
        width={26}
        height={26}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M3 12a9 9 0 0115.5-6.2" />
        <path d="M19 3v4h-4" />
        <path d="M21 12a9 9 0 01-15.5 6.2" />
        <path d="M5 21v-4h4" />
      </svg>
    </div>
  );
  if (!urlBitbrain) return emblemaDevolucoes;
  return (
    <div className="relative h-12 w-[5.75rem] shrink-0">
      {emblemaDevolucoes}
      <a
        href={urlBitbrain}
        aria-label="Entrar pelo Bitbrain"
        className="group absolute top-0.5 left-12 z-0 flex size-11 items-center justify-center rounded-full outline-hidden"
      >
        <EmblemaBitbrain className="size-9 ring-2 ring-sobre-acao -translate-x-6 opacity-90 transition-transform duration-300 group-hover:-translate-x-2 group-hover:scale-110 group-hover:opacity-100 group-focus-visible:-translate-x-2 group-focus-visible:scale-110 group-focus-visible:opacity-100 group-focus-visible:ring-4 group-focus-visible:ring-sobre-acao motion-reduce:transition-none" />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-full ml-3 -translate-y-1/2 translate-x-[-4px] whitespace-nowrap rounded-lg bg-sobre-acao px-2 py-1 text-xs text-white opacity-0 transition duration-200 group-hover:translate-x-0 group-hover:opacity-100 group-focus-visible:translate-x-0 group-focus-visible:opacity-100 motion-reduce:transition-none"
        >
          Entrar pelo Bitbrain
        </span>
      </a>
    </div>
  );
}
