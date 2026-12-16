'use client';

import { iniciais } from '@/lib/iniciais';
import { IconePlanilha } from './IconesPlanilha';
import { Popover } from './Popover';

export type EmpresaPilula = { id: string; nome: string };

/**
 * (extra, E34 D) Pílula de empresa do canto superior direito: avatar com as iniciais, nome e seta. É só apresentação: recebe as
 * empresas permitidas, a ativa e o que fazer ao trocar (`onTrocar`, uma Server Action ligada pela Frente E). Com uma empresa só
 * (ou sem `onTrocar`), mostra apenas o nome, sem seta e sem menu. O menu usa o `Popover` (Esc fecha e devolve o foco).
 */
export function PilulaEmpresa({
  empresas,
  ativa,
  onTrocar,
}: {
  empresas: EmpresaPilula[];
  ativa: EmpresaPilula;
  onTrocar?: (empresaId: string) => void | Promise<void>;
}) {
  const miolo = (
    <>
      <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-full bg-acao text-xs font-bold text-sobre-acao">
        {iniciais(ativa.nome)}
      </span>
      {/* Abaixo de 360 px só as iniciais: o nome (continua para leitor de tela) e a seta empurravam a pílula para baixo do "Sair". */}
      <span title={ativa.nome} className="min-w-0 max-w-24 truncate max-[359px]:sr-only sm:max-w-40">
        {ativa.nome}
      </span>
    </>
  );
  const outras = empresas.filter((e) => e.id !== ativa.id);
  if (!onTrocar || outras.length === 0) {
    return (
      <span
        aria-label={`Empresa: ${ativa.nome}`}
        role="group"
        className="inline-flex min-h-11 min-w-0 max-w-full items-center gap-2 rounded-full border border-borda-campo bg-superficie pl-2 pr-4 text-sm font-semibold"
      >
        {miolo}
      </span>
    );
  }
  return (
    <Popover
      rotuloDoPainel="Trocar de empresa"
      alinhar="direita"
      rotulo={
        <>
          {miolo}
          <span className="flex max-[359px]:hidden">
            <IconePlanilha nome="seta" tamanho={16} />
          </span>
          <span className="sr-only">Trocar de empresa</span>
        </>
      }
    >
      {(fechar) => (
        <ul className="flex w-56 flex-col gap-1">
          {empresas.map((e) => (
            <li key={e.id}>
              <button
                type="button"
                aria-current={e.id === ativa.id ? 'true' : undefined}
                onClick={() => {
                  fechar();
                  if (e.id !== ativa.id) void onTrocar(e.id);
                }}
                className={`flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-left text-sm font-semibold hover:bg-fundo ${
                  e.id === ativa.id ? 'bg-destaque-suave text-destaque' : ''
                }`}
              >
                <span aria-hidden="true" className="flex size-7 shrink-0 items-center justify-center rounded-full bg-borda text-xs font-bold text-texto">
                  {iniciais(e.nome)}
                </span>
                <span className="truncate">{e.nome}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Popover>
  );
}
