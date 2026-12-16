'use client';

import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { FotoAmpliada } from '@/components/FotoAmpliada';
import { ALERTA_ERRO, BOTAO_SECUNDARIO } from '@/components/estilos';
import { comprimirFoto } from '@/components/midia/comprimirFoto';
import type { RegistroEnvio } from '@/components/midia/filaEnvios';
import { novoIdCliente } from '@/components/midia/idCliente';
import { criarTransporteTus } from '@/components/midia/transporteTus';
import type { ResultadoChat } from '@/modules/chat/acoes';
import { INTERVALO_CONSULTA_MS, LIMITE_TEXTO_MENSAGEM, MENSAGEM_NAO_CONSEGUI_ENVIAR, partesDoTexto } from '@/modules/chat/dominio';
import type { DonoConversa } from '@/modules/chat/nucleo';
import type { ConversaJson, MensagemJson } from '@/modules/chat/tela';
import { registrarEnvioAcao } from '@/modules/midia/acoes';
import { TIPOS_FOTO_ACEITOS } from '@/modules/midia/dominio';
import { PainelSuporteRegistro } from '@/components/suporte/PainelSuporteRegistro';
import {
  comSeparadoresDeDia,
  horaCurta,
  mesclarConversa,
  precisaRecarregarTudo,
  rodapeDaMensagem,
  temNovaDoOutroLado,
  ultimaMensagemEm,
} from './apresentacao';

/**
 * (extra, E34 e E35, Frente C) O componente interno do chat Operador e Gestor, comum à conversa da devolução
 * (`ConversaDevolucao`, contrato §5 da E34) e à da retirada do Full (`ConversaRetirada`, plano §7 da E35). Atualiza por
 * consulta periódica (15 s, só com a aba visível), sem websocket. O texto é sempre escapado pelo React (nunca HTML); só
 * endereços http(s) viram link. Se o envio falhar (ex.: o dono preso por outra escrita por mais de 5 s), o rascunho fica
 * no campo. As ações (Server Actions) chegam por prop, já escolhidas pelo dono.
 */
export type AcoesConversa = {
  enviar: (donoId: string, texto: string | null, evidenciaId: string | null) => Promise<ResultadoChat>;
  marcarVisto: (donoId: string) => Promise<ResultadoChat>;
  resolver: (donoId: string, ultimaMensagemEm: string | null) => Promise<ResultadoChat>;
};

export type PropsConversaInterna = {
  dono: DonoConversa;
  codigo: string;
  podeResolver: boolean;
  acoes: AcoesConversa;
  /** (extra, E39) Chave `SUPORTE_BITBRAIN` ligada: a aba "Suporte do sistema" abre o painel do suporte. Sem ela, fica "em breve". */
  suporte?: boolean;
};

/** O que muda na tela entre a devolução e a retirada. */
function textosDoDono(tipo: DonoConversa['tipo']) {
  return tipo === 'retirada'
    ? { assunto: 'Sobre a retirada', sobre: 'a retirada', testId: 'conversa-retirada', ligada: 'a retirada já ligada' }
    : { assunto: 'Sobre a devolução', sobre: 'a devolução', testId: 'conversa-devolucao', ligada: 'a devolução já ligada' };
}

type Anexo = { chave: string; estado: 'enviando' | 'pronto' | 'erro'; progresso: number; previa: string; evidenciaId?: string; mensagem?: string };

const transporte = criarTransporteTus(registrarEnvioAcao);
const chaveRascunho = (donoId: string) => `chat:rascunho:${donoId}`;

function IconeCamera() {
  return (
    <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 8h4l2-3h6l2 3h4v11H3z" />
      <circle cx="12" cy="13" r="4" />
    </svg>
  );
}

function IconeEnviar() {
  return (
    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M22 2L11 13M22 2l-7 20-4-9-9-4z" />
    </svg>
  );
}

function TextoDaMensagem({ texto }: { texto: string }) {
  return (
    <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
      {partesDoTexto(texto).map((p, i) =>
        p.tipo === 'link' ? (
          <a key={i} href={p.href} target="_blank" rel="noopener noreferrer nofollow" className="underline">
            {p.valor}
          </a>
        ) : (
          <span key={i}>{p.valor}</span>
        ),
      )}
    </p>
  );
}

