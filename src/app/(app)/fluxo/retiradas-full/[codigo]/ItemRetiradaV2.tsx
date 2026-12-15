'use client';

import { useState } from 'react';
import { BOTAO_PRIMARIO, BOTAO_SECUNDARIO, CAMPO, CARTAO, ROTULO } from '@/components/estilos';
import { Selo } from '@/components/Selo';
import { ROTULO_DESTINO, ROTULO_MOTIVO } from '@/modules/devolucoes/dominio';
import { LIMITE_FOTOS_V2 } from '@/modules/midia/dominio';
import type { ItemRetiradaVista } from '@/modules/retiradas/consultas';
import { QUANTIDADE_MAXIMA } from '@/modules/retiradas/dominio';
import type { MotivoDoItem } from '@/modules/retiradas/motivo-do-pedido';
import { PedidoDoItem } from './PedidoDoItem';

type Props = {
  item: ItemRetiradaVista;
  /** "Item 2 (SKU 123)". */
  rotulo: string;
  /** Quantas das 12 já foram tiradas (no servidor, confirmadas ou na fila do aparelho). */
  fotos: number;
  /** Quantas o item precisa (11 com "Sem defeito"). */
  exigidas: number;
  semDefeito: boolean;
  /**
   * (extra, 11/12) O Vídeo de Prova do item: já enviado (ou na fila do aparelho), falta (a configuração o exige) ou opcional.
   */
  video: 'enviado' | 'falta' | 'opcional';
  /** Aberta: muda a quantidade, separa, junta, remove. Depois do envio, só as fotos. */
  editavel: boolean;
  /** Para guardar e conferida: a decisão do Gestor no item. */
  mostrarDecisao: boolean;
  ocupado: boolean;
  podeJuntar: boolean;
  /** Texto do botão das fotos ("Fotografar" na Aberta; "Ver e refazer fotos" depois). */
  rotuloFotos: string;
  aoFotografar: () => void;
  aoMudarQuantidade?: (delta: 1 | -1) => void;
  aoSeparar?: (quantidade: number) => void;
  aoJuntar?: () => void;
  aoRemover?: () => void;
  /** (extra, 14/12) O que o cliente reclamou, quando o item tem o pedido da etiqueta amarela. */
  motivo?: MotivoDoItem;
  /** (extra, 14/12) Grava o pedido da etiqueta amarela (vazio tira); `depois` fecha o formulário. Só na Aberta. */
  aoInformarPedido?: (pedido: string, depois: () => void) => void;
};

const BOTAO_PASSO =
  'inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-borda-campo bg-superficie text-xl font-bold disabled:opacity-40';

/** (extra, E35) "Separar unidades": quantas vão para a linha nova (de 1 até quantidade − 1); a linha nova precisa das suas 12 fotos. */
function FormularioSeparar({
  item,
  ocupado,
  aoCancelar,
  aoConfirmar,
}: {
  item: ItemRetiradaVista;
  ocupado: boolean;
  aoCancelar: () => void;
  aoConfirmar: (q: number) => void;
}) {
  const [quantidade, setQuantidade] = useState('1');
  const maximo = item.quantidade - 1;
  const n = Number(quantidade);
  const valida = Number.isInteger(n) && n >= 1 && n <= maximo;
  return (
    <fieldset className="flex flex-col gap-3 rounded-lg border border-borda p-3">
      <legend className="px-1 text-sm font-bold">Separar unidades</legend>
      <p className="text-[13px] text-texto-2">
        Use para fotografar à parte uma unidade diferente (avariada, por exemplo). A linha nova precisa das suas 12 fotos.
      </p>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`separar-qtd-${item.id}`} className={ROTULO}>
          {`Quantas unidades vão para a linha nova? (de 1 até ${maximo})`}
        </label>
        <input
          id={`separar-qtd-${item.id}`}
          type="number"
          inputMode="numeric"
          min={1}
          max={maximo}
          value={quantidade}
          onChange={(e) => setQuantidade(e.target.value)}
          className={CAMPO}
        />
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <button type="button" disabled={ocupado || !valida} onClick={() => aoConfirmar(n)} className={BOTAO_PRIMARIO}>
          Separar
        </button>
        <button type="button" onClick={aoCancelar} className={BOTAO_SECUNDARIO}>
          Cancelar
        </button>
      </div>
    </fieldset>
  );
}

/**
 * (extra, E35, §9.1) Um item da retirada do fluxo novo, em cartão: produto (ou descrição), EAN, quantidade, "Fotos n de 12"
 * (verde completo, âmbar faltando), "Fotografar", (extra, 11/12) a situação do Vídeo de Prova do item e (extra, 14/12) o
 * pedido da etiqueta amarela com o "Motivo do cliente". Na Aberta: − e +, "Separar unidades", "Juntar de volta" e "Remover" (segundo
 * toque). Sem destino na tela do Operador: quem decide é o Gestor; depois da decisão, o cartão mostra o destino.
 */
