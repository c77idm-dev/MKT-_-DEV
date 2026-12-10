/** (extra) O aviso só vale com `?aviso=bitbrain` (vindo do "Sair") e a entrada pelo Bitbrain ligada. */
export function mostrarAvisoBitbrain(aviso: string | string[] | undefined, entradaLigada: boolean): boolean {
  return entradaLigada && aviso === 'bitbrain';
}

/**
 * (extra) Depois de "Sair" de uma sessão aberta pelo Bitbrain: a pessoa continua logada no Bitbrain neste aparelho,
 * e um toque no emblema reabriria a sessão sem senha.
 */
export function AvisoSaiuBitbrain({ urlBitbrain }: { urlBitbrain: string | null }) {
  return (
    <div role="note" className="mb-5 flex flex-col gap-2 rounded-lg bg-atencao-suave px-3 py-2 text-sm text-atencao">
      <p>Você saiu das Devoluções, mas continua logado no Bitbrain neste aparelho. Se outra pessoa vai usar, saia do Bitbrain também.</p>
      {urlBitbrain ? (
        <a href={urlBitbrain} className="inline-flex min-h-11 items-center self-start font-semibold underline">
          Abrir o Bitbrain
        </a>
      ) : null}
    </div>
  );
}
