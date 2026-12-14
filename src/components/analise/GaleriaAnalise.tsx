import type { FotoAnalise } from '@/modules/analise/consultas';
import { FotoAmpliada } from '@/components/FotoAmpliada';
import { ROTULO_SITUACAO_PROCESSAMENTO } from '@/modules/midia/dominio';

/**
 * (extra, E34) As 12 fotos do pacote, em grupos (Produto 8, Etiqueta 3, Código de barras 1) e a do guardado. Cada foto pronta
 * abre ampliada numa janela por cima da tela (extra, 14/12; o link temporário de 10 minutos); a que falta ou ainda processa mostra o motivo no lugar.
 */
export function Miniatura({ foto }: { foto: FotoAnalise }) {
  const base = 'relative flex aspect-[4/3] min-h-11 w-full overflow-hidden rounded-lg border';
  const legenda = <span className="absolute inset-x-0 bottom-0 bg-superficie/90 px-1.5 py-0.5 text-[11px] font-semibold text-texto">{foto.rotulo}</span>;
  if (foto.url) {
    return (
      <FotoAmpliada url={foto.url} titulo={foto.rotulo} className={`${base} border-borda hover:border-destaque`} rotulo={`Ampliar a foto ${foto.rotulo}`}>
        {/* eslint-disable-next-line @next/next/no-img-element -- link temporário assinado; o otimizador do Next não serve */}
        <img src={foto.url} alt="" loading="lazy" className="size-full object-cover" />
        {legenda}
      </FotoAmpliada>
    );
  }
  const situacao = foto.situacao ? ROTULO_SITUACAO_PROCESSAMENTO[foto.situacao] : 'Sem foto';
  return (
    <div className={`${base} items-start justify-center border-dashed border-borda-forte bg-fundo`} data-testid={`foto-ausente-${foto.tipo}`}>
      <span className="p-1.5 text-center text-[11px] text-texto-2">{situacao}</span>
      {legenda}
    </div>
  );
}

function Grupo({ titulo, fotos, colunas }: { titulo: string; fotos: FotoAnalise[]; colunas: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="text-[13px] font-semibold">
        {titulo} ({fotos.length})
      </h3>
      <ul className={`grid gap-1.5 ${colunas}`}>
        {fotos.map((f) => (
          <li key={f.tipo}>
            <Miniatura foto={f} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * (extra, E35) A retirada usa uma galeria por item: `rotulo` nomeia o grupo ("Fotos do Item 2") e `exigidas` é o total do item
 * (11 no "Sem defeito"). Sem eles, a devolução continua igual ("Fotos do pacote", n/12).
 */
export function GaleriaAnalise({ fotos, guardado, rotulo = 'Fotos do pacote', exigidas = 12 }: { fotos: FotoAnalise[]; guardado: FotoAnalise | null; rotulo?: string; exigidas?: number }) {
  const prontas = fotos.filter((f) => f.situacao === 'PRONTA').length;
  return (
    <div className="flex flex-col gap-3" aria-label={rotulo}>
      <p className="text-xs text-texto-2">
        {Math.min(prontas, exigidas)}/{exigidas} fotos prontas. Toque numa foto para ampliar.
      </p>
      <Grupo titulo="Produto" fotos={fotos.slice(0, 8)} colunas="grid-cols-4" />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[3fr_1fr]">
        <Grupo titulo="Etiqueta" fotos={fotos.slice(8, 11)} colunas="grid-cols-3" />
        <Grupo titulo="Código de barras" fotos={fotos.slice(11, 12)} colunas="grid-cols-3 sm:grid-cols-1" />
      </div>
      {guardado && <Grupo titulo="Guardado no estoque" fotos={[guardado]} colunas="grid-cols-4" />}
    </div>
  );
}
