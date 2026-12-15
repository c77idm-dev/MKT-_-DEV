'use client';

import { useEffect, useRef, useState } from 'react';
import { LeitorCodigo } from '@/components/conferencia/LeitorCodigo';
import { ALERTA_ATENCAO, BOTAO_PRIMARIO, BOTAO_SECUNDARIO, CAMPO, ROTULO } from '@/components/estilos';
import { MotivoDoItemRetirada } from '@/components/retiradas/MotivoDoItemRetirada';
import { MENSAGEM_NAO_E_PEDIDO, MENSAGEM_PEDIDO_VAZIO, reconhecerPedidoDaEtiqueta } from '@/modules/retiradas/empresa-da-sacola';
import type { MotivoDoItem } from '@/modules/retiradas/motivo-do-pedido';

type Props = {
  itemId: string;
  /** "Item 2 (SKU 123): Fone", para o nome dos botões (há um por item). */
  alvo: string;
  pedido: string | null;
  motivo: MotivoDoItem | undefined;
  /** Só na retirada Aberta: informar, trocar e tirar. */
  editavel: boolean;
  ocupado: boolean;
  /** Grava o pedido (vazio tira); `depois` fecha o formulário quando o servidor aceitou. */
  aoSalvar?: (pedido: string, depois: () => void) => void;
};

/**
 * (extra, 14/12) "Pedido da etiqueta amarela" do item da Retirada do Full (fluxo novo): o Operador lê ou digita o ID do pedido
 * da etiqueta amarela do produto (o número que começa com 2000) e o cartão mostra o que o cliente reclamou ("Motivo do
 * cliente", o mesmo quadro da conferência). Opcional. O número do QR (o triage) é recusado na hora, com a mesma explicação da
 * empresa pelo pedido; o servidor confere de novo.
 */
export function PedidoDoItem({ itemId, alvo, pedido, motivo, editavel, ocupado, aoSalvar }: Props) {
  const [editando, setEditando] = useState(false);
  const [numero, setNumero] = useState(pedido ?? '');
  const [mensagem, setMensagem] = useState<string | null>(null);
  const campoRef = useRef<HTMLInputElement>(null);
  const idCampo = `pedido-item-${itemId}`;

  useEffect(() => {
    if (editando) campoRef.current?.focus();
  }, [editando]);

  function abrir() {
    setNumero(pedido ?? '');
    setMensagem(null);
    setEditando(true);
  }

  function salvar(texto: string) {
    const lido = reconhecerPedidoDaEtiqueta(texto);
    if (lido.tipo === 'vazio') return setMensagem(MENSAGEM_PEDIDO_VAZIO);
    // O número do QR (o triage) nem vai ao servidor.
    if (lido.tipo === 'nao_e_pedido') return setMensagem(MENSAGEM_NAO_E_PEDIDO);
    setMensagem(null);
    aoSalvar?.(lido.pedido, () => setEditando(false));
  }

  if (!pedido && !editavel) return null;
  return (
    <div className="flex flex-col gap-2" data-testid={`pedido-${itemId}`}>
      {pedido && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 text-sm">
            Pedido da etiqueta amarela: <span className="break-all font-mono font-semibold">{pedido}</span>
          </p>
          {editavel && !editando && (
            <button type="button" disabled={ocupado} onClick={abrir} className={`${BOTAO_SECUNDARIO} px-4 text-sm`}>
              Trocar pedido <span className="sr-only">{alvo}</span>
            </button>
          )}
        </div>
      )}
      {!pedido && editavel && !editando && (
        <button type="button" disabled={ocupado} onClick={abrir} className={`${BOTAO_SECUNDARIO} w-fit px-4 text-sm`}>
          Tem etiqueta amarela? Informar o pedido <span className="sr-only">{alvo}</span>
        </button>
      )}
      {editando && (
        <div className="flex flex-col gap-2 rounded-lg border border-borda p-3">
          <LeitorCodigo rotulo="Ler o pedido com a câmera" titulo="Leitor do pedido" instrucao="Aponte para o número do pedido da etiqueta amarela." aoLer={(c) => {
            setNumero(c);
            salvar(c);
          }} />
          <form
            onSubmit={(e) => {
              e.preventDefault();
              salvar(numero);
            }}
            className="flex flex-col gap-1.5"
          >
            <label htmlFor={idCampo} className={ROTULO}>
              ID do pedido (etiqueta amarela)
            </label>
            <input
              ref={campoRef}
              id={idCampo}
              value={numero}
              onChange={(e) => setNumero(e.target.value)}
              inputMode="numeric"
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="done"
              aria-describedby={`${idCampo}-dica`}
              className={`${CAMPO} font-mono`}
            />
            <p id={`${idCampo}-dica`} className="text-[13px] text-texto-2">
              O número depois de “ID do pedido”, que começa com 2000. O QR code é o do triage e não serve.
            </p>
            {mensagem && (
              <p role="alert" className={ALERTA_ATENCAO}>
                {mensagem}
              </p>
            )}
            <div className="flex flex-col gap-2 sm:flex-row">
              <button type="submit" disabled={ocupado} className={BOTAO_PRIMARIO}>
                Salvar pedido <span className="sr-only">{alvo}</span>
              </button>
              {pedido && (
                <button type="button" disabled={ocupado} onClick={() => aoSalvar?.('', () => setEditando(false))} className={BOTAO_SECUNDARIO}>
                  Tirar o pedido <span className="sr-only">{alvo}</span>
                </button>
              )}
              <button type="button" onClick={() => setEditando(false)} className={BOTAO_SECUNDARIO}>
                Cancelar
              </button>
            </div>
          </form>
        </div>
      )}
      {pedido && motivo && motivo.pedido === pedido && <MotivoDoItemRetirada motivo={motivo} idItem={itemId} />}
    </div>
  );
}
