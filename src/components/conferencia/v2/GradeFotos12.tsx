'use client';

import { useId, type ReactNode } from 'react';
import { ROTULO_EVIDENCIA, type FotoDoPacoteV2 } from '@/modules/midia/dominio';
import { GRUPOS_FOTOS_V2 } from '@/modules/conferencia/regras-v2';
import type { EstadoSlot } from '../estadoSlot';
import { useMiniatura } from '../SlotEvidencia';

function IconeCamera() {
  return (
    <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 8h4l2-3h6l2 3h4v11H3z" />
      <circle cx="12" cy="13" r="4" />
    </svg>
  );
}

/** O texto curto do estado de uma vaga (visível e lido pelo leitor de tela). */
export function textoDaVaga(e: EstadoSlot): string {
  switch (e.tipo) {
    case 'vazio':
      return 'Falta';
    case 'enviando':
      return `Enviando ${Math.round(e.progresso * 100)}%`;
    case 'aguardando':
      return 'Na fila (sem sinal)';
    case 'nao_enviada':
      return 'Não enviada';
    case 'enviada':
      return e.pronta ? 'Pronta' : 'Enviada';
    case 'falhou':
      return 'Falhou: tire de novo';
  }
}

/** Contou como tirada: no servidor (sem falha), confirmada nesta tela ou ainda na fila do aparelho. */
export function vagaTirada(e: EstadoSlot): boolean {
  return e.tipo !== 'vazio' && e.tipo !== 'falhou';
}

type PropsVaga = {
  tipo: FotoDoPacoteV2;
  estado: EstadoSlot;
  /** Aviso de resolução baixa (~800 px de largura, R9-8): a foto ficou, mas é bom refazer. */
  baixaResolucao: boolean;
  desabilitada: boolean;
  aoEscolher: (arquivo: File) => void;
  aoTentarDeNovo: (idCliente: string) => void;
};

/**
 * Uma vaga das 12 (protótipo aprovado, quadro "Fotos"): quadrado com o nome; vazia, tracejada com o ícone da câmera; tirada,
 * a miniatura e "✓". Tocar abre a câmera traseira (`capture`), e na vaga tirada refaz a foto ("Foto ruim? Toque nela para
 * tirar de novo."). Alvo de toque bem maior que 44 px.
 */
function Vaga({ tipo, estado, baixaResolucao, desabilitada, aoEscolher, aoTentarDeNovo }: PropsVaga) {
  const rotulo = ROTULO_EVIDENCIA[tipo];
  const miniatura = useMiniatura(estado, false);
  const tirada = vagaTirada(estado);
  const ok = estado.tipo === 'enviada';
  const erro = estado.tipo === 'falhou' || estado.tipo === 'nao_enviada';
  const borda = ok ? 'border-bom' : erro ? 'border-erro' : tirada ? 'border-destaque' : 'border-dashed border-borda-campo';
  const texto = textoDaVaga(estado);
  return (
    <div role="group" aria-label={`Foto ${rotulo}`} className="flex flex-col gap-1">
      <label
        className={`relative flex aspect-square min-h-11 cursor-pointer flex-col items-center justify-center gap-0.5 overflow-hidden rounded-xl border-2 bg-superficie text-center text-[12px] font-semibold has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-destaque ${borda} ${
          desabilitada ? 'cursor-not-allowed opacity-60' : ''
        }`}
      >
        {miniatura ? (
          // eslint-disable-next-line @next/next/no-img-element -- object URL ou link temporário: não passa pelo otimizador
          <img src={miniatura} alt="" className="absolute inset-0 size-full object-cover opacity-80" />
        ) : (
          <span className="text-texto-2">
            <IconeCamera />
          </span>
        )}
        <span className="relative rounded bg-superficie/90 px-1 text-texto">{rotulo}</span>
        <span aria-live="polite" className={`relative rounded bg-superficie/90 px-1 ${ok ? 'text-bom' : erro ? 'text-erro' : 'text-texto-2'}`}>
          {ok && <span aria-hidden="true">✓ </span>}
          {texto}
        </span>
        <input
          type="file"
          accept="image/*"
          capture="environment"
          disabled={desabilitada}
          aria-label={`${tirada ? 'Refazer' : 'Tirar'} a foto ${rotulo}`}
          className="sr-only"
          onChange={(e) => {
            const arquivo = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (arquivo) aoEscolher(arquivo);
          }}
        />
      </label>
      {baixaResolucao && tirada && <span className="text-[11px] font-semibold text-atencao">Pouca resolução: refaça</span>}
      {(estado.tipo === 'nao_enviada' || estado.tipo === 'aguardando') && (
        <button type="button" onClick={() => aoTentarDeNovo(estado.registro.idCliente)} className="min-h-11 rounded-lg text-[12px] font-semibold text-destaque underline">
          Tentar de novo
        </button>
      )}
    </div>
  );
}

export type PropsGradeFotos12 = {
  estadoDe: (tipo: FotoDoPacoteV2) => EstadoSlot;
  baixaResolucao: ReadonlySet<FotoDoPacoteV2>;
  desabilitada?: boolean;
  aoEscolher: (tipo: FotoDoPacoteV2, arquivo: File) => void;
  aoTentarDeNovo: (idCliente: string) => void;
  /** Embaixo da vaga "Defeito": o "Sem defeito" (R9-5). */
  extraDefeito?: ReactNode;
  /** (extra, 08/12) Em tela larga (lg) e com espaço (o painel de tela cheia), oito vagas por linha em vez de quatro. */
  largaNoPc?: boolean;
};

/**
 * (extra, E34) As 12 fotos do pacote em três grupos (Produto 8, Etiqueta 3, Código de barras 1), cada um com "n de N", em
 * quatro colunas no celular. Mesma esteira de envio da conferência (tus, fila do aparelho, retomada).
 */
export function GradeFotos12({ estadoDe, baixaResolucao, desabilitada = false, aoEscolher, aoTentarDeNovo, extraDefeito, largaNoPc = false }: PropsGradeFotos12) {
  const id = useId();
  return (
    <div className="flex flex-col gap-4">
      {GRUPOS_FOTOS_V2.map((g) => {
        const tiradas = g.tipos.filter((t) => vagaTirada(estadoDe(t))).length;
        const completo = tiradas === g.tipos.length;
        return (
          <section key={g.chave} aria-labelledby={`${id}-${g.chave}`} className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between gap-2">
              <h3 id={`${id}-${g.chave}`} className="text-base font-bold">
                {g.titulo}{' '}
                <span className="font-normal text-texto-2">{`(${g.tipos.length} ${g.tipos.length === 1 ? 'foto' : 'fotos'})`}</span>
              </h3>
              <span className={`text-sm font-semibold ${completo ? 'text-bom' : 'text-atencao'}`}>{`${tiradas} de ${g.tipos.length}`}</span>
            </div>
            <div className={`grid grid-cols-4 gap-2${largaNoPc ? ' lg:grid-cols-8' : ''}`}>
              {g.tipos.map((tipo) => (
                <Vaga
                  key={tipo}
                  tipo={tipo}
                  estado={estadoDe(tipo)}
                  baixaResolucao={baixaResolucao.has(tipo)}
                  desabilitada={desabilitada}
                  aoEscolher={(a) => aoEscolher(tipo, a)}
                  aoTentarDeNovo={aoTentarDeNovo}
                />
              ))}
            </div>
            {g.chave === 'produto' && extraDefeito}
          </section>
        );
      })}
    </div>
  );
}
