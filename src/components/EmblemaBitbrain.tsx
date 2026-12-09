/**
 * (extra) Emblema do Bitbrain: círculo verde com o desenho de três nós ligados, o mesmo do protótipo aprovado
 * (`docs/integracao/prototipo-entrada-bitbrain.html`). Só visual; quem usa decide o tamanho, o link e a animação.
 */
export function EmblemaBitbrain({ className = '' }: { className?: string }) {
  return (
    <span aria-hidden="true" className={`flex items-center justify-center rounded-full bg-[#2f7d5c] ${className}`}>
      <svg
        width="55%"
        height="55%"
        viewBox="0 0 24 24"
        fill="none"
        stroke="#eaf7f0"
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="4" y="4" width="4" height="4" rx="1" />
        <rect x="16" y="6" width="4" height="4" rx="1" />
        <rect x="7" y="16" width="4" height="4" rx="1" />
        <path d="M8 6.5l8 1.5M7 8l2 8M16.5 10l-6 6.5" />
      </svg>
    </span>
  );
}
