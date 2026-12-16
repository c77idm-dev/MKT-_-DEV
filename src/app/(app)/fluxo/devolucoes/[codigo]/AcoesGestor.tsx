'use client';

import { useParams } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { CampoTexto } from '@/components/CampoTexto';
import { CamposItens } from '@/components/CamposItens';
import { ListaErros } from '@/components/ListaErros';
import { RodapeFormulario } from '@/components/RodapeFormulario';
import { SelectCanal } from '@/components/SelectCanal';
import {
  ALERTA_ATENCAO,
  ALERTA_ERRO,
  BOTAO_PERIGO,
  BOTAO_PRIMARIO,
  BOTAO_SECUNDARIO,
  CAMPO,
  CARTAO,
  ROTULO,
} from '@/components/estilos';
import { useEnvioFormulario } from '@/components/useEnvioFormulario';
import type { Canal, StatusDevolucao } from '@/modules/devolucoes/dominio';
import type { EstadoAcaoGestor } from './acoes';

type Acao = (anterior: EstadoAcaoGestor, dados: FormData) => Promise<EstadoAcaoGestor>;

/**
 * (extra, E29) De onde a devolução sai, na pergunta da confirmação. Antes da E29, só o Pendente de chegada (texto da E24).
 */
const DE_ONDE_SAI: Partial<Record<StatusDevolucao, string>> = {
  PENDENTE_CHEGADA: 'sai da espera de chegada e isso não se desfaz pela tela.',
  AGUARDANDO_CONFERENCIA: 'sai da espera da conferência e isso não se desfaz pela tela.',
  EM_CONFERENCIA: 'sai da conferência (a trava de quem confere é solta) e isso não se desfaz pela tela.',
};

/** O novo status escolhido e os textos dos botões de cada escolha. */
type NovoStatus = 'CANCELADA' | 'EXTRAVIADA';
const TEXTOS: Record<NovoStatus, { botao: string; confirmar: string }> = {
  CANCELADA: { botao: 'Cancelar devolução', confirmar: 'Sim, cancelar devolução' },
  EXTRAVIADA: { botao: 'Marcar como extraviada', confirmar: 'Sim, marcar como extraviada' },
};
const ID_ERROS_ENCERRAR = 'erros-encerrar';
const ID_ERRO_ESCOLHA = 'erro-escolha-encerrar';

/**
 * Quanto tempo a pergunta fica na tela antes de o "Sim" valer. Com o rodapé preso do celular, o "Sim" aparece onde
 * estava o alto do botão do 1º passo (no computador, a parte de baixo): sem a trava, um toque duplo cancelaria.
 */
export const TRAVA_CONFIRMACAO_MS = 700;

/**
 * Spec §5.2: Pendente de chegada → Cancelada ou Extraviada, por ação manual do Gestor. (extra, E29) Também em Aguardando
 * conferência e Em conferência (já conferida, reabre-se a conferência antes); o bloco fica dentro do "Corrigir (Gestor) (extra)" (PainelCorrigir).
 * Emenda E24 (23/11): um Gestor cancelou uma devolução sem querer, procurando onde registrar a chegada. Por isso o
 * bloco fica recolhido (hoje, no "Corrigir (Gestor) (extra)"), nada vem marcado, o botão é vermelho e diz o que faz, e só o
 * 2º toque, na confirmação, envia: o "Sim" tocado antes de a pergunta ficar 0,7 s na tela não vale (toque duplo), e
 * o Enter numa opção não envia (o "Sim" é o botão padrão do formulário). O código vem da rota (useParams): o
 * `[codigo]/page.tsx` é congelado (§3).
 */
