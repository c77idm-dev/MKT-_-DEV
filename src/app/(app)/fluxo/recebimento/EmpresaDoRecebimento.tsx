'use client';

import { createContext, useContext, useId } from 'react';
import { ROTULO } from '@/components/estilos';

/** (extra, E34) A empresa da tela do Recebimento: a ativa (a aba da Bancada) e as que a pessoa pode escolher para um pacote. */
export type EmpresasDoRecebimento = {
  ativaId: string | null;
  /** `codigoSacola` (extra, 11/12): o código escrito na sacola do Full, para o "De qual empresa é esta sacola?". */
  empresas: { id: string; nome: string; codigoSacola?: string | null }[];
};

const Contexto = createContext<EmpresasDoRecebimento>({ ativaId: null, empresas: [] });

export const ProvedorEmpresaDoRecebimento = Contexto.Provider;

export function useEmpresasDoRecebimento(): EmpresasDoRecebimento {
  return useContext(Contexto);
}

/** O campo oculto com a empresa da tela: o cookie nunca é autoridade para escrever (contrato §3.1). */
export function CampoEmpresaDaTela() {
  const { ativaId } = useEmpresasDoRecebimento();
  return ativaId ? <input type="hidden" name="empresaId" value={ativaId} /> : null;
}

export const TITULO_DE_QUAL_EMPRESA = 'De qual empresa?';

/**
 * (extra, E34, decisão 3) "De qual empresa?": o pacote sem conta ligada (manual, outro marketplace, Retirada do Full, não
 * identificada) ganha dono ao chegar. Vem preenchida com a empresa ativa; com uma empresa só, não aparece (vale ela).
 * `nome`: o campo do formulário (`empresaId` para criar; `empresaBalde` para o pacote antigo sem empresa).
 */
export function DeQualEmpresa({ valor, aoMudar, desabilitado }: { valor: string; aoMudar: (id: string) => void; desabilitado?: boolean }) {
  const { empresas } = useEmpresasDoRecebimento();
  const id = useId();
  if (empresas.length < 2) return null;
  return (
    <fieldset aria-labelledby={id} className="flex flex-col gap-2">
      <legend id={id} className={`${ROTULO} text-[15px] text-texto`}>
        {TITULO_DE_QUAL_EMPRESA}
      </legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {empresas.map((e) => (
          <label
            key={e.id}
            className="flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border-2 border-borda-campo bg-superficie px-3 text-[15px] font-semibold has-[input:checked]:border-destaque has-[input:checked]:bg-destaque-suave has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-destaque"
          >
            <input type="radio" name={`${id}-empresa`} value={e.id} checked={valor === e.id} disabled={desabilitado} onChange={() => aoMudar(e.id)} className="size-5 accent-[var(--color-destaque)]" />
            <span className="min-w-0 break-words">{e.nome}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