export function ItemRetiradaV2(p: Props) {
  const { item } = p;
  const [confirmar, setConfirmar] = useState(false);
  const [separando, setSeparando] = useState(false);
  const idTitulo = `item-${item.id}`;
  const completo = p.fotos >= p.exigidas;
  // (extra, 11/12) O botão das fotos fica em destaque enquanto falta foto ou o vídeo exigido (os dois estão no painel).
  const tudoPronto = completo && p.video !== 'falta';
  // (revisão da integração) Depois de "Separar unidades" as duas linhas têm a mesma descrição: o nome dos botões leva o rótulo do item.
  const alvo = `${p.rotulo}: ${item.descricao}`;
  return (
    <article aria-labelledby={idTitulo} className={`${CARTAO} flex flex-col gap-3`} data-testid={`item-${item.id}`}>
      <div className="flex flex-col gap-1">
        <p className="text-[13px] font-semibold text-texto-2">{p.rotulo}</p>
        <div className="flex items-start justify-between gap-2">
          <h3 id={idTitulo} className="min-w-0 break-words text-base font-bold">
            {item.descricao}
          </h3>
          {item.semCadastro && (
            <span className="shrink-0 whitespace-nowrap">
              <Selo texto="sem cadastro" tom="atencao" />
            </span>
          )}
        </div>
        <p className="break-all font-mono text-[13px] text-texto-2">
          {item.sku ? `${item.sku} · ` : ''}EAN {item.eanLido ?? '—'}
        </p>
      </div>

      {/* (extra, 14/12) O pedido da etiqueta amarela e o que o cliente reclamou. */}
      <PedidoDoItem
        itemId={item.id}
        alvo={alvo}
        pedido={item.pedidoMl}
        motivo={p.motivo}
        editavel={p.editavel}
        ocupado={p.ocupado}
        aoSalvar={p.aoInformarPedido}
      />

      {p.mostrarDecisao && item.destino && (
        <div className="flex flex-col gap-1" data-testid={`decisao-${item.id}`}>
          <span className="w-fit">
            <Selo texto={ROTULO_DESTINO[item.destino]} tom={item.destino === 'BOM' ? 'bom' : 'erro'} />
          </span>
          {item.destino === 'PROBLEMA' && item.motivo && <p className="text-sm">Motivo: {ROTULO_MOTIVO[item.motivo]}</p>}
        </div>
      )}

      {p.editavel ? (
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label={`Diminuir ${alvo}`}
              disabled={p.ocupado || item.quantidade <= 1}
              onClick={() => p.aoMudarQuantidade?.(-1)}
              className={BOTAO_PASSO}
            >
              −
            </button>
            <span className="min-w-10 text-center text-lg font-bold tabular-nums">
              <span className="sr-only">Quantidade: </span>
              {item.quantidade}
            </span>
            <button
              type="button"
              aria-label={`Aumentar ${alvo}`}
              disabled={p.ocupado || item.quantidade >= QUANTIDADE_MAXIMA}
              onClick={() => p.aoMudarQuantidade?.(1)}
              className={BOTAO_PASSO}
            >
              +
            </button>
          </div>
          {/* Um botão só (o foco fica nele entre os dois toques); sair dele desarma. */}
          <button
            type="button"
            aria-label={confirmar ? `Toque de novo para remover ${alvo}` : `Remover ${alvo}`}
            disabled={p.ocupado}
            onClick={() => (confirmar ? p.aoRemover?.() : setConfirmar(true))}
            onBlur={() => setConfirmar(false)}
            className={
              confirmar
                ? 'inline-flex min-h-11 items-center justify-center rounded-full border border-erro bg-erro-suave px-4 text-sm font-semibold text-erro disabled:opacity-60'
                : `${BOTAO_SECUNDARIO} px-4 text-sm`
            }
          >
            {confirmar ? 'Toque de novo para remover' : 'Remover'}
          </button>
        </div>
      ) : (
        <p className="text-[15px]">
          Quantidade: <span className="font-bold">{item.quantidade}</span>
        </p>
      )}

      <div className="flex items-center justify-between gap-3">
        <span className={`text-sm font-semibold ${completo ? 'text-bom' : 'text-atencao'}`}>
          {`Fotos ${p.fotos} de ${LIMITE_FOTOS_V2}`}
          {p.semDefeito && <span className="font-normal text-texto-2"> · sem defeito</span>}
        </span>
        <button type="button" onClick={p.aoFotografar} className={`${p.editavel && !tudoPronto ? BOTAO_PRIMARIO : BOTAO_SECUNDARIO} px-4 text-sm`}>
          {p.rotuloFotos} <span className="sr-only">{alvo}</span>
        </button>
      </div>
      <p className={`-mt-1 text-sm font-semibold ${p.video === 'enviado' ? 'text-bom' : p.video === 'falta' ? 'text-atencao' : 'text-texto-2'}`}>
        {p.video === 'enviado' ? 'Vídeo de Prova: enviado' : p.video === 'falta' ? 'Vídeo de Prova: falta' : 'Vídeo de Prova: opcional'}
      </p>

      {p.editavel && (item.quantidade >= 2 || p.podeJuntar) && !separando && (
        <div className="flex flex-wrap gap-2">
          {item.quantidade >= 2 && (
            <button type="button" disabled={p.ocupado} onClick={() => setSeparando(true)} className={`${BOTAO_SECUNDARIO} px-4 text-sm`}>
              Separar unidades <span className="sr-only">{alvo}</span>
            </button>
          )}
          {p.podeJuntar && (
            <button type="button" disabled={p.ocupado} onClick={p.aoJuntar} className={`${BOTAO_SECUNDARIO} px-4 text-sm`}>
              Juntar de volta <span className="sr-only">{alvo}</span>
            </button>
          )}
        </div>
      )}
      {separando && (
        <FormularioSeparar
          item={item}
          ocupado={p.ocupado}
          aoCancelar={() => setSeparando(false)}
          aoConfirmar={(q) => {
            setSeparando(false);
            p.aoSeparar?.(q);
          }}
        />
      )}
    </article>
  );
}
