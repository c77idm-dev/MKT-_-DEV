'use client';

import { useEffect, useId, useRef } from 'react';
import { SlotEvidencia } from '@/components/conferencia/SlotEvidencia';
import type { EstadoSlot } from '@/components/conferencia/estadoSlot';
import { GradeFotos12 } from '@/components/conferencia/v2/GradeFotos12';
import { BOTAO_PRIMARIO } from '@/components/estilos';
import { ListaErros } from '@/components/ListaErros';
import { DESCRICAO_EVIDENCIA, LIMITE_FOTOS_V2, ROTULO_EVIDENCIA, type FotoDoPacoteV2 } from '@/modules/midia/dominio';

/** Id da caixa de erros do painel (a tela leva o foco até ela quando o painel está aberto). */
export const ID_ERROS_PAINEL = 'erros-painel-fotos-item';

type Props = {
  /** Como a lista chama o item, ex.: "Item 2 (SKU 123)". */
  rotulo: string;
  descricao: string;
  estadoDe: (tipo: FotoDoPacoteV2) => EstadoSlot;
  tiradas: number;
  baixaResolucao: ReadonlySet<FotoDoPacoteV2>;
  /** "Sem defeito": mostrado só enquanto a vaga do Defeito está vazia e o item ainda pode mudar (retirada Aberta). */
  semDefeito: { marcado: boolean; aoMudar: (marcado: boolean) => void } | null;
  /** Depois do envio: a foto refeita avisa o Gestor (D10). */
  aviso: string | null;
  desabilitado: boolean;
  aoEscolher: (tipo: FotoDoPacoteV2, arquivo: File) => void;
  aoTentarDeNovo: (idCliente: string) => void;
  aoFechar: () => void;
  /**
   * (extra, 11/12) O Vídeo de Prova do item: a vaga, se a configuração o exige nesta retirada ("Obrigatório" ou "Opcional") e
   * o que fazer com o vídeo escolhido.
   */
  video: { estado: EstadoSlot; exigido: boolean; aoEscolher: (arquivo: File) => void };
  /** (extra, 11/12) Os erros enquanto o painel está aberto (ex.: vídeo grande demais): o painel cobre a tela. */
  erros?: string[];
};

/**
 * (extra, E35, §9.1) O painel das 12 fotos de um item da retirada: tela cheia no celular, uma coluna, a `GradeFotos12` da
 * devolução (4 colunas em 390 px), o "Sem defeito" e o rodapé preso "Voltar aos itens". Esc também volta.
 * (extra, 11/12) Embaixo das fotos, o quadro "Vídeo de Prova" do item, igual ao da devolução no fluxo novo.
 */
