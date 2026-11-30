'use client';

import { useState } from 'react';
import { SlotEvidencia } from '@/components/conferencia/SlotEvidencia';
import type { EstadoSlot } from '@/components/conferencia/estadoSlot';
import { BOTAO_PRIMARIO, BOTAO_SECUNDARIO, CAMPO, CARTAO, ROTULO } from '@/components/estilos';
import { Selo } from '@/components/Selo';
import { EscolhaDestino, type EscolhaItem } from '@/components/retiradas/EscolhaDestino';
import type { ItemRetiradaVista } from '@/modules/retiradas/consultas';
import { ROTULO_MOTIVO } from '@/modules/devolucoes/dominio';
import { MOTIVOS_PROBLEMA_RETIRADA, QUANTIDADE_MAXIMA, TAMANHO_OBSERVACAO } from '@/modules/retiradas/dominio';

type Props = {
  item: ItemRetiradaVista;
  ocupado: boolean;
  foto: EstadoSlot;
  /** (extra, E30) O destino marcado (o que a tela tem, salvo ou não). */
  escolha: EscolhaItem;
  aoEscolher: (parcial: Partial<EscolhaItem>, salvarAgora?: boolean) => void;
  aoMudarQuantidade: (delta: 1 | -1) => void;
  aoRemover: () => void;
  /** (extra, E30) Há outra linha do mesmo produto (o item foi dividido). */
  podeJuntar: boolean;
  aoDividir: (p: { quantidade: number; motivo: string | null; observacao: string }) => void;
  aoJuntar: () => void;
  aoEscolherFoto: (arquivo: File) => void;
  aoTentarDeNovo: (idCliente: string) => void;
};

const BOTAO_PASSO = 'inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-borda-campo bg-superficie text-xl font-bold disabled:opacity-40';

/** (extra, E30) Quantas unidades vão para o Estoque Problema (de 1 até quantidade − 1), com o motivo e a observação. */
function FormularioDividir({
  item,
  ocupado,
  aoCancelar,
  aoConfirmar,
}: {
  item: ItemRetiradaVista;
  ocupado: boolean;
  aoCancelar: () => void;
  aoConfirmar: (p: { quantidade: number; motivo: string | null; observacao: string }) => void;
}) {
  const [quantidade, setQuantidade] = useState('1');
  const [motivo, setMotivo] = useState('');
  const [observacao, setObservacao] = useState('');
  const maximo = item.quantidade - 1;
  const n = Number(quantidade);
  const valida = Number.isInteger(n) && n >= 1 && n <= maximo && motivo !== '';
  return (
    <fieldset className="flex flex-col gap-3 rounded-lg border border-borda p-3">
      <legend className="px-1 text-sm font-bold">Dividir este item</legend>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`dividir-qtd-${item.id}`} className={ROTULO}>
          Quantas unidades vão para o Estoque Problema? (de 1 até {maximo})
        </label>
        <input
          id={`dividir-qtd-${item.id}`}
          type="number"
          inputMode="numeric"
          min={1}
          max={maximo}
          value={quantidade}
          onChange={(e) => setQuantidade(e.target.value)}
          className={CAMPO}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`dividir-motivo-${item.id}`} className={ROTULO}>
          Motivo do problema
        </label>
        <select id={`dividir-motivo-${item.id}`} value={motivo} onChange={(e) => setMotivo(e.target.value)} className={CAMPO}>
          <option value="">Escolha o motivo</option>
          {MOTIVOS_PROBLEMA_RETIRADA.map((m) => (
            <option key={m} value={m}>
              {ROTULO_MOTIVO[m]}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`dividir-obs-${item.id}`} className={ROTULO}>
          Observação (opcional)
        </label>
        <textarea
          id={`dividir-obs-${item.id}`}
          value={observacao}
          onChange={(e) => setObservacao(e.target.value)}
          maxLength={TAMANHO_OBSERVACAO}
          rows={2}
          className={`${CAMPO} min-h-20 py-2`}
        />
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <button type="button" disabled={ocupado || !valida} onClick={() => aoConfirmar({ quantidade: n, motivo: motivo || null, observacao })} className={BOTAO_PRIMARIO}>
          Dividir
        </button>
        <button type="button" onClick={aoCancelar} className={BOTAO_SECUNDARIO}>
          Cancelar
        </button>
      </div>
    </fieldset>
  );
}

/** Um produto da retirada: − e + (de 1 a 9999), "Remover" com segundo toque e a foto opcional do item. */
export function ItemRetirada({ item, ocupado, foto, escolha, aoEscolher, aoMudarQuantidade, aoRemover, podeJuntar, aoDividir, aoJuntar, aoEscolherFoto, aoTentarDeNovo }: Props) {
  const [confirmar, setConfirmar] = useState(false);
  const [dividindo, setDividindo] = useState(false);
  const idTitulo = `item-${item.id}`;
  return (
    <article aria-labelledby={idTitulo} className={`${CARTAO} flex flex-col gap-3`}>
      <div className="flex flex-col gap-1">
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

      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            aria-label={`Diminuir ${item.descricao}`}
            disabled={ocupado || item.quantidade <= 1}
            onClick={() => aoMudarQuantidade(-1)}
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
            aria-label={`Aumentar ${item.descricao}`}
            disabled={ocupado || item.quantidade >= QUANTIDADE_MAXIMA}
            onClick={() => aoMudarQuantidade(1)}
            className={BOTAO_PASSO}
          >
            +
          </button>
        </div>
        {/* Um botão só (o foco fica nele entre os dois toques); sair dele desarma. */}
        <button
          type="button"
          aria-label={confirmar ? `Toque de novo para remover ${item.descricao}` : `Remover ${item.descricao}`}
          disabled={ocupado}
          onClick={() => (confirmar ? aoRemover() : setConfirmar(true))}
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

      {(item.quantidade >= 2 || podeJuntar) && !dividindo && (
        <div className="flex flex-wrap gap-2">
          {item.quantidade >= 2 && (
            <button type="button" disabled={ocupado} onClick={() => setDividindo(true)} className={`${BOTAO_SECUNDARIO} px-4 text-sm`}>
              Dividir este item
            </button>
          )}
          {podeJuntar && (
            <button type="button" disabled={ocupado} onClick={aoJuntar} className={`${BOTAO_SECUNDARIO} px-4 text-sm`}>
              Juntar de volta
            </button>
          )}
        </div>
      )}
      {dividindo && (
        <FormularioDividir
          item={item}
          ocupado={ocupado}
          aoCancelar={() => setDividindo(false)}
          aoConfirmar={(p) => {
            setDividindo(false);
            aoDividir(p);
          }}
        />
      )}

      <EscolhaDestino id={item.id} legenda="Para onde vai este item?" valor={escolha} aoMudar={aoEscolher} />

      <SlotEvidencia titulo="Foto do item" descricao="" opcional estado={foto} aoEscolher={aoEscolherFoto} aoTentarDeNovo={aoTentarDeNovo} />
    </article>
  );
}