function FotoDaMensagem({ m }: { m: MensagemJson }) {
  if (m.fotoRemovida) return <p className="mt-1 text-xs italic">Foto removida pelo prazo de guarda.</p>;
  if (!m.foto) return null;
  if (m.foto.url) {
    return (
      <FotoAmpliada url={m.foto.url} titulo="Foto anexada" className="mt-2 block w-fit" rotulo="Abrir a foto anexada">
        {/* eslint-disable-next-line @next/next/no-img-element -- link temporário: não passa pelo otimizador de imagens */}
        <img src={m.foto.url} alt="Foto anexada" className="h-24 w-32 rounded-lg border border-borda object-cover" />
      </FotoAmpliada>
    );
  }
  return (
    <p className="mt-1 text-xs italic" data-testid="foto-processando">
      {m.foto.situacao === 'FALHOU' ? 'A foto não pôde ser lida.' : 'Foto anexada (preparando…)'}
    </p>
  );
}

function Bolha({ m, conversa }: { m: MensagemJson; conversa: ConversaJson }) {
  const meu = conversa.meuLado !== null && m.doMeuLado;
  return (
    <li
      data-testid="mensagem"
      className={`flex max-w-[82%] flex-col rounded-2xl px-3.5 py-2.5 text-sm leading-snug md:max-w-[70%] ${
        meu ? 'self-end rounded-br-sm bg-acao text-sobre-acao' : 'self-start rounded-bl-sm border border-borda bg-superficie text-texto'
      }`}
    >
      {m.texto && <TextoDaMensagem texto={m.texto} />}
      <FotoDaMensagem m={m} />
      <span className={`mt-1 text-[11px] ${meu ? 'text-sobre-acao' : 'text-texto-2'}`}>{rodapeDaMensagem(m, conversa.meuLado, conversa.vistoPeloOutroLadoAte)}</span>
    </li>
  );
}

