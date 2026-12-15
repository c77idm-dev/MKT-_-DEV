'use client';

import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { FotoAmpliada } from '@/components/FotoAmpliada';
import { ALERTA_ATENCAO, ALERTA_ERRO, BOTAO_PRIMARIO, ROTULO } from '@/components/estilos';
import { esquemaConversa, MAXIMO_TEXTO, ROTULO_SITUACAO, ROTULO_TIPO, type AnexoSuporte, type ConversaSuporte as Conversa, type MensagemSuporte } from '@/modules/suporte/contrato';
import { CampoFotos } from './CampoFotos';
import { anexarFotos, AVISO_RESOLVIDO, enviar, erroDaResposta } from './envio';

/** Consulta a cada 2 minutos, só com a aba visível, e logo depois de enviar. */
export const INTERVALO_SUPORTE_MS = 120_000;

const FOTOS = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ARQUIVOS: Record<string, string> = {
  'application/pdf': 'PDF',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'XLSX',
  'application/vnd.ms-excel.sheet.macroenabled.12': 'XLSM',
  'application/vnd.ms-excel': 'XLS',
  'text/csv': 'CSV',
};

/** "1,2 MB" ou "350 KB". */
export function tamanhoLegivel(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
  return `${Math.max(1, Math.ceil(bytes / 1024))} KB`;
}

const hora = (iso: string) =>
  new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }).format(new Date(iso));

function Anexo({ a }: { a: AnexoSuporte }) {
  const url = `/api/suporte/anexos/${a.id}`;
  const tipo = a.tipo.toLowerCase();
  if (FOTOS.has(tipo)) {
    return (
      <FotoAmpliada url={url} titulo={a.nome} rotulo={`Abrir ${a.nome}`} className="mt-2 block w-fit">
        {/* eslint-disable-next-line @next/next/no-img-element -- passa pela rota autenticada, não pelo otimizador */}
        <img src={url} alt={a.nome} className="h-24 w-32 rounded-lg border border-borda object-cover" />
      </FotoAmpliada>
    );
  }
  const rotulo = ARQUIVOS[tipo];
  if (!rotulo) return <p className="mt-1 text-xs italic">Anexo disponível só no Bitbrain</p>;
  return (
    <a href={url} download className="mt-1 block text-sm font-semibold underline">
      {`Baixar ${a.nome} (${rotulo}, ${tamanhoLegivel(a.tamanho)})`}
    </a>
  );
}

function Bolha({ m }: { m: MensagemSuporte }) {
  if (m.autor === 'sistema') {
    return (
      <li data-testid="mensagem" className="self-center px-2 text-center text-xs text-texto-2">
        <span>{m.texto}</span>
        <span className="block">{hora(m.criada_em)}</span>
      </li>
    );
  }
  const minha = m.autor === 'usuario';
  return (
    <li
      data-testid="mensagem"
      className={`flex max-w-[82%] flex-col rounded-2xl px-3.5 py-2.5 text-sm leading-snug md:max-w-[70%] ${
        minha ? 'self-end rounded-br-sm bg-acao text-sobre-acao' : 'self-start rounded-bl-sm border border-borda bg-superficie text-texto'
      }`}
    >
      {!minha && <span className="mb-0.5 text-xs font-semibold text-destaque">Suporte</span>}
      {m.texto && <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{m.texto}</p>}
      {m.anexos.map((a) => (
        <Anexo key={a.id} a={a} />
      ))}
      <span className={`mt-1 text-[11px] ${minha ? 'text-sobre-acao' : 'text-texto-2'}`}>{hora(m.criada_em)}</span>
    </li>
  );
}

/**
 * (extra, E39) A conversa de um pedido de suporte, no visual da conversa interna. Abrir marca as respostas como lidas (o
 * Bitbrain faz isso no GET). Pedido resolvido: o campo some; se a pessoa estava escrevendo, o texto fica à vista para copiar.
 */
