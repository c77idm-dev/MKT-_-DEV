'use client';

import { useActionState, useCallback, useEffect, useRef, useState } from 'react';
import { LeitorCodigo } from '@/components/conferencia/LeitorCodigo';
import { ALERTA_ERRO, BOTAO_PRIMARIO, BOTAO_SECUNDARIO, CAMPO, ROTULO } from '@/components/estilos';
import type { EmpresaDaRetiradaNova } from '@/modules/retiradas/empresa-da-sacola';
import { criarRetiradaAcao, type EstadoNovaRetirada } from '../acoes';
import { EmpresaDaRetirada } from './EmpresaDaRetirada';

const INICIAL: EstadoNovaRetirada = { erro: null };

/**
 * Atalho "Retirada do Full": pede o código da etiqueta, pela câmera ou digitado (ou pelo leitor USB, que digita e manda Enter).
 * (extra, 11/12) Depois da etiqueta, "De qual empresa é esta sacola?" (`EmpresaDaRetirada`): a retirada só nasce com a empresa
 * dita pela pessoa (etiqueta amarela ou código da sacola), nunca pela empresa ativa do topo.
 */
export function FormularioNovaRetirada({ empresas }: { empresas: EmpresaDaRetiradaNova[] }) {
  const [estado, acao, pendente] = useActionState(criarRetiradaAcao, INICIAL);
  const [etiqueta, setEtiqueta] = useState<string | null>(null);
  const [vazia, setVazia] = useState(false);
  const campoRef = useRef<HTMLInputElement>(null);
  const erroRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (vazia) erroRef.current?.focus();
  }, [vazia]);
  const usar = useCallback((codigo: string) => {
    const limpo = codigo.trim();
    setVazia(!limpo);
    if (limpo) setEtiqueta(limpo);
  }, []);

  if (etiqueta !== null) {
    return (
      <div className="flex flex-col gap-4">
        <EmpresaDaRetirada etiqueta={etiqueta} empresas={empresas} acao={acao} estado={estado} pendente={pendente} />
        <button type="button" disabled={pendente} onClick={() => setEtiqueta(null)} className={`${BOTAO_SECUNDARIO} min-h-11 w-full`}>
          Trocar a etiqueta
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {vazia && (
        <p ref={erroRef} tabIndex={-1} role="alert" className={ALERTA_ERRO}>
          Leia ou digite o código da etiqueta.
        </p>
      )}
      <LeitorCodigo rotulo="Ler etiqueta com a câmera" titulo="Leitor da etiqueta" instrucao="Aponte para o código de barras da etiqueta." aoLer={usar} />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          usar(campoRef.current?.value ?? '');
        }}
        className="flex flex-col gap-3"
      >
        <label htmlFor="codigoEtiqueta" className={ROTULO}>
          Código da etiqueta
        </label>
        <input
          ref={campoRef}
          id="codigoEtiqueta"
          name="codigoEtiqueta"
          required
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          className={`${CAMPO} h-14 font-mono text-lg`}
        />
        <button type="submit" className={`${BOTAO_PRIMARIO} min-h-14 text-lg`}>
          Continuar
        </button>
      </form>
    </div>
  );
}