export function ConversaInterna({ dono, codigo, podeResolver, acoes, suporte }: PropsConversaInterna) {
  const id = useId();
  const [aba, setAba] = useState<'conversa' | 'suporte'>('conversa');
  // A consulta continua com a aba do suporte aberta, mas só marca "visto" quando a conversa está à vista.
  const abaRef = useRef<'conversa' | 'suporte'>('conversa');
  const donoId = dono.id;
  const textos = textosDoDono(dono.tipo);
  const [conversa, setConversa] = useState<ConversaJson | null>(null);
  const [erroCarga, setErroCarga] = useState<string | null>(null);
  // O rascunho sobrevive a recarregar a página (sessionStorage, só neste aparelho). O campo só aparece depois da primeira
  // consulta (no navegador), então ler aqui não diverge do HTML do servidor.
  const [rascunho, setRascunho] = useState(() => (typeof window === 'undefined' ? '' : (window.sessionStorage.getItem(chaveRascunho(donoId)) ?? '')));
  const [anexo, setAnexo] = useState<Anexo | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [resolvendo, setResolvendo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const conversaRef = useRef<ConversaJson | null>(null);
  const ultimaCompleta = useRef(0);
  const vistoMarcadoAte = useRef<string | null>(null);
  const carregando = useRef(false);
  const fimDaLista = useRef<HTMLLIElement>(null);
  const campoArquivo = useRef<HTMLInputElement>(null);

  const carregar = useCallback(async () => {
    if (carregando.current) return;
    carregando.current = true;
    try {
      const atual = conversaRef.current;
      const completa = precisaRecarregarTudo(atual, ultimaCompleta.current, Date.now());
      const depois = completa ? null : ultimaMensagemEm(atual);
      const url = `/api/conversas/${encodeURIComponent(codigo)}/mensagens${depois ? `?depois=${encodeURIComponent(depois)}` : ''}`;
      const r = await fetch(url, { cache: 'no-store', headers: { accept: 'application/json' } });
      // 429: só espera a próxima rodada.
      if (r.status === 429) return;
      if (!r.ok) {
        const corpo = (await r.json().catch(() => null)) as { erro?: string } | null;
        setErroCarga(corpo?.erro ?? 'Não consegui carregar a conversa. Tentando de novo…');
        return;
      }
      const nova = (await r.json()) as ConversaJson;
      if (completa) ultimaCompleta.current = Date.now();
      const junta = mesclarConversa(conversaRef.current, nova, completa);
      conversaRef.current = junta;
      setConversa(junta);
      setErroCarga(null);
      if (document.visibilityState === 'visible' && abaRef.current === 'conversa' && temNovaDoOutroLado(junta, vistoMarcadoAte.current)) {
        vistoMarcadoAte.current = ultimaMensagemEm(junta);
        void acoes.marcarVisto(donoId).catch(() => undefined);
      }
    } catch {
      setErroCarga('Sem conexão. Tentando de novo…');
    } finally {
      carregando.current = false;
    }
  }, [codigo, donoId, acoes]);

  function trocarAba(nova: 'conversa' | 'suporte') {
    if (abaRef.current === nova) return;
    abaRef.current = nova;
    setAba(nova);
    // De volta à conversa: consulta na hora (e marca "visto" se chegou resposta enquanto o suporte estava aberto).
    if (nova === 'conversa') void carregar();
  }

  // Consulta periódica: só com a aba visível; ao voltar para a aba, consulta na hora.
  useEffect(() => {
    void carregar();
    const intervalo = window.setInterval(() => {
      if (document.visibilityState === 'visible') void carregar();
    }, INTERVALO_CONSULTA_MS);
    const aoMudarVisibilidade = () => {
      if (document.visibilityState === 'visible') void carregar();
    };
    document.addEventListener('visibilitychange', aoMudarVisibilidade);
    return () => {
      window.clearInterval(intervalo);
      document.removeEventListener('visibilitychange', aoMudarVisibilidade);
    };
  }, [carregar]);

  useEffect(() => {
    if (rascunho) window.sessionStorage.setItem(chaveRascunho(donoId), rascunho);
    else window.sessionStorage.removeItem(chaveRascunho(donoId));
  }, [donoId, rascunho]);

  const quantas = conversa?.mensagens.length ?? 0;
  useEffect(() => {
    if (quantas > 0) fimDaLista.current?.scrollIntoView?.({ block: 'nearest' });
  }, [quantas]);

  const previa = anexo?.previa;
  useEffect(
    () => () => {
      if (previa) URL.revokeObjectURL(previa);
    },
    [previa],
  );

  async function anexar(arquivo: File) {
    setErro(null);
    const chave = novoIdCliente();
    setAnexo({ chave, estado: 'enviando', progresso: 0, previa: URL.createObjectURL(arquivo) });
    const atualiza = (p: Partial<Anexo>) => setAnexo((a) => (a && a.chave === chave ? { ...a, ...p } : a));
    let foto: Blob = arquivo;
    try {
      foto = await comprimirFoto(arquivo);
    } catch {
      // Sem compressão (navegador antigo): vai como está; o servidor confere o tipo e o tamanho.
    }
    const registro: RegistroEnvio = {
      idCliente: chave,
      // O id do dono vai em `devolucaoId`; com `retirada`, o transporte o manda como `retiradaId` (melhoria 3).
      devolucaoId: donoId,
      ...(dono.tipo === 'retirada' ? { retirada: true } : {}),
      itemId: null,
      tipo: 'CHAT',
      nome: 'foto-conversa.jpg',
      tipoConteudo: foto.type || arquivo.type,
      tamanho: foto.size,
      arquivo: foto,
      criadoEm: Date.now(),
      tentativas: 0,
      proximaTentativaEm: 0,
      estado: 'enviando',
      uploadUrl: null,
      mensagem: null,
      progresso: 0,
    };
    const r = await transporte(registro, { aoProgresso: (progresso) => atualiza({ progresso }), aoUrl: () => undefined });
    if (r.ok) atualiza({ estado: 'pronto', evidenciaId: r.evidenciaId, progresso: 1 });
    else atualiza({ estado: 'erro', mensagem: r.mensagem });
  }

  function tirarAnexo() {
    setAnexo(null);
    if (campoArquivo.current) campoArquivo.current.value = '';
  }

  async function enviar(evento?: FormEvent) {
    evento?.preventDefault();
    if (enviando) return;
    if (!rascunho.trim() && !anexo) {
      setErro('Escreva a mensagem ou anexe uma foto.');
      return;
    }
    if (anexo && anexo.estado === 'enviando') {
      setErro('Espere a foto terminar de subir.');
      return;
    }
    if (anexo && anexo.estado === 'erro') {
      setErro('A foto não subiu. Escolha de novo ou remova o anexo.');
      return;
    }
    setEnviando(true);
    setErro(null);
    // O texto enviado é capturado antes do await: o que a pessoa digitar durante o envio não se perde no fim.
    const textoEnviado = rascunho;
    try {
      const r = await acoes.enviar(donoId, textoEnviado, anexo?.evidenciaId ?? null);
      if (!r.ok) {
        // O rascunho e o anexo ficam: a pessoa só toca em Enviar de novo.
        setErro(r.mensagem);
        return;
      }
      setRascunho((atual) => (atual === textoEnviado ? '' : atual));
      tirarAnexo();
      await carregar();
    } catch {
      setErro(MENSAGEM_NAO_CONSEGUI_ENVIAR);
    } finally {
      setEnviando(false);
    }
  }

  function aoTeclar(e: KeyboardEvent<HTMLTextAreaElement>) {
    // No computador, Ctrl+Enter (ou Cmd+Enter) envia; Enter sozinho quebra a linha (igual no celular).
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void enviar();
  }

  async function resolver() {
    if (!conversa || resolvendo) return;
    setResolvendo(true);
    setErro(null);
    try {
      const r = await acoes.resolver(donoId, ultimaMensagemEm(conversa));
      if (!r.ok) setErro(r.mensagem);
      ultimaCompleta.current = 0;
      await carregar();
    } catch {
      setErro('Não consegui marcar agora. Tente de novo.');
    } finally {
      setResolvendo(false);
    }
  }

  const podeEscrever = conversa?.podeEscrever ?? false;
  const ehOperador = conversa?.meuLado === 'OPERADOR';
  const lista = conversa ? comSeparadoresDeDia(conversa.mensagens, new Date()) : [];
  const resolvida = conversa?.situacao === 'RESOLVIDA';
  const caracteres = [...rascunho].length;

  return (
    <section aria-label={`Conversa sobre ${textos.sobre} ${codigo}`} data-testid={textos.testId} className="flex flex-col gap-3">
      <div role="tablist" aria-label="Assunto da conversa" className="grid grid-cols-2 gap-1.5 rounded-xl border border-borda bg-superficie p-1">
        <button
          type="button"
          role="tab"
          aria-selected={aba === 'conversa'}
          onClick={() => trocarAba('conversa')}
          className={`min-h-11 rounded-lg px-2 text-sm font-semibold ${aba === 'conversa' ? 'bg-acao text-sobre-acao' : 'text-texto-2 hover:bg-fundo'}`}
        >
          {textos.assunto}
        </button>
        {suporte ? (
          // (extra, E39) Com a chave ligada, a aba abre os pedidos de suporte sobre este registro.
          <button
            type="button"
            role="tab"
            aria-selected={aba === 'suporte'}
            onClick={() => trocarAba('suporte')}
            className={`min-h-11 rounded-lg px-2 text-sm font-semibold ${aba === 'suporte' ? 'bg-acao text-sobre-acao' : 'text-texto-2 hover:bg-fundo'}`}
          >
            Suporte do sistema
          </button>
        ) : (
          // (E34) Sem a chave do suporte, a aba aparece desabilitada, como antes.
          <button
            type="button"
            role="tab"
            aria-selected="false"
            aria-disabled="true"
            disabled
            className="min-h-11 cursor-not-allowed rounded-lg px-2 text-sm font-semibold text-texto-2"
          >
            Suporte do sistema <span className="text-xs font-normal">· em breve</span>
          </button>
        )}
      </div>

      {aba === 'suporte' ? (
        <PainelSuporteRegistro codigo={codigo} />
      ) : (
        <>
      {podeResolver && conversa?.situacao && !resolvida && (
        <button type="button" onClick={() => void resolver()} disabled={resolvendo} className={`${BOTAO_SECUNDARIO} self-end`}>
          {resolvendo ? 'Marcando…' : 'Marcar como resolvida'}
        </button>
      )}

      {erroCarga && (
        <p role="status" className="text-sm text-texto-2">
          {erroCarga}
        </p>
      )}

      <ol aria-label="Mensagens" aria-live="polite" className="flex min-h-24 flex-col gap-3">
        {conversa === null && !erroCarga && <li className="self-center text-sm text-texto-2">Carregando a conversa…</li>}
        {conversa?.temMaisAntigas && <li className="self-center text-xs text-texto-2">Mostrando as 100 mensagens mais recentes.</li>}
        {conversa && conversa.mensagens.length === 0 && (
          <li className="self-center text-center text-sm text-texto-2">
            {ehOperador ? 'Nenhuma mensagem ainda. Escreva sua dúvida para o Gestor.' : 'Nenhuma mensagem ainda.'}
          </li>
        )}
        {conversa &&
          lista.map((x, i) =>
            x.tipo === 'dia' ? (
              <li key={`dia-${i}`} className="self-center text-[11px] text-texto-2">
                {x.rotulo}
              </li>
            ) : (
              <Bolha key={x.mensagem.id} m={x.mensagem} conversa={conversa} />
            ),
          )}
        {resolvida && conversa?.resolvidaEm && (
          <li data-testid="conversa-resolvida" className="self-center rounded-full bg-bom-suave px-3 py-1 text-xs font-semibold text-bom">
            Conversa resolvida pelo Gestor · {horaCurta(conversa.resolvidaEm)}
          </li>
        )}
        <li ref={fimDaLista} aria-hidden="true" className="h-0" />
      </ol>

      {erro && (
        <p role="alert" className={ALERTA_ERRO}>
          {erro}
        </p>
      )}

      {conversa && podeEscrever && (
        <form onSubmit={(e) => void enviar(e)} className="flex flex-col gap-2" aria-label="Escrever mensagem">
          {anexo && (
            <div className="flex items-center gap-3 rounded-xl border border-borda bg-superficie p-2" data-testid="anexo">
              {/* eslint-disable-next-line @next/next/no-img-element -- object URL da foto escolhida */}
              <img src={anexo.previa} alt="" className="size-12 rounded-lg object-cover" />
              <span className="flex-1 text-sm" aria-live="polite">
                {anexo.estado === 'enviando' && `Subindo a foto… ${Math.round(anexo.progresso * 100)}%`}
                {anexo.estado === 'pronto' && 'Foto pronta para enviar.'}
                {anexo.estado === 'erro' && <span className="text-erro">{anexo.mensagem}</span>}
              </span>
              <button type="button" onClick={tirarAnexo} className="min-h-11 rounded-lg px-3 text-sm font-semibold text-destaque">
                Remover
              </button>
            </div>
          )}
          <div className="flex items-end gap-2">
            <label
              htmlFor={`${id}-foto`}
              className="flex size-12 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-borda-campo bg-superficie text-texto hover:bg-fundo has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-destaque"
            >
              <span className="sr-only">Anexar foto</span>
              <IconeCamera />
            </label>
            <input
              ref={campoArquivo}
              id={`${id}-foto`}
              type="file"
              accept={TIPOS_FOTO_ACEITOS.join(',')}
              className="sr-only"
              data-testid="anexar-foto"
              onChange={(e) => {
                const arquivo = e.target.files?.[0];
                if (arquivo) void anexar(arquivo);
              }}
            />
            <label htmlFor={`${id}-texto`} className="sr-only">
              Mensagem
            </label>
            <textarea
              id={`${id}-texto`}
              value={rascunho}
              onChange={(e) => setRascunho(e.target.value)}
              onKeyDown={aoTeclar}
              rows={2}
              placeholder={ehOperador ? 'Escreva sua dúvida…' : 'Responder ao Operador…'}
              className="max-h-40 min-h-12 min-w-0 flex-1 resize-y rounded-xl border border-borda-campo bg-superficie px-3 py-2.5 text-[15px]"
            />
            <button
              type="submit"
              disabled={enviando}
              aria-label="Enviar"
              className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-acao text-sobre-acao hover:bg-acao-forte disabled:opacity-60"
            >
              <IconeEnviar />
            </button>
          </div>
          {caracteres > LIMITE_TEXTO_MENSAGEM - 200 && (
            <p className={`text-right text-xs ${caracteres > LIMITE_TEXTO_MENSAGEM ? 'text-erro' : 'text-texto-2'}`}>
              {caracteres}/{LIMITE_TEXTO_MENSAGEM}
            </p>
          )}
          {ehOperador && (
            <p className="text-center text-xs text-texto-2">
              O Gestor{conversa.empresaNome ? ` da ${conversa.empresaNome}` : ''} recebe a sua pergunta com {textos.ligada}.
            </p>
          )}
        </form>
      )}
      {conversa && !podeEscrever && <p className="text-xs text-texto-2">Só leitura: o seu perfil acompanha a conversa, sem escrever.</p>}
        </>
      )}
    </section>
  );
}
