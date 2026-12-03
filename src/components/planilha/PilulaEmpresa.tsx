'use client';

import { iniciais } from '@/lib/iniciais';
import { IconePlanilha } from './IconesPlanilha';
import { Popover } from './Popover';

export type EmpresaPilula = { id: string; nome: string };

/** Valor provisório enquanto a Frente E não liga os dados reais (empresas permitidas e a ativa vêm do layout). */
export const EMPRESA_PROVISORIA: EmpresaPilula = { id: 'provisoria', nome: 'Empresa ativa' };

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
      <span aria-hidden="true" className="flex size-7 items-center justify-center rounded-full bg-destaque text-xs font-bold text-white">
        {iniciais(ativa.nome)}
      </span>
      <span className="max-w-40 truncate">{ativa.nome}</span>
    </>
  );
  const outras = empresas.filter((e) => e.id !== ativa.id);
  if (!onTrocar || outras.length === 0) {
    return (
      <span
        aria-label={`Empresa: ${ativa.nome}`}
        role="group"
        className="inline-flex min-h-11 items-center gap-2 rounded-full border border-borda-campo bg-superficie pl-2 pr-4 text-sm font-semibold"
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
          <IconePlanilha nome="seta" tamanho={16} />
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
