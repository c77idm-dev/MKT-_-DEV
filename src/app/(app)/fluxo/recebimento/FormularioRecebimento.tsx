'use client';

import Link from 'next/link';
import { useActionState, useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { FotosPacote } from '@/components/conferencia/FotosPacote';
import { ALERTA_ATENCAO, ALERTA_ERRO, BOTAO_PRIMARIO, BOTAO_SECUNDARIO, CAMPO, ROTULO } from '@/components/estilos';
import { useManterFilaAtiva } from '@/components/midia/useFilaEnvios';
import { useLeitorCamera } from '@/components/leitor/useLeitorCamera';
import { novoIdCliente } from '@/components/midia/idCliente';
import { useTravaToqueDuplo } from '@/components/venda/useTravaToqueDuplo';
import { CANAIS, ROTULO_CANAL, type Canal } from '@/modules/devolucoes/dominio';
import { BotaoConferir } from '../conferencia/BotaoConferir';
import { trocarEmpresaAcao } from '../../empresa/acoes';
import { criarRetiradaAcao, type EstadoNovaRetirada } from '../retiradas-full/acoes';
import { EmpresaDaRetirada } from '../retiradas-full/nova/EmpresaDaRetirada';
import { registrarChegadaAcao, type EstadoRecebimento } from './acoes';
import { CampoEmpresaDaTela, DeQualEmpresa, ProvedorEmpresaDoRecebimento, TITULO_DE_QUAL_EMPRESA, useEmpresasDoRecebimento } from './EmpresaDoRecebimento';
import { EscolhaDoPedido, instrucaoDaEscolha, TITULO_ESCOLHA } from './EscolhaDoPedido';
import { cartaoDescartado, chaveDoCartaoNaTela, podeAceitarLeitura } from './guarda';
import { avisoAindaEsperam, mensagemComNota } from './mensagens';
import { ProdutosDoPacote } from './ProdutosDoPacote';

const INICIAL: EstadoRecebimento = { tipo: 'inicial' };
const SEM_ERRO_RETIRADA: EstadoNovaRetirada = { erro: null };

/** (E29) Os dois botões de "De onde veio este pacote?": do mesmo tamanho e do mesmo jeito, para nenhum parecer o certo. */
const BOTAO_ORIGEM =
  'flex h-full min-h-20 w-full flex-col items-center justify-center gap-0.5 rounded-2xl border-2 border-borda-campo bg-superficie px-4 py-3 text-center text-texto hover:border-destaque disabled:opacity-60';

/** O texto de um botão de origem: o nome do botão é o rótulo; a dica fica na descrição (lida depois do nome). */
function useConteudoOrigem({ rotulo, dica }: { rotulo: string; dica: string }) {
  const id = useId();
  const ids = { rotulo: `${id}-rotulo`, dica: `${id}-dica` };
  const conteudo = (
    <>
      <span id={ids.rotulo} className="text-base font-bold">
        {rotulo}
      </span>
      <span id={ids.dica} className="text-sm text-texto-2">
        {dica}
      </span>
    </>
  );
  return { ...ids, conteudo };
}

/**
 * Melhoria 3 e (E29) "É retirada do Full" (antes "Do armazém do ML (Full)"; nome trocado a pedido do Nathan em 11/12/2026): o pacote é uma retirada do Full (mercadoria da empresa voltando do
 * armazém do ML), sem criar devolução. (extra, 11/12) O toque não abre mais a retirada: abre "De qual empresa é esta sacola?"
 * (etiqueta amarela ou código da sacola), e a retirada nasce no "Abrir retirada na X".
 */
function BotaoRetiradaFull({ aoEscolher, desabilitado }: { aoEscolher: () => void; desabilitado: boolean }) {
  const cedoDemais = useTravaToqueDuplo();
  const { rotulo, dica, conteudo } = useConteudoOrigem({ rotulo: 'É retirada do Full', dica: "remetente MELI e 'Ret. ID' na etiqueta" });
  return (
    <button
      type="button"
      disabled={desabilitado}
      aria-labelledby={rotulo}
      aria-describedby={dica}
      onClick={() => {
        if (!cedoDemais()) aoEscolher();
      }}
      className={BOTAO_ORIGEM}
    >
      {conteudo}
    </button>
  );
}

/**
 * (E29, E31) "Devolução de cliente": não registra nada ainda, abre a escolha do marketplace (`EscolhaDoMarketplace`). O
 * botão da escolha cai no mesmo lugar deste: por isso ela só vale 0,7 s depois de aparecer (trava do toque duplo).
 */
function BotaoDevolucaoDeCliente({ aoEscolher, desabilitado }: { aoEscolher: () => void; desabilitado: boolean }) {
  const cedoDemais = useTravaToqueDuplo();
  const { rotulo, dica, conteudo } = useConteudoOrigem({ rotulo: 'Devolução de cliente', dica: 'escolha o marketplace a seguir' });
  return (
    <button
      type="button"
      disabled={desabilitado}
      aria-labelledby={rotulo}
      aria-describedby={dica}
      onClick={() => {
        if (!cedoDemais()) aoEscolher();
      }}
      className={BOTAO_ORIGEM}
    >
      {conteudo}
    </button>
  );
}

/** (extra, E31) Os marketplaces da escolha, na ordem da tela: o primeiro é o Mercado Livre. "Não sei" vem por último. */
const ESCOLHAS_DE_MARKETPLACE: { canal: Canal | ''; rotulo: string }[] = [
  ...CANAIS.map((canal) => ({ canal, rotulo: ROTULO_CANAL[canal] })),
  { canal: '', rotulo: 'Não sei' },
];

/**
 * (extra, E31) Um marketplace da escolha (`canal` vazio = "Não sei"). (extra, E32) O toque não registra mais: abre
 * "Quais produtos vieram?" com o marketplace escolhido. A trava do toque duplo é a de sempre (a escolha acaba de aparecer).
 */
function BotaoMarketplace({ canal, rotulo, aoEscolher, pendente }: { canal: Canal | ''; rotulo: string; aoEscolher: (canal: Canal | '') => void; pendente: boolean }) {
  const cedoDemais = useTravaToqueDuplo();
  const id = useId();
  return (
    <button
      type="button"
      disabled={pendente}
      onClick={() => {
        if (!cedoDemais()) aoEscolher(canal);
      }}
      aria-labelledby={`${id}-rotulo`}
      aria-describedby={canal ? undefined : `${id}-dica`}
      className={`${BOTAO_ORIGEM} min-h-16`}
    >
      <span id={`${id}-rotulo`} className="text-base font-bold">
        {rotulo}
      </span>
      {!canal && (
        <span id={`${id}-dica`} className="text-sm text-texto-2">
          fica sem marketplace; o Gestor identifica
        </span>
      )}
    </button>
  );
}

export const TITULO_DO_MARKETPLACE = 'De qual marketplace?';

/**
 * (extra, E31) A escolha do marketplace de uma devolução de cliente com código desconhecido. O pacote entra em "Aguardando
 * conferência" com o canal escolhido, marcado como não identificado: o Gestor liga ao pedido e às unidades, e dali em
 * diante os passos são os de qualquer devolução. Só o Mercado Livre tem conexão automática; aqui, nem com ele o sistema
 * consulta o ML (o código não tem devolução cadastrada).
 */
function EscolhaDoMarketplace({
  aoEscolher,
  pendente,
  aoVoltar,
  aviso = 'Para o código que o sistema não conhece, nenhum marketplace é consultado: depois da escolha, você informa os produtos que vieram e já confere (extra).',
}: {
  aoEscolher: (canal: Canal | '') => void;
  pendente: boolean;
  aoVoltar: () => void;
  /** (extra, E40) O aviso depois de "Só o Mercado Livre tem conexão automática." (o pacote sem nenhum número tem o dele). */
  aviso?: string;
}) {
  const id = useId();
  const cedoDemais = useTravaToqueDuplo();
  return (
    <div role="group" aria-labelledby={id} data-testid="escolha-marketplace" className="flex flex-col gap-2">
      <h3 id={id} className="text-lg font-bold">
        {TITULO_DO_MARKETPLACE}
      </h3>
      <p className="text-sm text-atencao">Só o Mercado Livre tem conexão automática. {aviso}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        {ESCOLHAS_DE_MARKETPLACE.map((e) => (
          <BotaoMarketplace key={e.canal || 'nao-sei'} canal={e.canal} rotulo={e.rotulo} aoEscolher={aoEscolher} pendente={pendente} />
        ))}
      </div>
      <button
        type="button"
        disabled={pendente}
        onClick={() => {
          if (!cedoDemais()) aoVoltar();
        }}
        className={`${BOTAO_SECUNDARIO} min-h-11 w-full`}
      >
        Voltar
      </button>
    </div>
  );
}

export const TITULO_SEM_NUMERO = 'Pacote sem nenhum número';

/**
 * (extra, E40, Suporte nº 132) "Pacote sem nenhum número": o pacote que chega sem rastreio, pedido ou etiqueta. Pula a
 * leitura do código e abre o mesmo caminho do código desconhecido (E31/E32). Só vale 0,7 s depois de aparecer: ele surge
 * com o "Chegou um pacote" (um toque duplo ali não abre o pacote sem número). Espera a leitura que está sendo enviada: a
 * resposta dela encerraria o pacote sem número logo depois de aberto.
 */
function BotaoSemNumero({ aoEscolher, desabilitado }: { aoEscolher: () => void; desabilitado: boolean }) {
  const cedoDemais = useTravaToqueDuplo();
  const { rotulo, dica, conteudo } = useConteudoOrigem({ rotulo: TITULO_SEM_NUMERO, dica: 'sem rastreio, pedido ou etiqueta (extra)' });
  return (
    <button
      type="button"
      disabled={desabilitado}
      aria-labelledby={rotulo}
      aria-describedby={dica}
      onClick={() => {
        if (!cedoDemais()) aoEscolher();
      }}
      className={`${BOTAO_ORIGEM} min-h-16`}
    >
      {conteudo}
    </button>
  );
}

/**
 * (extra, E40, Suporte nº 132, pedido do armazém em 16/12/2026: "as vezes chega devolução aqui no armazen que nao tem
 * nenhum numero de identificação, seria bom se tivesse como nos darmos entrada - conferir eles - fazer todo o procedimento
 * de fotos e videos e depois o gestor ligar eles com venda certa e empresa.") O caminho do pacote sem nenhum número:
 * "De qual empresa?" e "De qual marketplace?", depois "Quais produtos vieram?" (E32), como o pacote de código desconhecido,
 * mas sem código. A devolução nasce não identificada e sem rastreio (o código DEV é o número dela), com as Fotos 1 e 2 e,
 * com os produtos, a conferência na hora; o Gestor liga à venda (Identificar devolução) e à empresa (Mudar de empresa)
 * depois. Sem "É retirada do Full": a retirada nasce do código da etiqueta ou da sacola. `idEnvio`: um por pacote, o mesmo
 * nos reenvios (o servidor devolve a devolução já criada com ele, em vez de criar outra).
 */
function PacoteSemNumero({
  idEnvio,
  acao,
  pendente,
  erro,
  aoSair,
}: {
  idEnvio: string;
  acao: (dados: FormData) => void;
  pendente: boolean;
  /** A resposta de erro do envio deste pacote. */
  erro: string | null;
  aoSair: () => void;
}) {
  const id = useId();
  const tituloRef = useRef<HTMLHeadingElement>(null);
  const { ativaId } = useEmpresasDoRecebimento();
  const [empresaId, setEmpresaId] = useState(ativaId);
  const [canal, setCanal] = useState<Canal | '' | null>(null);
  // O botão some com o toque: o foco vem para o título (o leitor de tela diz onde a pessoa está).
  useEffect(() => {
    tituloRef.current?.focus();
  }, []);
  return (
    <section aria-labelledby={id} data-testid="pacote-sem-numero" className="flex flex-col gap-3 rounded-2xl border-2 border-atencao bg-atencao-suave p-4">
      <div className="flex flex-col gap-1">
        <h2 id={id} ref={tituloRef} tabIndex={-1} className="flex items-center gap-2 text-xl font-bold text-atencao outline-none">
          <Icone tom="aviso" />
          {TITULO_SEM_NUMERO}
        </h2>
        <p className="text-[15px] font-medium text-atencao">
          Sem rastreio, pedido ou etiqueta: o pacote entra com o código DEV que o sistema dá. Diga de onde veio e quais produtos vieram, tire as fotos e
          confira; o Gestor liga à venda e à empresa certas depois (extra).
        </p>
      </div>
      {canal === null && empresaId && <DeQualEmpresa valor={empresaId} aoMudar={setEmpresaId} desabilitado={pendente} />}
      {canal !== null ? (
        <ProdutosDoPacote idEnvio={idEnvio} canal={canal} acao={acao} pendente={pendente} aoVoltar={() => setCanal(null)} empresaId={empresaId} />
      ) : (
        <EscolhaDoMarketplace
          aoEscolher={setCanal}
          pendente={pendente}
          aoVoltar={aoSair}
          aviso="Sem número, nenhum marketplace é consultado: depois da escolha, você informa os produtos que vieram e já confere (extra)."
        />
      )}
      {erro && (
        <p role="alert" className={ALERTA_ERRO}>
          <strong>Não foi possível registrar.</strong> {erro}
        </p>
      )}
    </section>
  );
}

export const TITULO_DE_ONDE_VEIO = 'De onde veio este pacote?';

/**
 * (E29) Código que não é de nenhuma devolução: a pessoa diz de onde o pacote veio, com dois botões do mesmo tamanho (E31: o segundo abre a escolha do marketplace). O
 * sistema não descobre sozinho: o envio da retirada do Full não é das contas do vendedor (404 do ML no teste de 27/11)
 * e o código tem o mesmo formato de um envio de devolução; como toda devolução do ML está no sistema, quase sempre é
 * Full. Os dois botões só valem 0,7 s depois de a pergunta aparecer: ela empurra o "Registrar chegada" para baixo.
 */
function DeOndeVeio({
  rastreio,
  acao,
  pendente,
  aoLerOutro,
  aoEnviarRetirada,
  aoAbrirProdutos,
}: {
  rastreio: string;
  acao: (dados: FormData) => void;
  pendente: boolean;
  aoLerOutro: () => void;
  aoEnviarRetirada: (enviando: boolean) => void;
  aoAbrirProdutos: (abertos: boolean) => void;
}) {
  const id = useId();
  // (extra, revisão da E29) Um pacote, uma resposta: enquanto uma das duas é enviada, nada mais vale (na rede lenta do
  // galpão, o mesmo pacote viraria Retirada do Full e não identificada). Se a retirada voltar com erro, libera de novo.
  const [estadoFull, acaoFull, pendenteFull] = useActionState(criarRetiradaAcao, SEM_ERRO_RETIRADA);
  const ocupado = pendente || pendenteFull;
  // (extra, E34, decisão 3) "De qual empresa?" vem antes de tudo (retirada ou devolução de cliente), com a ativa marcada.
  const { ativaId } = useEmpresasDoRecebimento();
  const [empresaId, setEmpresaId] = useState(ativaId);
  // (extra, E31) "Devolução de cliente" abre a escolha do marketplace no lugar dos dois botões.
  const [escolhendo, setEscolhendo] = useState(false);
  // (extra, 11/12) "É retirada do Full" abre "De qual empresa é esta sacola?" no lugar dos dois botões.
  const [retirada, setRetirada] = useState(false);
  const { empresas } = useEmpresasDoRecebimento();
  // (extra, E32) O marketplace escolhido ('' = "Não sei"): abre "Quais produtos vieram?".
  const [canalEscolhido, setCanalEscolhido] = useState<Canal | '' | null>(null);
  // (extra, E32) O pai fecha a câmera dele enquanto os produtos estão abertos.
  const produtosAbertos = canalEscolhido !== null;
  useEffect(() => {
    aoAbrirProdutos(produtosAbertos);
    return () => aoAbrirProdutos(false);
  }, [produtosAbertos, aoAbrirProdutos]);
  const cedoDemais = useTravaToqueDuplo();
  // (extra, revisão da E29) O "Registrar chegada" e o campo, lá embaixo, também esperam a retirada ser criada: o mesmo
  // pacote não vira Retirada do Full e, ao mesmo tempo, outra chegada.
  useEffect(() => {
    aoEnviarRetirada(pendenteFull);
    return () => aoEnviarRetirada(false);
  }, [pendenteFull, aoEnviarRetirada]);
  return (
    <section aria-labelledby={id} data-testid="de-onde-veio" className="flex flex-col gap-3 rounded-2xl border-2 border-atencao bg-atencao-suave p-4">
      <div className="flex flex-col gap-1">
        <h2 id={id} className="flex items-center gap-2 text-xl font-bold text-atencao">
          <Icone tom="aviso" />
          {TITULO_DE_ONDE_VEIO}
        </h2>
        <p className="text-[15px] font-medium text-atencao">
          Nenhuma devolução com o código <span className="break-all font-mono">{rastreio}</span>.
        </p>
      </div>
      {canalEscolhido === null && !escolhendo && !retirada && empresaId && <DeQualEmpresa valor={empresaId} aoMudar={setEmpresaId} desabilitado={ocupado} />}
      {retirada ? (
        <div className="flex flex-col gap-3">
          <EmpresaDaRetirada
            etiqueta={rastreio}
            empresas={empresas.map((e) => ({ id: e.id, nome: e.nome, codigoSacola: e.codigoSacola ?? null }))}
            acao={acaoFull}
            estado={estadoFull}
            pendente={pendenteFull}
          />
          <button type="button" disabled={ocupado} onClick={() => setRetirada(false)} className={`${BOTAO_SECUNDARIO} min-h-11 w-full`}>
            Não é retirada do Full
          </button>
        </div>
      ) : canalEscolhido !== null ? (
        <ProdutosDoPacote rastreio={rastreio} canal={canalEscolhido} acao={acao} pendente={ocupado} aoVoltar={() => setCanalEscolhido(null)} empresaId={empresaId} />
      ) : escolhendo ? (
        <EscolhaDoMarketplace aoEscolher={setCanalEscolhido} pendente={ocupado} aoVoltar={() => setEscolhendo(false)} />
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          <BotaoRetiradaFull aoEscolher={() => setRetirada(true)} desabilitado={ocupado} />
          <BotaoDevolucaoDeCliente aoEscolher={() => setEscolhendo(true)} desabilitado={ocupado} />
        </div>
      )}
      {/* (extra, revisão da E29) A câmera leu outro código (o EAN do produto, por exemplo): a pessoa volta a ler, sem
          responder. Com a pergunta na tela a câmera não manda nada; sem esta saída, só o teclado do celular. */}
      <button
        type="button"
        disabled={ocupado}
        onClick={() => {
          if (!cedoDemais()) aoLerOutro();
        }}
        className={`${BOTAO_SECUNDARIO} min-h-11 w-full`}
      >
        Ler outro código (extra)
      </button>
    </section>
  );
}

type Tom = 'sucesso' | 'aviso' | 'erro';

const ICONES: Record<Tom, string> = {
  sucesso: 'M5 13l4 4L19 7',
  aviso: 'M12 8v5m0 3.5h.01M10.3 4l-8 14a2 2 0 0 0 1.7 3h16a2 2 0 0 0 1.7-3l-8-14a2 2 0 0 0-3.4 0z',
  erro: 'M6 6l12 12M18 6L6 18',
};

/** Ícones do resultado: o sentido nunca depende só da cor (texto + ícone + cor). */
function Icone({ tom, tamanho = 28 }: { tom: Tom; tamanho?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={tamanho}
      height={tamanho}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0"
    >
      <path d={ICONES[tom]} />
    </svg>
  );
}

function LinksDevolucoes({ codigos }: { codigos: string[] }) {
  return (
    <span className="flex flex-wrap gap-x-4">
      {codigos.map((codigo) => (
        <Link key={codigo} href={`/fluxo/devolucoes/${codigo}`} className="inline-flex min-h-11 items-center font-mono font-semibold underline">
          {codigo}
        </Link>
      ))}
    </span>
  );
}

/**
 * Cartão grande do resultado. O texto visível fica escondido do leitor de tela porque a região aria-live (acima) já o anuncia.
 * `nota` (extra, E25): por qual número da etiqueta do ML a devolução foi achada.
 * `aviso` (extra, E27): no cartão verde (e, 24/11, no amarelo "Este pacote já chegou"), as outras devoluções do mesmo
 * pedido que ainda esperam o pacote, em destaque.
 */
function Cartao({
  tom,
  titulo,
  mensagem,
  nota,
  aviso,
  children,
}: {
  tom: Tom;
  titulo: string;
  mensagem: ReactNode;
  nota?: string;
  aviso?: string;
  children?: ReactNode;
}) {
  const cores =
    tom === 'sucesso' ? 'border-bom bg-bom-suave text-bom' : tom === 'aviso' ? 'border-atencao bg-atencao-suave text-atencao' : 'border-erro bg-erro-suave text-erro';
  return (
    <div data-testid="cartao-resultado" className={`flex flex-col gap-1 rounded-2xl border-2 p-4 ${cores}`}>
      <p aria-hidden="true" className="flex items-center gap-2 text-xl font-bold">
        <Icone tom={tom} />
        {titulo}
      </p>
      <p aria-hidden="true" className="text-[15px] font-medium">
        {mensagem}
      </p>
      {nota && (
        <p aria-hidden="true" className="text-sm font-semibold">
          {nota}
        </p>
      )}
      {aviso && (
        <p
          aria-hidden="true"
          data-testid="aviso-ainda-esperam"
          className="my-1 flex gap-2 rounded-xl border-2 border-atencao bg-atencao-suave p-3 text-[15px] font-semibold text-atencao"
        >
          <Icone tom="aviso" tamanho={22} />
          <span className="min-w-0 [overflow-wrap:anywhere]">{aviso}</span>
        </p>
      )}
      {children}
    </div>
  );
}

/**
 * (extra, E27) O aviso das devoluções do mesmo pedido que ainda esperam o pacote, só no cartão que o tem: o verde e
 * (24/11) o amarelo "Este pacote já chegou".
 */
function avisoDoCartao(estado: EstadoRecebimento): string | undefined {
  return (estado.tipo === 'sucesso' || estado.tipo === 'aviso') && estado.aindaEsperam?.length ? avisoAindaEsperam(estado.aindaEsperam) : undefined;
}

function textoAnunciado(estado: EstadoRecebimento): string {
  switch (estado.tipo) {
    case 'sucesso':
    case 'aviso': {
      // (E27) O aviso das que ainda esperam entra no anúncio: o texto muda e o leitor de tela anuncia de novo.
      const texto = `${estado.titulo}. ${mensagemComNota(estado.mensagem, estado.nota)}`;
      const aviso = avisoDoCartao(estado);
      return aviso ? mensagemComNota(texto, aviso) : texto;
    }
    case 'escolher':
      return `${TITULO_ESCOLHA}. ${estado.nota} ${instrucaoDaEscolha(estado.fichas.length)}`;
    case 'nao_encontrada':
      return `${TITULO_DE_ONDE_VEIO} Nenhuma devolução com o código ${estado.rastreio}.`;
    case 'codigo_interno':
    case 'outra_empresa':
      return `${estado.titulo}. ${estado.tipo === 'codigo_interno' ? mensagemComNota(estado.mensagem, estado.nota) : estado.mensagem}`;
    case 'escolher_empresa':
      return `${TITULO_DO_BALDE} ${estado.codigos.join(', ')} ainda não tem empresa.`;
    case 'erro':
      return estado.mensagem;
    default:
      return '';
  }
}

/**
 * Cada resposta do servidor é um objeto novo: um número por resposta, para remontar os botões (a trava do toque duplo
 * recomeça). Não vale para o cartão verde: a câmera alterna os códigos da etiqueta e o servidor devolve o mesmo cartão
 * como objeto novo; remontar os botões a cada vez refaria a trava e o toque cairia em "cedo demais" (ver AcoesDaChegada,
 * que usa o conteúdo do cartão como chave; um aviso novo das que ainda esperam muda o conteúdo e refaz a trava, como antes).
 */
const NUMEROS_DAS_RESPOSTAS = new WeakMap<EstadoRecebimento, number>();
let ultimaResposta = 0;
function numeroDaResposta(estado: EstadoRecebimento): number {
  let n = NUMEROS_DAS_RESPOSTAS.get(estado);
  if (n === undefined) {
    ultimaResposta += 1;
    n = ultimaResposta;
    NUMEROS_DAS_RESPOSTAS.set(estado, n);
  }
  return n;
}

const BOTAO_CONFERIR = `${BOTAO_PRIMARIO} min-h-14 w-full text-lg`;

/**
 * (E29) Os dois botões do cartão verde, na Bancada:
 * - "Conferir agora" abre a conferência da devolução que chegou, travada com quem tocou. Se a chegada registrou mais de
 *   uma devolução, cada código tem o seu "Conferir". A não identificada não tem: o Gestor liga ao pedido antes;
 * - "Próximo pacote" limpa a tela e volta ao campo (no celular, à câmera).
 * Os dois só valem 0,7 s depois de o cartão aparecer (ele empurra o "Registrar chegada" para baixo).
 */
function AcoesDaChegada({ codigos, naoIdentificada, aoProximo }: { codigos: string[]; naoIdentificada: boolean; aoProximo: () => void }) {
  const cedoDemais = useTravaToqueDuplo();
  return (
    <div className="mt-2 flex flex-col gap-2">
      {!naoIdentificada &&
        codigos.map((codigo) => (
          <BotaoConferir key={codigo} codigo={codigo} className={BOTAO_CONFERIR}>
            {codigos.length > 1 ? `Conferir ${codigo}` : 'Conferir agora'}
          </BotaoConferir>
        ))}
      <button
        type="button"
        onClick={() => {
          if (!cedoDemais()) aoProximo();
        }}
        className={`${BOTAO_SECUNDARIO} min-h-14 w-full text-lg`}
      >
        Próximo pacote
      </button>
    </div>
  );
}

/**
 * Resposta grande e clara depois de cada leitura. A região aria-live fica sempre no DOM e leva só o título e a
 * mensagem; links e botões ficam fora dela, para o leitor de tela não repetir controles.
 */
/**
 * (extra, revisão da E29) O código do sistema (DEV-… ou RF-…) digitado no campo: onde a devolução (ou a retirada) está,
 * sem registrar nada. "Conferir agora" só na que espera a conferência; "Continuar" na Retirada do Full aberta.
 */
function AcoesDoCodigoInterno({ conferir, retirada }: { conferir?: string; retirada?: { codigo: string; rotulo: string } }) {
  return (
    <div className="mt-2 flex flex-col gap-2">
      {conferir && (
        <BotaoConferir codigo={conferir} className={BOTAO_CONFERIR}>
          Conferir agora
        </BotaoConferir>
      )}
      {retirada && (
        <Link href={`/fluxo/retiradas-full/${retirada.codigo}`} className={`${BOTAO_SECUNDARIO} min-h-14 w-full text-lg`}>
          {retirada.rotulo}
        </Link>
      )}
    </div>
  );
}

function Resultado({
  estado,
  acao,
  pendente,
  aoProximo,
  aoLerOutro,
  aoEnviarRetirada,
  aoAbrirProdutos,
  anuncio,
}: {
  estado: EstadoRecebimento;
  acao: (dados: FormData) => void;
  pendente: boolean;
  aoProximo: () => void;
  aoLerOutro: () => void;
  aoEnviarRetirada: (enviando: boolean) => void;
  aoAbrirProdutos: (abertos: boolean) => void;
  /** (extra, revisão da E29) O que o leitor de tela ouve quando a tela fica pronta para o próximo pacote. */
  anuncio: string | null;
}) {
  return (
    <>
      <div role="status" aria-live="polite" className="sr-only">
        {textoAnunciado(estado) || anuncio}
      </div>
      {(estado.tipo === 'sucesso' || estado.tipo === 'aviso') && (
        <Cartao tom={estado.tipo} titulo={estado.titulo} mensagem={estado.mensagem} nota={estado.nota} aviso={avisoDoCartao(estado)}>
          <LinksDevolucoes codigos={estado.codigos} />
          {estado.tipo === 'sucesso' && (
            <AcoesDaChegada
              key={JSON.stringify(estado)}
              codigos={estado.codigos}
              naoIdentificada={Boolean(estado.naoIdentificada) && !estado.naoIdentificada?.comUnidades}
              aoProximo={aoProximo}
            />
          )}
        </Cartao>
      )}
      {/* (extra, E27) Pelo número do pedido: a ficha (ou a lista) e "Dar chegada". Remonta a cada leitura (trava do toque duplo). */}
      {estado.tipo === 'escolher' && <EscolhaDoPedido key={estado.lidaEm} estado={estado} acao={acao} pendente={pendente} />}
      {/* (E29) Código desconhecido: "De onde veio este pacote?". Remonta a cada leitura (trava do toque duplo). */}
      {estado.tipo === 'nao_encontrada' && (
        <DeOndeVeio
          key={numeroDaResposta(estado)}
          rastreio={estado.rastreio}
          acao={acao}
          pendente={pendente}
          aoLerOutro={aoLerOutro}
          aoEnviarRetirada={aoEnviarRetirada}
          aoAbrirProdutos={aoAbrirProdutos}
        />
      )}
      {estado.tipo === 'codigo_interno' && (
        <Cartao tom="aviso" titulo={estado.titulo} mensagem={estado.mensagem} nota={estado.nota}>
          <LinksDevolucoes codigos={estado.codigos} />
          <AcoesDoCodigoInterno key={numeroDaResposta(estado)} conferir={estado.conferir} retirada={estado.retirada} />
        </Cartao>
      )}
      {/* (extra, E34, contrato §3.4) Pacote de outra empresa: nada foi registrado; "Trocar para X" grava a preferência e volta. */}
      {estado.tipo === 'outra_empresa' && (
        <Cartao tom="aviso" titulo={estado.titulo} mensagem={estado.mensagem}>
          <LinksDevolucoes codigos={[estado.codigo]} />
          <form action={trocarEmpresaAcao} className="mt-2">
            <input type="hidden" name="empresaId" value={estado.empresa.id} />
            <input type="hidden" name="voltar" value={`/bancada?empresa=${estado.empresa.id}`} />
            <button type="submit" className={`${BOTAO_PRIMARIO} min-h-14 w-full text-lg`}>
              {`Trocar para ${estado.empresa.nome}`}
            </button>
          </form>
        </Cartao>
      )}
      {/* (extra, E34, R2) Pacote antigo sem empresa: "De qual empresa?" e a chegada com a resposta. */}
      {estado.tipo === 'escolher_empresa' && <EscolhaDaEmpresaDoBalde key={numeroDaResposta(estado)} estado={estado} acao={acao} pendente={pendente} />}
      {estado.tipo === 'erro' && <Cartao tom="erro" titulo="Não foi possível registrar" mensagem={estado.mensagem} />}
    </>
  );
}

const TITULO_DO_BALDE = 'Este pacote ainda não tem empresa.';

/**
 * (extra, E34, R2) A devolução antiga (do balde "A classificar") que espera o pacote: a pessoa diz de qual empresa ele é e
 * a chegada é registrada nela (o servidor atribui com a devolução travada).
 */
function EscolhaDaEmpresaDoBalde({
  estado,
  acao,
  pendente,
}: {
  estado: Extract<EstadoRecebimento, { tipo: 'escolher_empresa' }>;
  acao: (dados: FormData) => void;
  pendente: boolean;
}) {
  const { ativaId } = useEmpresasDoRecebimento();
  const [empresa, setEmpresa] = useState(ativaId ?? '');
  const cedoDemais = useTravaToqueDuplo();
  return (
    <Cartao tom="aviso" titulo={TITULO_DO_BALDE} mensagem={`${estado.codigos.join(', ')} espera o pacote e ainda não tem empresa. ${TITULO_DE_QUAL_EMPRESA}`}>
      <form
        action={acao}
        onSubmit={(evento) => {
          if (cedoDemais()) evento.preventDefault();
        }}
        className="mt-2 flex flex-col gap-3 text-texto"
      >
        <input type="hidden" name="intencao" value="receber" />
        <input type="hidden" name="rastreio" value={estado.rastreio} />
        <CampoEmpresaDaTela />
        <input type="hidden" name="empresaBalde" value={empresa} />
        <DeQualEmpresa valor={empresa} aoMudar={setEmpresa} desabilitado={pendente} />
        <button type="submit" disabled={pendente || !empresa} className={`${BOTAO_PRIMARIO} min-h-14 w-full text-lg`}>
          {pendente ? 'Registrando…' : 'Registrar chegada'}
        </button>
      </form>
    </Cartao>
  );
}

/** Como o servidor compara os códigos (normalizarRastreio): sem espaços e em maiúsculas. */
function normalizarCodigo(codigo: string): string {
  return codigo.replace(/\s+/g, '').toUpperCase();
}

/** Teclado físico ou leitor USB (ponteiro "fine"): o campo recebe o foco. No toque, a câmera vem primeiro. */
function temPonteiroFino(): boolean {
  return window.matchMedia('(pointer: fine)').matches;
}

/**
 * Recebimento (spec §6.2), dentro da Bancada (E29). Mobile-first e para uma mão: a resposta em cima, o campo e os botões
 * grandes embaixo. Começa pelo botão grande "Chegou um pacote", que abre o campo (digitação ou leitor USB, que "digita"
 * e manda Enter) e, no celular, a câmera. Com a câmera aberta, o vídeo ocupa a tela e o painel com o campo fica embaixo.
 */
export function FormularioRecebimento({
  empresaId = null,
  empresas = [],
}: { empresaId?: string | null; empresas?: { id: string; nome: string; codigoSacola?: string | null }[] } = {}) {
  return (
    <ProvedorEmpresaDoRecebimento value={{ ativaId: empresaId, empresas }}>
      <Recebimento />
    </ProvedorEmpresaDoRecebimento>
  );
}

function Recebimento() {
  // As Fotos 1 e 2 do pacote anterior continuam subindo depois de outro código ser registrado (o FotosPacote desmonta).
  useManterFilaAtiva();
  const [estado, acao, pendente] = useActionState(registrarChegadaAcao, INICIAL);
  // (E29) O botão grande "Chegou um pacote" abre o Recebimento; depois ele fica aberto.
  const [aberto, setAberto] = useState(false);
  // (E29) O cartão verde que o "Próximo pacote" tirou da tela. O estado da ação continua com ele: o servidor ainda compara
  // a próxima leitura da câmera com ele (cartaoDescartado, em guarda.ts). (extra, revisão da E29) Também a pergunta "De
  // onde veio este pacote?" que o "Ler outro código" tirou.
  const [descartado, setDescartado] = useState<EstadoRecebimento | null>(null);
  const foiDescartado = cartaoDescartado(descartado, estado);
  const visivel = foiDescartado ? INICIAL : estado;
  // (extra, revisão da E29) O anúncio do leitor de tela, só enquanto a resposta a que ele se refere é a atual.
  const [anuncio, setAnuncio] = useState<{ de: EstadoRecebimento; texto: string } | null>(null);
  // (extra, revisão da E29) Os códigos que a câmera mandou com o cartão que fica na tela (a mesma etiqueta) e, depois do
  // "Próximo pacote", os que ela ignora: a etiqueta antiga diante da câmera não abre a pergunta do pacote seguinte.
  // Com o cartão na tela, cada código da etiqueta vai ao servidor uma vez só: a câmera alterna entre eles, e cada ida
  // devolveria o cartão como objeto novo. `chave` identifica o cartão (os códigos DEV dele): cartão novo, conjunto novo.
  const lidosComCartaoRef = useRef<{ chave: string; codigos: Set<string> }>({ chave: '', codigos: new Set() });
  const ignoradosRef = useRef(new Set<string>());
  // (extra, revisão da E29) Todos os códigos que "Ler outro código" tirou da tela (a etiqueta pode ter mais de um código
  // desconhecido, e a câmera alterna entre eles): nenhum traz a pergunta de volta. Zerado a cada chegada nova.
  const descartadosRef = useRef(new Set<string>());
  // (extra, revisão da E29) O último código ignorado assim: a tela diz por que nada aconteceu (se for mesmo outro pacote,
  // a pessoa digita o código no campo).
  const [ignorado, setIgnorado] = useState<{ de: EstadoRecebimento; codigo: string; motivo: 'anterior' | 'outro-codigo' } | null>(null);
  // (extra, revisão da E29) A Retirada do Full está sendo criada (DeOndeVeio): o "Registrar chegada" e o campo esperam.
  const [retiradaEnviando, setRetiradaEnviando] = useState(false);
  // (extra, E32) "Quais produtos vieram?" está aberta: ela tem o próprio leitor, então a câmera daqui fica fechada (uma câmera por vez).
  const [produtosAbertos, setProdutosAbertos] = useState(false);
  // (extra, E40, Suporte nº 132) O pacote sem nenhum número na tela: o id do envio (um por pacote) e a resposta que estava
  // na tela no toque. Vale até a resposta do envio dele: o erro o mantém (o reenvio leva o mesmo id); o resto o encerra.
  const [semNumero, setSemNumero] = useState<{ idEnvio: string; desde: EstadoRecebimento } | null>(null);
  const semNumeroEncerrado = semNumero !== null && estado !== semNumero.desde && estado.tipo !== 'erro';
  if (semNumeroEncerrado) setSemNumero(null);
  const semNumeroAtivo = semNumero !== null && !semNumeroEncerrado;
  const formularioRef = useRef<HTMLFormElement>(null);
  const campoRef = useRef<HTMLInputElement>(null);
  // (extra, E25) Botão escondido que a câmera usa para mandar o formulário com `origem=camera` (ver mesmaLeituraDaCamera).
  const envioCameraRef = useRef<HTMLButtonElement>(null);
  // Última situação do envio, lida pelo callback da câmera (que não é recriado a cada renderização). A guarda olha o que
  // está na tela (`visivel`): a pergunta descartada pelo "Ler outro código" não segura mais a câmera.
  const situacaoEnvioRef = useRef({ pendente, estado, visivel });
  useEffect(() => {
    situacaoEnvioRef.current = { pendente, estado, visivel };
  }, [pendente, estado, visivel]);
  const aoLer = useCallback((codigo: string) => {
    const campo = campoRef.current;
    const formulario = formularioRef.current;
    if (!campo || !formulario) return;
    const s = situacaoEnvioRef.current;
    if (!podeAceitarLeitura(s.pendente, s.visivel)) return;
    const lido = normalizarCodigo(codigo);
    // (extra, revisão da E29) Os códigos das perguntas descartadas (e os da etiqueta anterior), que a câmera continua
    // vendo, não trazem a pergunta de volta; a tela diz por que nada aconteceu.
    const motivo = descartadosRef.current.has(lido) ? 'outro-codigo' : ignoradosRef.current.has(lido) ? 'anterior' : null;
    if (motivo) {
      setIgnorado((atual) => (atual && atual.de === s.estado && atual.codigo === lido ? atual : { de: s.estado, codigo: lido, motivo }));
      return;
    }
    const chave = chaveDoCartaoNaTela(s.visivel);
    if (chave !== null) {
      if (lidosComCartaoRef.current.chave !== chave) lidosComCartaoRef.current = { chave, codigos: new Set() };
      // Já lido com este cartão na tela: não vai de novo (cada ida remontaria os botões do cartão e refaria a trava).
      if (lidosComCartaoRef.current.codigos.has(lido)) return;
      lidosComCartaoRef.current.codigos.add(lido);
    }
    // Marca já como pendente: uma segunda leitura antes da próxima renderização também é ignorada.
    situacaoEnvioRef.current = { ...s, pendente: true };
    campo.value = codigo;
    formulario.requestSubmit(envioCameraRef.current);
  }, []);
  const { videoRef, situacao, erro: erroCamera, abrir, fechar } = useLeitorCamera(aoLer);
  const cameraAberta = situacao !== 'parada';
  // (extra, E40) Também com o pacote sem nenhum número: não há código para ler.
  useEffect(() => {
    if ((produtosAbertos || semNumeroAtivo) && cameraAberta) fechar();
  }, [produtosAbertos, semNumeroAtivo, cameraAberta, fechar]);
  const botaoCameraRef = useRef<HTMLButtonElement>(null);
  const primeiraRenderRef = useRef(true);
  // (extra, revisão da E29) A câmera fechada para as Fotos 1 e 2 da não identificada: o foco vai para as fotos.
  const focarFotosRef = useRef(false);
  // Foco: ao abrir a câmera vai para "Fechar câmera"; ao fechar, volta para "Ler com a câmera" (o botão é remontado em outro lugar).
  useEffect(() => {
    if (primeiraRenderRef.current) {
      primeiraRenderRef.current = false;
      return;
    }
    if (!cameraAberta && focarFotosRef.current) {
      focarFotosRef.current = false;
      document.getElementById('titulo-fotos-pacote')?.focus();
      return;
    }
    botaoCameraRef.current?.focus();
  }, [cameraAberta]);
  // (extra, revisão da E29) Spec §6.2: a não identificada nasce com a Foto 1 e a Foto 2. Com a câmera aberta (no toque ela
  // abre sozinha), as fotos ficavam escondidas e o "Próximo pacote" as descartava: a câmera fecha (e para de ler), e as
  // fotos aparecem embaixo do cartão. Uma vez por resposta: reabrir a câmera depois não a fecha de novo.
  const fechadaParaFotosRef = useRef<EstadoRecebimento | null>(null);
  useEffect(() => {
    if (estado.tipo !== 'sucesso' || !estado.naoIdentificada || !cameraAberta || fechadaParaFotosRef.current === estado) return;
    fechadaParaFotosRef.current = estado;
    focarFotosRef.current = true;
    fechar();
  }, [estado, cameraAberta, fechar]);

  // Foco automático só onde há teclado físico ou leitor USB (ponteiro "fine"), quando o campo aparece. No celular a câmera
  // vem primeiro e o teclado não pode subir por cima dela. Feito em efeito (e não com autoFocus) para não divergir na hidratação.
  useEffect(() => {
    if (aberto && temPonteiroFino()) campoRef.current?.focus();
  }, [aberto]);
  // Depois de cada resposta, o computador volta o foco ao campo (próximo pacote); no toque não abre o teclado.
  useEffect(() => {
    if (estado.tipo !== 'inicial' && temPonteiroFino()) campoRef.current?.focus();
  }, [estado]);

  // (E29) No toque, a câmera abre no próprio gesto (o navegador exige um toque para abri-la).
  const comecar = () => {
    if (!temPonteiroFino() && !cameraAberta) void abrir();
  };
  const chegouUmPacote = () => {
    setAberto(true);
    comecar();
  };
  /** Tira a resposta da tela e volta a ler: o campo vazio e, no toque, o foco no botão da câmera (que reabre). */
  const voltarALer = (texto: string) => {
    setDescartado(estado);
    setAnuncio({ de: estado, texto });
    const campo = campoRef.current;
    if (campo) campo.value = '';
    if (temPonteiroFino()) campo?.focus();
    else botaoCameraRef.current?.focus();
    comecar();
  };
  const proximoPacote = () => {
    ignoradosRef.current = new Set(lidosComCartaoRef.current.codigos);
    descartadosRef.current = new Set();
    lidosComCartaoRef.current = { chave: '', codigos: new Set() };
    voltarALer('Pronto para o próximo pacote.');
  };
  // (extra, E40) O toque em "Pacote sem nenhum número": um id novo para este pacote; a câmera fecha (efeito acima).
  const abrirSemNumero = () => setSemNumero({ idEnvio: novoIdCliente(), desde: estado });
  /** (extra, E40) "Voltar" na escolha do marketplace: sai do pacote sem número e volta ao campo (no toque, ao botão da câmera). */
  const voltouDoSemNumeroRef = useRef(false);
  const sairDoSemNumero = () => {
    voltouDoSemNumeroRef.current = true;
    setSemNumero(null);
  };
  // O campo (e o botão da câmera) voltam à tela só depois do "Voltar": o foco vai para eles aí.
  useEffect(() => {
    if (semNumeroAtivo || !voltouDoSemNumeroRef.current) return;
    voltouDoSemNumeroRef.current = false;
    (temPonteiroFino() ? campoRef.current : botaoCameraRef.current)?.focus();
  }, [semNumeroAtivo]);
  const lerOutroCodigo = () => {
    if (estado.tipo === 'nao_encontrada') descartadosRef.current.add(estado.rastreio);
    voltarALer('Pronto para ler outro código.');
  };
  // (extra, revisão da E29) Chegada nova (um cartão verde de outro pacote): os códigos ignorados e descartados eram de antes.
  useEffect(() => {
    if (estado.tipo !== 'sucesso' || chaveDoCartaoNaTela(estado) === chaveDoCartaoNaTela(descartado ?? INICIAL)) return;
    ignoradosRef.current = new Set();
    descartadosRef.current = new Set();
  }, [estado, descartado]);

  // Com a câmera aberta o botão fica fixo no topo do painel (sticky), mesmo com um cartão alto; fechada, vai depois do formulário.
  const botaoCamera = (
    <button
      ref={botaoCameraRef}
      type="button"
      onClick={cameraAberta ? fechar : abrir}
      className={`flex min-h-16 w-full items-center justify-center gap-2 rounded-2xl text-lg font-semibold ${
        cameraAberta ? 'sticky top-0 z-10 mt-4 border border-borda-campo bg-superficie text-texto' : 'bg-texto text-white'
      }`}
    >
      <svg
        aria-hidden="true"
        width="22"
        height="22"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2M7 12h10" />
      </svg>
      {cameraAberta ? 'Fechar câmera' : 'Ler com a câmera'}
    </button>
  );

  return (
    <div
      role={cameraAberta ? 'dialog' : undefined}
      aria-modal={cameraAberta ? true : undefined}
      aria-label={cameraAberta ? 'Leitor de código pela câmera' : undefined}
      className={cameraAberta ? 'fixed inset-0 z-50 flex h-dvh flex-col bg-black' : 'flex flex-col gap-4'}
    >
      <div className={cameraAberta ? 'relative min-h-0 flex-1' : 'hidden'}>
        <video ref={videoRef} playsInline muted aria-label="Imagem da câmera" className="h-full w-full object-cover" />
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-8 top-1/2 h-0.5 -translate-y-1/2 bg-white/80" />
        {situacao === 'abrindo' && <p className="absolute inset-x-0 top-6 text-center text-sm font-semibold text-white">Abrindo a câmera…</p>}
      </div>
      <div
        className={
          cameraAberta
            ? 'flex max-h-[60dvh] flex-col gap-3 overflow-y-auto rounded-t-2xl bg-superficie px-4 pb-[max(1rem,env(safe-area-inset-bottom))]'
            : 'flex flex-col gap-4'
        }
      >
        {cameraAberta && botaoCamera}
        {!aberto && (
          // (E29) A Bancada começa por aqui: um botão só, grande, para o pacote que chegou.
          <button
            type="button"
            onClick={chegouUmPacote}
            className="flex min-h-24 w-full items-center justify-center gap-3 rounded-2xl bg-acao px-5 text-2xl font-bold text-sobre-acao hover:bg-acao-forte"
          >
            <svg aria-hidden="true" width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 8v8a2 2 0 0 1-1 1.7l-7 4a2 2 0 0 1-2 0l-7-4A2 2 0 0 1 3 16V8a2 2 0 0 1 1-1.7l7-4a2 2 0 0 1 2 0l7 4A2 2 0 0 1 21 8z" />
              <path d="M3.3 7L12 12l8.7-5M12 22V12" />
            </svg>
            Chegou um pacote
          </button>
        )}
        {aberto && (
          <Resultado
            estado={semNumeroAtivo ? INICIAL : visivel}
            acao={acao}
            pendente={pendente}
            aoProximo={proximoPacote}
            aoLerOutro={lerOutroCodigo}
            aoEnviarRetirada={setRetiradaEnviando}
            aoAbrirProdutos={setProdutosAbertos}
            anuncio={anuncio && anuncio.de === estado ? anuncio.texto : null}
          />
        )}
        {aberto && semNumero && semNumeroAtivo && (
          <PacoteSemNumero
            key={semNumero.idEnvio}
            idEnvio={semNumero.idEnvio}
            acao={acao}
            pendente={pendente}
            erro={estado.tipo === 'erro' && estado !== semNumero.desde ? estado.mensagem : null}
            aoSair={sairDoSemNumero}
          />
        )}
        {!semNumeroAtivo && visivel.tipo === 'sucesso' && visivel.naoIdentificada && !cameraAberta && (
          <FotosPacote key={visivel.naoIdentificada.id} devolucaoId={visivel.naoIdentificada.id} />
        )}
        {aberto && !semNumeroAtivo && (
          <form
            ref={formularioRef}
            action={acao}
            onSubmit={(evento) => {
              if (retiradaEnviando) evento.preventDefault();
            }}
            className="flex flex-col gap-3"
          >
            <input type="hidden" name="intencao" value="receber" />
            {/* (extra, E34) A empresa da tela (a aba da Bancada). */}
            <CampoEmpresaDaTela />
            {/* (extra, revisão da E29) Depois do "Próximo pacote", a câmera lê o pacote seguinte (guarda.ts, desconhecidoDaMesmaEtiqueta). */}
            {foiDescartado && <input type="hidden" name="proximo" value="1" />}
            <label htmlFor="rastreio" className={ROTULO}>
              Código de Rastreamento
            </label>
            <input
              ref={campoRef}
              id="rastreio"
              name="rastreio"
              required
              autoComplete="off"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              readOnly={retiradaEnviando}
              enterKeyHint="go"
              className={`${CAMPO} h-14 font-mono text-lg`}
            />
            <button type="submit" disabled={pendente || retiradaEnviando} className={`${BOTAO_PRIMARIO} min-h-14 text-lg`}>
              {pendente ? 'Registrando…' : 'Registrar chegada'}
            </button>
            {/* Depois do botão visível, que continua sendo o do Enter (leitor USB). */}
            <button ref={envioCameraRef} type="submit" name="origem" value="camera" hidden tabIndex={-1} />
          </form>
        )}
        {aberto && !semNumeroAtivo && foiDescartado && ignorado && ignorado.de === estado && (
          <p className={ALERTA_ATENCAO}>
            {ignorado.motivo === 'anterior' ? (
              <>
                A câmera leu de novo <span className="break-all font-mono">{ignorado.codigo}</span>, da etiqueta do pacote anterior, e não mandou. Se este é
                outro pacote, digite o código no campo. (extra)
              </>
            ) : (
              <>
                A câmera leu de novo <span className="break-all font-mono">{ignorado.codigo}</span>, que você pulou, e não mandou. Para registrar este
                código, digite no campo.
              </>
            )}
          </p>
        )}
        {aberto && !cameraAberta && !produtosAbertos && !semNumeroAtivo && botaoCamera}
        {/* (extra, E40) Sem pergunta sobre o pacote lido na tela: a pergunta é desse pacote, que tem número. */}
        {aberto && !semNumeroAtivo && !produtosAbertos && !['nao_encontrada', 'escolher', 'escolher_empresa'].includes(visivel.tipo) && (
          <BotaoSemNumero aoEscolher={abrirSemNumero} desabilitado={pendente} />
        )}
        {erroCamera && (
          <p role="alert" className={ALERTA_ERRO}>
            {erroCamera}
          </p>
        )}
      </div>
    </div>
  );
}
