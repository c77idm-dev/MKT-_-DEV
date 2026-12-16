'use client';

import { useEffect, useImperativeHandle, useMemo, useRef, useState, type ClipboardEvent, type Ref } from 'react';
import { BOTAO_SECUNDARIO } from '@/components/estilos';
import { comprimirFoto } from '@/components/midia/comprimirFoto';
import { MAXIMO_ANEXOS, MENSAGEM_TIPO_FOTO, TIPOS_FOTO } from '@/modules/suporte/contrato';

const TIPOS_ACEITOS = TIPOS_FOTO.join(',');

/** (extra, E41) A dica da caixa de texto do suporte. */
export const DICA_COLAR_PRINT = 'Pode colar um print aqui (Ctrl+V).';

/** (extra, E41) O que a caixa de texto chama no `onPaste` para o print colado virar anexo. */
export type ColarFotos = { colar: (e: ClipboardEvent<HTMLElement>) => void };

/**
 * Nomes antigos ou errados que alguns computadores (o tipo vem do registro do Windows) e aparelhos dão a JPEG e PNG. A
 * compressão transforma tudo em JPEG e o servidor confere pelo conteúdo: aceitar o apelido não deixa passar outra coisa.
 */
const APELIDOS_DE_FOTO = ['image/jpg', 'image/pjpeg', 'image/x-png'];

/**
 * Tipo aceito, pelo tipo do arquivo. Sem tipo (alguns seletores do Android), quem decide é a compressão: o que ela não
 * consegue abrir dá "Não consegui preparar a foto".
 */
const tipoAceito = (f: File) => !f.type || (TIPOS_FOTO as readonly string[]).includes(f.type) || APELIDOS_DE_FOTO.includes(f.type);

/**
 * (extra, E39) "Anexar foto": até 4, cada uma comprimida no aparelho (1600 px, JPEG sem EXIF) antes de entrar na lista.
 * O estado fica com quem usa (o formulário guarda as fotos se o envio falhar).
 *
 * (extra, E41, Suporte nº 133: "Poder colcar o print direto na mensagem para anexear no suporte") Pelo `ref`, a caixa de
 * texto cola um print (Ctrl+V) pelo mesmo caminho do "Anexar foto": as mesmas checagens, a mesma compressão e as mesmas
 * mensagens. Um print de tela 4K (PNG de 5 MB ou mais) também sai com 1600 px no maior lado.
 */
export function CampoFotos({ fotos, aoMudar, desligado, ref }: { fotos: Blob[]; aoMudar: (fotos: Blob[]) => void; desligado?: boolean; ref?: Ref<ColarFotos> }) {
  const campo = useRef<HTMLInputElement>(null);
  const [preparando, setPreparando] = useState(false);
  // O "Anexar foto" fica desligado enquanto prepara; a colagem não tem botão, então a trava é esta (sem ela, a segunda
  // colagem partiria da lista de antes e apagaria a primeira foto).
  const ocupado = useRef(false);
  const [erro, setErro] = useState<string | null>(null);
  const previas = useMemo(() => fotos.map((f) => (typeof URL.createObjectURL === 'function' ? URL.createObjectURL(f) : '')), [fotos]);
  useEffect(() => () => previas.forEach((u) => u && URL.revokeObjectURL(u)), [previas]);

  async function escolher(lista: FileList | File[] | null) {
    if (!lista || lista.length === 0 || desligado || ocupado.current) return;
    const todas = Array.from(lista);
    // (extra, E41) O seletor já filtra pelo `accept`; a colagem não tem filtro, por isso a conferência do tipo vale aqui.
    const aceitas = todas.filter(tipoAceito);
    const cabem = aceitas.slice(0, Math.max(0, MAXIMO_ANEXOS - fotos.length));
    const avisos: string[] = [];
    if (aceitas.length < todas.length) avisos.push(MENSAGEM_TIPO_FOTO);
    if (aceitas.length > cabem.length) avisos.push(`Até ${MAXIMO_ANEXOS} fotos por mensagem.`);
    setErro(avisos.length > 0 ? avisos.join(' ') : null);
    if (cabem.length === 0) {
      if (campo.current) campo.current.value = '';
      return;
    }
    ocupado.current = true;
    setPreparando(true);
    try {
      const prontas: Blob[] = [];
      for (const f of cabem) prontas.push(await comprimirFoto(f));
      aoMudar([...fotos, ...prontas]);
    } catch {
      setErro('Não consegui preparar a foto. Tente outra.');
    } finally {
      ocupado.current = false;
      setPreparando(false);
      if (campo.current) campo.current.value = '';
    }
  }

  // (extra, E41) Como no Suporte do Bitbrain: só as imagens viram anexo; se o que foi copiado também tem texto, o texto
  // entra normalmente. Colar só texto (ou um arquivo que não é imagem) continua como sempre.
  function colar(e: ClipboardEvent<HTMLElement>) {
    const itens = Array.from(e.clipboardData?.items ?? []);
    const imagens = itens
      .filter((i) => i.kind === 'file' && i.type.startsWith('image/'))
      .map((i) => i.getAsFile())
      .filter((f): f is File => f !== null);
    if (imagens.length === 0) return;
    if (!itens.some((i) => i.kind === 'string' && i.type === 'text/plain')) e.preventDefault();
    void escolher(imagens);
  }

  useImperativeHandle(ref, () => ({ colar }));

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
