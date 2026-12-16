'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { BOTAO_SECUNDARIO } from '@/components/estilos';
import { comprimirFoto } from '@/components/midia/comprimirFoto';
import { MAXIMO_ANEXOS } from '@/modules/suporte/contrato';

const TIPOS_ACEITOS = 'image/jpeg,image/png,image/webp';

/**
 * (extra, E39) "Anexar foto": até 4, cada uma comprimida no aparelho (1600 px, JPEG sem EXIF) antes de entrar na lista.
 * O estado fica com quem usa (o formulário guarda as fotos se o envio falhar).
 */
export function CampoFotos({ fotos, aoMudar, desligado }: { fotos: Blob[]; aoMudar: (fotos: Blob[]) => void; desligado?: boolean }) {
  const campo = useRef<HTMLInputElement>(null);
  const [preparando, setPreparando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const previas = useMemo(() => fotos.map((f) => (typeof URL.createObjectURL === 'function' ? URL.createObjectURL(f) : '')), [fotos]);
  useEffect(() => () => previas.forEach((u) => u && URL.revokeObjectURL(u)), [previas]);

  async function escolher(lista: FileList | null) {
    if (!lista || lista.length === 0) return;
    setErro(null);
    const cabem = Array.from(lista).slice(0, MAXIMO_ANEXOS - fotos.length);
    if (lista.length > cabem.length) setErro(`Até ${MAXIMO_ANEXOS} fotos por mensagem.`);
    setPreparando(true);
    try {
      const prontas: Blob[] = [];
      for (const f of cabem) prontas.push(await comprimirFoto(f));
      aoMudar([...fotos, ...prontas]);
    } catch {
      setErro('Não consegui preparar a foto. Tente outra.');
    } finally {
      setPreparando(false);
      if (campo.current) campo.current.value = '';
    }
  }

  return (
    <div className="flex flex-col gap-2">
      {fotos.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label="Fotos anexadas">
          {fotos.map((_, i) => (
            <li key={previas[i] || i} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element -- prévia local (blob:), não passa pelo otimizador */}
              {previas[i] ? <img src={previas[i]} alt={`Foto ${i + 1}`} className="h-16 w-16 rounded-lg border border-borda object-cover" /> : null}
              <button
                type="button"
                onClick={() => aoMudar(fotos.filter((__, j) => j !== i))}
                className="absolute -right-2 -top-2 flex h-7 w-7 items-center justify-center rounded-full border border-borda bg-superficie text-sm"
                aria-label={`Tirar a foto ${i + 1}`}
                disabled={desligado || preparando}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      {fotos.length < MAXIMO_ANEXOS && (
        <label className={`${BOTAO_SECUNDARIO} w-fit cursor-pointer`}>
          {preparando ? 'Preparando a foto…' : 'Anexar foto'}
          <input
            ref={campo}
            type="file"
            accept={TIPOS_ACEITOS}
            multiple
            className="sr-only"
            disabled={desligado || preparando}
            onChange={(e) => void escolher(e.target.files)}
          />
        </label>
      )}
      {erro && <p className="text-sm text-erro">{erro}</p>}
    </div>
  );
}