export function FormularioEncerrar({ acao, status }: { acao: Acao; status: StatusDevolucao }) {
  const { codigo } = useParams<{ codigo?: string }>();
  const [estado, aoEnviar, pendente] = useEnvioFormulario(acao, { erros: [] }, ID_ERROS_ENCERRAR);
  const [para, setPara] = useState<NovoStatus | null>(null);
  const [semEscolha, setSemEscolha] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const primeiraOpcao = useRef<HTMLInputElement>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const pergunta = useRef<HTMLParagraphElement>(null);
  const voltou = useRef(false);
  /** Quando a pergunta abriu (performance.now), para a trava do toque duplo. */
  const abertaEm = useRef(0);

  // A confirmação recebe o foco (o leitor de tela lê a pergunta); o "Voltar" devolve o foco ao botão.
  useEffect(() => {
    if (confirmando) {
      pergunta.current?.focus();
    } else if (voltou.current) {
      voltou.current = false;
      botao.current?.focus();
    }
  }, [confirmando]);

  function escolher(novo: NovoStatus) {
    setPara(novo);
    setSemEscolha(false);
    // Trocar a escolha no meio da confirmação volta ao 1º passo: a pergunta precisa falar da escolha nova.
    setConfirmando(false);
  }

  function avisarSemEscolha() {
    setSemEscolha(true);
    primeiraOpcao.current?.focus();
  }

  // O clique vem antes da validação do navegador: sem escolha, o aviso em português aparece primeiro (a escolha fica acima do motivo).
  function aoTocarBotao(evento: MouseEvent<HTMLButtonElement>) {
    if (para) return;
    evento.preventDefault();
    avisarSemEscolha();
  }

  function aoSubmeter(evento: FormEvent<HTMLFormElement>) {
    if (!para) {
      evento.preventDefault();
      avisarSemEscolha();
      return;
    }
    if (!confirmando) {
      evento.preventDefault();
      abertaEm.current = performance.now();
      setConfirmando(true);
      return;
    }
    // O 2º toque de um toque duplo cai no "Sim" antes de a pergunta ser lida: não vale.
    if (performance.now() - abertaEm.current < TRAVA_CONFIRMACAO_MS) {
      evento.preventDefault();
      return;
    }
    aoEnviar(evento);
  }

  // Enter numa opção faria o envio implícito, e o navegador acionaria o botão padrão, que na confirmação é o "Sim".
  // O motivo (textarea) continua aceitando quebra de linha.
  function aoTeclar(evento: KeyboardEvent<HTMLFormElement>) {
    if (evento.key === 'Enter' && evento.target instanceof HTMLInputElement) evento.preventDefault();
  }

  function voltar() {
    voltou.current = true;
    setConfirmando(false);
  }

  // Normaliza como o detalhe (obterDetalhe): /fluxo/devolucoes/dev-000437 mostra a DEV-000437, igual ao título.
  const codigoNormalizado = codigo?.trim().toUpperCase();
  const quem = codigoNormalizado ? `A ${codigoNormalizado}` : 'A devolução';
  const textoPergunta = `Tem certeza? ${quem} ${DE_ONDE_SAI[status] ?? DE_ONDE_SAI.PENDENTE_CHEGADA}`;

  return (
    <form
      onSubmit={aoSubmeter}
      onKeyDown={aoTeclar}
      aria-labelledby="titulo-encerrar"
      className="flex flex-col gap-3"
    >
      <h3 id="titulo-encerrar" className="text-base font-bold">
        Cancelar ou marcar como extraviada
      </h3>
      {status === 'PENDENTE_CHEGADA' && (
        // (E36, decisão do usuário 03/12) A tela do Gestor é só gestão: o aviso não leva mais à Bancada.
        <p className="rounded-lg bg-destaque-suave px-3 py-2 text-sm">
          Isto não registra a chegada. Quem registra a chegada é o Operador, ao receber o pacote na Bancada. (extra)
        </p>
      )}
      {/* Durante o envio, a escolha e o motivo ficam travados: a tela mostra o que foi enviado (o FormData já foi lido). */}
      <fieldset
        disabled={pendente}
        className="flex flex-col"
        aria-describedby={semEscolha ? ID_ERRO_ESCOLHA : undefined}
      >
        <legend className={ROTULO}>Novo status</legend>
        <label className="flex min-h-11 items-center gap-3 text-[15px]">
          <input
            ref={primeiraOpcao}
            type="radio"
            name="para"
            value="CANCELADA"
            checked={para === 'CANCELADA'}
            onChange={() => escolher('CANCELADA')}
            className="size-5"
          />
          Cancelada
        </label>
        <label className="flex min-h-11 items-center gap-3 text-[15px]">
          <input
            type="radio"
            name="para"
            value="EXTRAVIADA"
            checked={para === 'EXTRAVIADA'}
            onChange={() => escolher('EXTRAVIADA')}
            className="size-5"
          />
          Extraviada
        </label>
      </fieldset>
      {semEscolha && (
        <p id={ID_ERRO_ESCOLHA} role="alert" className={ALERTA_ERRO}>
          Escolha se a devolução foi cancelada ou extraviada.
        </p>
      )}
      <div className="flex flex-col gap-1.5">
        <label htmlFor="motivo" className={ROTULO}>
          Motivo
        </label>
        <textarea
          id="motivo"
          name="motivo"
          required
          minLength={3}
          maxLength={500}
          rows={3}
          disabled={pendente}
          className={`${CAMPO} min-h-24 py-2`}
        />
      </div>
      <ListaErros erros={estado.erros} id={ID_ERROS_ENCERRAR} />
      <RodapeFormulario>
        {confirmando && para ? (
          <div className={`${ALERTA_ATENCAO} flex w-full flex-col gap-2`}>
            <p ref={pergunta} tabIndex={-1} className="text-[15px] outline-none">
              {textoPergunta}
            </p>
            <button type="submit" disabled={pendente} className={BOTAO_PERIGO}>
              {pendente ? 'Registrando…' : TEXTOS[para].confirmar}
            </button>
            <button type="button" onClick={voltar} disabled={pendente} className={BOTAO_SECUNDARIO}>
              Voltar
            </button>
          </div>
        ) : (
          <button
            ref={botao}
            type="submit"
            onClick={aoTocarBotao}
            className={para ? `${BOTAO_PERIGO} md:w-auto` : `${BOTAO_SECUNDARIO} w-full md:w-auto`}
          >
            {para ? TEXTOS[para].botao : 'Escolha uma opção'}
          </button>
        )}
      </RodapeFormulario>
    </form>
  );
}

