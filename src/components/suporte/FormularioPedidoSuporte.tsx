'use client';

import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type FormEvent } from 'react';
import { ALERTA_ATENCAO, ALERTA_ERRO, BOTAO_PRIMARIO, ROTULO } from '@/components/estilos';
import { MAXIMO_TEXTO, ROTULO_TIPO, TIPOS_SUPORTE, type TipoSuporte } from '@/modules/suporte/contrato';
import { CampoFotos, DICA_COLAR_PRINT, type ColarFotos } from './CampoFotos';
import { MENSAGEM_FOTOS_GRANDES } from '@/modules/suporte/contrato';
import { anexarFotos, enviar, erroDaResposta, fotosCabem } from './envio';

export const AVISO_DADOS_CLIENTE = 'Não mande dados de cliente (nome, CPF, endereço, telefone). Se mandar print, corte essas partes.';

/**
 * (extra, E39) Novo pedido ao suporte. O tipo é obrigatório; o texto vai de 1 a 4000 caracteres; até 4 fotos. Se o envio
 * falhar, o texto e as fotos ficam no formulário. `de` é o caminho de onde a pessoa veio: o servidor normaliza.
 */
export function FormularioPedidoSuporte({ referencia, de }: { referencia: string | null; de: string }) {
  const router = useRouter();
  const id = useId();
  const [tipo, setTipo] = useState<TipoSuporte | null>(null);
  const [texto, setTexto] = useState('');
  const [fotos, setFotos] = useState<Blob[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const campoFotos = useRef<ColarFotos>(null);

  async function aoEnviar(e: FormEvent) {
    e.preventDefault();
    if (enviando) return;
    if (!tipo) return setErro('Escolha o tipo');
    if (!texto.trim()) return setErro('Escreva o pedido.');
    if (!fotosCabem(fotos)) return setErro(MENSAGEM_FOTOS_GRANDES);
    setErro(null);
    setEnviando(true);
    const form = new FormData();
    form.set('tipo', tipo);
    form.set('texto', texto);
    if (referencia) form.set('referencia', referencia);
    form.set('de', de);
    anexarFotos(form, fotos);
    const r = await enviar('/api/suporte/pedidos', { method: 'POST', body: form });
    if (r?.status === 201) {
      // O pedido já foi aberto: sem o número (corpo estranho), mostra a lista, onde ele aparece.
      const corpo = (await r.json().catch(() => null)) as { pedidoId?: unknown } | null;
      router.push(typeof corpo?.pedidoId === 'number' ? `/suporte/${corpo.pedidoId}` : '/suporte');
      return;
    }
    setErro(await erroDaResposta(r));
    setEnviando(false);
  }

  return (
    <form onSubmit={aoEnviar} className="flex flex-col gap-4" noValidate>
      {referencia && <p className="text-sm font-semibold text-texto-2">{`Sobre ${referencia}`}</p>}
      <fieldset className="flex flex-col gap-2">
        <legend className={ROTULO}>Tipo</legend>
        <div className="mt-1 flex flex-wrap gap-2">
          {TIPOS_SUPORTE.map((t) => (
            <label
              key={t}
              className={`inline-flex min-h-11 cursor-pointer items-center rounded-full border px-4 text-[15px] font-semibold has-[:focus-visible]:outline has-[:focus-visible]:outline-2 ${
                tipo === t ? 'border-acao bg-acao text-sobre-acao' : 'border-borda-campo bg-superficie text-texto'
              }`}
            >
              <input type="radio" name="tipo" value={t} checked={tipo === t} onChange={() => setTipo(t)} className="sr-only" />
              {ROTULO_TIPO[t]}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-texto`} className={ROTULO}>
          Seu pedido
        </label>
        <textarea
          id={`${id}-texto`}
          value={texto}
          maxLength={MAXIMO_TEXTO}
          rows={6}
          placeholder={`Escreva seu pedido. ${DICA_COLAR_PRINT}`}
          onChange={(e) => setTexto(e.target.value)}
          onPaste={(e) => campoFotos.current?.colar(e)}
          className="w-full rounded-lg border border-borda-campo bg-superficie px-3 py-2 text-[15px]"
        />
        <span className="self-end text-xs text-texto-2">{`${texto.length}/${MAXIMO_TEXTO}`}</span>
      </div>
      <p className={ALERTA_ATENCAO}>{AVISO_DADOS_CLIENTE}</p>
      <CampoFotos ref={campoFotos} fotos={fotos} aoMudar={setFotos} desligado={enviando} />
      {erro && (
        <p role="alert" className={ALERTA_ERRO}>
          {erro}
        </p>
      )}
      <button type="submit" className={BOTAO_PRIMARIO} disabled={enviando}>
        {enviando ? 'Enviando…' : 'Enviar'}
      </button>
    </form>
  );
}