export function ConversaSuporte({ pedidoId }: { pedidoId: number }) {
  const id = useId();
  const url = `/api/suporte/pedidos/${pedidoId}/mensagens`;
  const [conversa, setConversa] = useState<Conversa | null>(null);
  const [erroCarga, setErroCarga] = useState<string | null>(null);
  const [rascunho, setRascunho] = useState('');
  const [fotos, setFotos] = useState<Blob[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [naoEnviado, setNaoEnviado] = useState<string | null>(null);
  const carregando = useRef(false);

  const carregar = useCallback(async () => {
    if (carregando.current) return;
    carregando.current = true;
    try {
      const r = await enviar(url, { cache: 'no-store', headers: { accept: 'application/json' } });
      if (r?.ok) {
        const lida = esquemaConversa.safeParse(await r.json());
        if (lida.success) {
          setConversa(lida.data);
          setErroCarga(null);
          return;
        }
      }
      // 429 na consulta periódica: só espera a próxima rodada.
      if (r?.status === 429) return;
      setErroCarga(await erroDaResposta(r));
    } finally {
      carregando.current = false;
    }
  }, [url]);

  useEffect(() => {
    void carregar();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void carregar();
    }, INTERVALO_SUPORTE_MS);
    const aoVoltar = () => {
      if (document.visibilityState === 'visible') void carregar();
    };
    document.addEventListener('visibilitychange', aoVoltar);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', aoVoltar);
    };
  }, [carregar]);

  async function aoEnviar(e: FormEvent) {
    e.preventDefault();
    if (enviando) return;
    if (!rascunho.trim()) return setErro('Escreva a mensagem.');
    setErro(null);
    setEnviando(true);
    const form = new FormData();
    form.set('texto', rascunho);
    anexarFotos(form, fotos);
    const r = await enviar(url, { method: 'POST', body: form });
    setEnviando(false);
    if (r?.status === 201) {
      setRascunho('');
      setFotos([]);
      await carregar();
      return;
    }
    if (r?.status === 409) {
      setNaoEnviado(rascunho);
      return;
    }
    setErro(await erroDaResposta(r));
  }

  if (!conversa) {
    return erroCarga ? (
      <p role="alert" className={ALERTA_ERRO}>
        {erroCarga}
      </p>
    ) : (
      <p className="text-sm text-texto-2">Carregando a conversa…</p>
    );
  }

  const { pedido } = conversa;
  const resolvido = pedido.status === 'resolvida' || naoEnviado !== null;
  return (
    <div className="flex flex-col gap-4" data-testid="conversa-suporte">
      <div className="flex flex-col gap-0.5">
        <p className="font-semibold [overflow-wrap:anywhere]">{`${ROTULO_TIPO[pedido.tipo]} · ${pedido.titulo}`}</p>
        <p className="text-sm text-texto-2">{[naoEnviado !== null ? ROTULO_SITUACAO.resolvida : ROTULO_SITUACAO[pedido.status], pedido.referencia].filter(Boolean).join(' · ')}</p>
      </div>
      <ul className="flex flex-col gap-2">
        {conversa.mensagens.map((m) => (
          <Bolha key={m.id} m={m} />
        ))}
      </ul>
      {erroCarga && <p className="text-sm text-erro">{erroCarga}</p>}
      {resolvido ? (
        <div className="flex flex-col gap-2">
          <p className={ALERTA_ATENCAO}>{AVISO_RESOLVIDO}</p>
          {naoEnviado !== null && (
            <div className="flex flex-col gap-1">
              <label htmlFor={`${id}-nao-enviado`} className={ROTULO}>
                Seu texto que não foi enviado
              </label>
              <textarea
                id={`${id}-nao-enviado`}
                readOnly
                value={naoEnviado}
                rows={4}
                className="w-full rounded-lg border border-borda-campo bg-fundo px-3 py-2 text-[15px]"
              />
            </div>
          )}
        </div>
      ) : (
        <form onSubmit={aoEnviar} className="flex flex-col gap-3" noValidate>
          <div className="flex flex-col gap-1">
            <label htmlFor={`${id}-texto`} className={ROTULO}>
              Sua mensagem
            </label>
            <textarea
              id={`${id}-texto`}
              value={rascunho}
              maxLength={MAXIMO_TEXTO}
              rows={3}
              onChange={(e) => setRascunho(e.target.value)}
              className="w-full rounded-lg border border-borda-campo bg-superficie px-3 py-2 text-[15px]"
            />
            <span className="self-end text-xs text-texto-2">{`${rascunho.length}/${MAXIMO_TEXTO}`}</span>
          </div>
          <CampoFotos fotos={fotos} aoMudar={setFotos} desligado={enviando} />
          {erro && (
            <p role="alert" className={ALERTA_ERRO}>
              {erro}
            </p>
          )}
          <button type="submit" className={BOTAO_PRIMARIO} disabled={enviando}>
            {enviando ? 'Enviando…' : 'Enviar'}
          </button>
        </form>
      )}
    </div>
  );
}