/** Spec §5.2: o Gestor liga o pacote não identificado ao pedido certo e a marca sai. */
/**
 * `unidades` (extra, E32): as unidades que o Operador já criou ao informar os produtos no Recebimento; com elas, a identificação
 * só liga o pedido (os itens não aparecem). `pedido`: o que o Operador anotou, como ponto de partida.
 */
export function FormularioIdentificar({
  acao,
  canal = null,
  unidades = 0,
  pedido = '',
  empresa,
}: {
  acao: Acao;
  canal?: Canal | null;
  unidades?: number;
  pedido?: string;
  /**
   * (extra, E40, Suporte nº 132) A empresa de hoje e se o Gestor pode trocá-la ("Mudar de empresa", E34, em Corrigir): o
   * pacote sem nenhum número nasce na empresa escolhida no Recebimento, e a venda certa pode ser de outra.
   */
  empresa?: { atual: string | null; podeMudar: boolean };
}) {
  const [estado, aoEnviar, pendente] = useEnvioFormulario(acao, { erros: [] });
  return (
    <form onSubmit={aoEnviar} aria-labelledby="titulo-identificar" className={`${CARTAO} flex flex-col gap-3`}>
      <h2 id="titulo-identificar" className="text-base font-bold">
        Identificar devolução
      </h2>
      <p className="text-sm text-texto-2">Ligue este pacote ao pedido certo. A marca &quot;Não identificada&quot; sai.</p>
      {unidades > 0 && (
        <p className="text-sm text-texto-2" data-testid="identificar-unidades-informadas">
          O Operador já informou {unidades} {unidades === 1 ? 'unidade' : 'unidades'} no Recebimento (extra): elas ficam como estão; ligar o pedido não as recria. Para mudar as unidades, use Corrigir.
        </p>
      )}
      {empresa?.podeMudar && (
        <p className="text-sm text-texto-2" data-testid="identificar-empresa">
          Empresa de hoje: <strong>{empresa.atual ?? 'A classificar'}</strong>. Se a venda é de outra empresa, use{' '}
          <a href="#corrigir" className="font-semibold text-destaque underline">
            &quot;Mudar de empresa&quot; em Corrigir (Gestor)
          </a>
          , antes ou depois de salvar (extra).
        </p>
      )}
      <SelectCanal id="identificar-canal" inicial={canal ?? ''} />
      <CampoTexto nome="pedido" id="identificar-pedido" rotulo="Número do pedido (obrigatório)" obrigatorio mono maximo={60} valorInicial={pedido} />
      <CampoTexto nome="reclamacao" id="identificar-reclamacao" rotulo="ID da reclamação" mono maximo={60} />
      <CampoTexto nome="transportadora" id="identificar-transportadora" rotulo="Transportadora" maximo={60} />
      {unidades === 0 && <CamposItens iniciais={[]} permitirVazio />}
      <ListaErros erros={estado.erros} />
      <RodapeFormulario>
        <button type="submit" disabled={pendente} className={BOTAO_PRIMARIO}>
          {pendente ? 'Salvando…' : 'Salvar identificação'}
        </button>
      </RodapeFormulario>
    </form>
  );
}