export function PainelFotosItem({
  rotulo,
  descricao,
  estadoDe,
  tiradas,
  baixaResolucao,
  semDefeito,
  aviso,
  desabilitado,
  aoEscolher,
  aoTentarDeNovo,
  aoFechar,
  video,
  erros = [],
}: Props) {
  const id = useId();
  const tituloRef = useRef<HTMLHeadingElement>(null);
  const painelRef = useRef<HTMLDivElement>(null);
  // O pai passa uma função nova a cada render (o progresso dos envios re-renderiza): a ref evita refazer o efeito, que
  // tomaria o foco e rolaria o painel para o topo no meio das fotos (revisão da integração da E35).
  const aoFecharRef = useRef(aoFechar);
  useEffect(() => {
    aoFecharRef.current = aoFechar;
  }, [aoFechar]);
  useEffect(() => {
    // Ao abrir: o foco vai ao título, a página de trás não rola; ao fechar, o foco volta a quem abriu ("Fotografar").
    const abridor = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflowAntes = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    tituloRef.current?.focus();
    const aoTeclar = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        aoFecharRef.current();
        return;
      }
      // Tab fica dentro do painel (modal).
      if (e.key !== 'Tab' || !painelRef.current) return;
      const focaveis = [...painelRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])')];
      if (focaveis.length === 0) return;
      const primeiro = focaveis[0];
      const ultimo = focaveis[focaveis.length - 1];
      const ativo = document.activeElement;
      if (e.shiftKey && (ativo === primeiro || !painelRef.current.contains(ativo))) {
        e.preventDefault();
        ultimo.focus();
      } else if (!e.shiftKey && (ativo === ultimo || !painelRef.current.contains(ativo))) {
        e.preventDefault();
        primeiro.focus();
      }
    };
    document.addEventListener('keydown', aoTeclar);
    return () => {
      document.removeEventListener('keydown', aoTeclar);
      document.body.style.overflow = overflowAntes;
      if (abridor?.isConnected) abridor.focus();
    };
  }, []);
  const completo = tiradas >= LIMITE_FOTOS_V2 || (semDefeito?.marcado === true && tiradas >= LIMITE_FOTOS_V2 - 1);
  return (
    <div ref={painelRef} role="dialog" aria-modal="true" aria-labelledby={`${id}-titulo`} className="fixed inset-0 z-50 flex flex-col bg-fundo">
      <div className="flex-1 overflow-y-auto px-4 pb-4 pt-4">
        {/* (extra, 08/12) No computador (lg), o painel usa a largura: oito fotos por linha. */}
        <div className="mx-auto flex w-full max-w-md flex-col gap-4 lg:max-w-5xl">
          <div className="flex flex-col gap-1">
            <h2 id={`${id}-titulo`} ref={tituloRef} tabIndex={-1} className="text-lg font-bold outline-none">
              {`Fotos do ${rotulo.charAt(0).toLowerCase()}${rotulo.slice(1)}`}
            </h2>
            <p className="break-words text-sm text-texto-2">{descricao}</p>
            <p className={`text-sm font-semibold ${completo ? 'text-bom' : 'text-atencao'}`}>{`Fotos ${tiradas} de ${LIMITE_FOTOS_V2}`}</p>
          </div>
          <ul className="list-disc pl-5 text-[13px] text-texto-2">
            <li>Produto: 8 fotos, de todos os lados, a embalagem e o defeito.</li>
            <li>Etiqueta: a etiqueta do Full colada no produto (1 a 3 fotos).</li>
            <li>Código: o código de barras do produto.</li>
          </ul>
          {aviso && <p className="rounded-lg bg-destaque-suave px-3 py-2 text-sm font-medium text-destaque">{aviso}</p>}
          <ListaErros erros={erros} id={ID_ERROS_PAINEL} />
          <GradeFotos12
            largaNoPc
            estadoDe={estadoDe}
            baixaResolucao={baixaResolucao}
            desabilitada={desabilitado}
            aoEscolher={aoEscolher}
            aoTentarDeNovo={aoTentarDeNovo}
            extraDefeito={
              semDefeito && (
                <label className="flex min-h-11 items-center gap-3 text-[15px]">
                  <input
                    type="checkbox"
                    checked={semDefeito.marcado}
                    disabled={desabilitado}
                    onChange={(e) => semDefeito.aoMudar(e.target.checked)}
                    className="size-5 accent-[var(--color-destaque)]"
                  />
                  Sem defeito (este item não tem defeito: dispensa a foto Defeito)
                </label>
              )
            }
          />
          <p className="text-[13px] text-texto-2">Foto ruim? Toque nela para tirar de novo.</p>
          <section aria-labelledby={`${id}-video`} className="flex flex-col gap-3">
            <h3 id={`${id}-video`} className="text-lg font-bold">
              Vídeo de Prova
            </h3>
            <p className="text-[15px] text-texto-2">
              {video.exigido ? 'Obrigatório nesta retirada.' : 'Opcional nesta retirada.'} Um vídeo contínuo, sem cortes, mostrando o teste de
              funcionamento ou o defeito. Grave em 1080p, com até 2 minutos.
            </p>
            <SlotEvidencia
              video
              titulo={ROTULO_EVIDENCIA.VIDEO_PROVA}
              descricao={DESCRICAO_EVIDENCIA.VIDEO_PROVA}
              estado={video.estado}
              opcional={!video.exigido}
              aoEscolher={video.aoEscolher}
              aoTentarDeNovo={aoTentarDeNovo}
            />
          </section>
        </div>
      </div>
      {/* (revisão) A barra fica acima do indicador do iPhone: a margem segura vai no de fora, o espaço interno no de dentro. */}
      <div className="seguro-inferior border-t border-borda bg-superficie">
        <div className="mx-auto w-full max-w-md px-4 py-3">
          <button type="button" onClick={aoFechar} className={`${BOTAO_PRIMARIO} min-h-14 w-full text-lg`}>
            Voltar aos itens
          </button>
        </div>
      </div>
    </div>
  );
}
