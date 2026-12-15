'use client';

import { useCallback, useEffect, useId, useRef, useState, useTransition } from 'react';
import { LeitorCodigo } from '@/components/conferencia/LeitorCodigo';
import { ALERTA_ATENCAO, ALERTA_ERRO, BOTAO_PRIMARIO, BOTAO_SECUNDARIO, CAMPO, ROTULO } from '@/components/estilos';
import { useTravaToqueDuplo } from '@/components/venda/useTravaToqueDuplo';
import {
  MENSAGEM_NAO_E_PEDIDO,
  MENSAGEM_PEDIDO_VAZIO,
  reconhecerPedidoDaEtiqueta,
  type EmpresaDaRetiradaNova,
} from '@/modules/retiradas/empresa-da-sacola';
import { procurarEmpresaPeloPedidoAcao, type EstadoNovaRetirada } from '../acoes';

/**
 * (extra, 11/12) "De qual empresa é esta sacola?": a Retirada do Full nova só nasce depois de a pessoa dizer a empresa (o
 * seletor do topo não decide mais). Pedido do Nathan: a RF-000013 foi aberta na IDMSHOP, mas era da GENERAL (o Operador leu
 * "IDMS" na sacola e achou que era a IDMSHOP). Dois jeitos:
 * - "Tem etiqueta amarela": o ID do pedido da etiqueta amarela de um produto da sacola; o servidor procura o pedido nas contas
 *   do ML das empresas que a pessoa acessa e a dona aparece;
 * - "Sem etiqueta amarela": o código escrito à mão na sacola (um botão por empresa com código; o Gestor cadastra em
 *   Configurações › Empresas). Sem nenhum código cadastrado, a lista simples das empresas.
 * Escolhida, a tela mostra "Empresa: X" em destaque e o botão "Abrir retirada na X". Com uma empresa só, já vem escolhida.
 * Usado no atalho "Retirada do Full" e no "É retirada do Full" da Bancada.
 */

export const TITULO_EMPRESA_DA_RETIRADA = 'De qual empresa é esta sacola?';

type Escolhida = { empresa: EmpresaDaRetiradaNova; como: 'pedido' | 'sacola' | 'lista' | 'unica'; pedido?: string };

type Modo = 'pergunta' | 'amarela' | 'sacola' | 'lista';

/** Os botões grandes da tela, do mesmo tamanho (como os da "De onde veio este pacote?"). */
const BOTAO_GRANDE =
  'flex min-h-16 w-full flex-col items-center justify-center gap-0.5 rounded-2xl border-2 border-borda-campo bg-superficie px-4 py-3 text-center text-texto hover:border-destaque disabled:opacity-60';

function BotaoGrande({ rotulo, dica, aoTocar, desabilitado, mono = false }: { rotulo: string; dica?: string; aoTocar: () => void; desabilitado?: boolean; mono?: boolean }) {
  const cedoDemais = useTravaToqueDuplo();
  const id = useId();
  return (
    <button
      type="button"
      disabled={desabilitado}
      aria-labelledby={`${id}-rotulo`}
      aria-describedby={dica ? `${id}-dica` : undefined}
      onClick={() => {
        if (!cedoDemais()) aoTocar();
      }}
      className={BOTAO_GRANDE}
    >
      <span id={`${id}-rotulo`} className={`text-lg font-bold [overflow-wrap:anywhere] ${mono ? 'font-mono tracking-wide' : ''}`}>
        {rotulo}
      </span>
      {dica && (
        <span id={`${id}-dica`} className="text-sm text-texto-2">
          {dica}
        </span>
      )}
    </button>
  );
}

function Voltar({ aoTocar, desabilitado, rotulo = 'Voltar' }: { aoTocar: () => void; desabilitado?: boolean; rotulo?: string }) {
  return (
    <button type="button" disabled={desabilitado} onClick={aoTocar} className={`${BOTAO_SECUNDARIO} min-h-11 w-full`}>
      {rotulo}
    </button>
  );
}

/** "Empresa: X" em destaque e "Abrir retirada na X" (o formulário da Server Action, com a etiqueta e a empresa). */
function Confirmacao({
  etiqueta,
  escolhida,
  acao,
  estado,
  pendente,
  aoTrocar,
}: {
  etiqueta: string;
  escolhida: Escolhida;
  acao: (dados: FormData) => void;
  estado: EstadoNovaRetirada;
  pendente: boolean;
  aoTrocar: (() => void) | null;
}) {
  const cedoDemais = useTravaToqueDuplo();
  const erroRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (estado.erro) erroRef.current?.focus();
  }, [estado]);
  const { empresa } = escolhida;
  return (
    <div className="flex flex-col gap-3" data-testid="empresa-da-retirada-escolhida">
      <div role="status" className="flex flex-col gap-0.5 rounded-xl border-2 border-destaque bg-destaque-suave px-4 py-3">
        <span className="text-sm font-semibold text-texto-2">Empresa:</span>
        <span className="text-2xl font-bold [overflow-wrap:anywhere]">{empresa.nome}</span>
        {empresa.codigoSacola && <span className="font-mono text-sm text-texto-2">sacola {empresa.codigoSacola}</span>}
        {escolhida.como === 'pedido' && escolhida.pedido && (
          <span className="text-sm text-texto-2 [overflow-wrap:anywhere]">Dona do pedido {escolhida.pedido} no Mercado Livre.</span>
        )}
        {escolhida.como === 'unica' && <span className="text-sm text-texto-2">A única empresa em que você abre retiradas.</span>}
      </div>
      <form
        action={acao}
        onSubmit={(evento) => {
          if (cedoDemais()) evento.preventDefault();
        }}
        className="flex flex-col gap-2"
      >
        <input type="hidden" name="codigoEtiqueta" value={etiqueta} />
        <input type="hidden" name="empresaId" value={empresa.id} />
        <button type="submit" disabled={pendente} className={`${BOTAO_PRIMARIO} min-h-14 w-full text-lg`}>
          {pendente ? 'Abrindo…' : `Abrir retirada na ${empresa.nome}`}
        </button>
      </form>
      {estado.erro && (
        <p ref={erroRef} tabIndex={-1} role="alert" className={ALERTA_ERRO}>
          {estado.erro}
        </p>
      )}
      {aoTrocar && <Voltar aoTocar={aoTrocar} desabilitado={pendente} rotulo="Escolher outra empresa" />}
    </div>
  );
}

/** "Tem etiqueta amarela": o ID do pedido (câmera, leitor USB ou digitado) e a busca nas contas do ML. */
function PeloPedido({ aoAchar, aoUsarSacola, aoVoltar, ocupadoFora }: { aoAchar: (e: Escolhida) => void; aoUsarSacola: () => void; aoVoltar: () => void; ocupadoFora: boolean }) {
  const [numero, setNumero] = useState('');
  const [mensagem, setMensagem] = useState<string | null>(null);
  const [procurando, iniciar] = useTransition();
  const campoRef = useRef<HTMLInputElement>(null);
  const avisoRef = useRef<HTMLDivElement>(null);
  const ocupado = procurando || ocupadoFora;
  useEffect(() => {
    campoRef.current?.focus();
  }, []);
  useEffect(() => {
    if (mensagem) avisoRef.current?.focus();
  }, [mensagem]);

  const procurar = useCallback(
    (texto: string) => {
      const lido = reconhecerPedidoDaEtiqueta(texto);
      if (lido.tipo === 'vazio') return setMensagem(MENSAGEM_PEDIDO_VAZIO);
      // O número do QR (o triage) nem vai ao servidor.
      if (lido.tipo === 'nao_e_pedido') return setMensagem(MENSAGEM_NAO_E_PEDIDO);
      setMensagem(null);
      iniciar(async () => {
        const r = await procurarEmpresaPeloPedidoAcao(lido.pedido);
        if (r.tipo === 'achada') aoAchar({ empresa: r.empresa, como: 'pedido', pedido: r.pedido });
        else setMensagem(r.mensagem);
      });
    },
    [aoAchar],
  );
  const aoLer = useCallback(
    (codigo: string) => {
      setNumero(codigo);
      procurar(codigo);
    },
    [procurar],
  );

  return (
    <div className="flex flex-col gap-3">
      <LeitorCodigo rotulo="Ler o pedido com a câmera" titulo="Leitor do pedido" instrucao="Aponte para o número do pedido da etiqueta amarela." aoLer={aoLer} />
      <form
        onSubmit={(e) => {
          e.preventDefault();
          procurar(numero);
        }}
        className="flex flex-col gap-1.5"
      >
        <label htmlFor="pedido-empresa-retirada" className={ROTULO}>
          ID do pedido (etiqueta amarela)
        </label>
        <input
          ref={campoRef}
          id="pedido-empresa-retirada"
          value={numero}
          onChange={(e) => setNumero(e.target.value)}
          inputMode="numeric"
          autoComplete="off"
          spellCheck={false}
          enterKeyHint="search"
          aria-describedby="pedido-empresa-retirada-dica"
          className={`${CAMPO} h-14 font-mono text-lg`}
        />
        <p id="pedido-empresa-retirada-dica" className="text-sm text-texto-2">
          O número depois de “ID do pedido”, que começa com 2000. O QR code é o do triage e não serve.
        </p>
        <button type="submit" disabled={ocupado} className={`${BOTAO_PRIMARIO} min-h-14 w-full text-lg`}>
          {procurando ? 'Procurando nas contas…' : 'Procurar a empresa'}
        </button>
      </form>
      {mensagem && (
        <div ref={avisoRef} tabIndex={-1} role="alert" className={`${ALERTA_ATENCAO} flex flex-col gap-2`}>
          <p>{mensagem}</p>
          <button type="button" disabled={ocupado} onClick={aoUsarSacola} className={`${BOTAO_SECUNDARIO} min-h-11 w-full`}>
            Escolher pelo código da sacola
          </button>
        </div>
      )}
      <Voltar aoTocar={aoVoltar} desabilitado={ocupado} />
    </div>
  );
}

/** "Sem etiqueta amarela": um botão por código da sacola; as empresas sem código ficam em "Sem código escrito". */
function PelaSacola({
  empresas,
  aoEscolher,
  aoSemCodigo,
  aoVoltar,
  desabilitado,
}: {
  empresas: EmpresaDaRetiradaNova[];
  aoEscolher: (e: Escolhida) => void;
  aoSemCodigo: () => void;
  aoVoltar: () => void;
  desabilitado: boolean;
}) {
  const id = useId();
  const comCodigo = empresas.filter((e) => e.codigoSacola).sort((a, b) => (a.codigoSacola ?? '').localeCompare(b.codigoSacola ?? '', 'pt-BR'));
  const semCodigo = empresas.filter((e) => !e.codigoSacola);
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-3">
      <h3 id={id} className="text-lg font-bold">
        Qual código está escrito na sacola?
      </h3>
      <div className="grid grid-cols-2 gap-2">
        {comCodigo.map((e) => (
          <BotaoGrande key={e.id} rotulo={e.codigoSacola ?? ''} mono desabilitado={desabilitado} aoTocar={() => aoEscolher({ empresa: e, como: 'sacola' })} />
        ))}
        {semCodigo.length > 0 && (
          <BotaoGrande
            rotulo="Sem código escrito"
            desabilitado={desabilitado}
            aoTocar={() => (semCodigo.length === 1 ? aoEscolher({ empresa: semCodigo[0], como: 'sacola' }) : aoSemCodigo())}
          />
        )}
      </div>
      <Voltar aoTocar={aoVoltar} desabilitado={desabilitado} />
    </div>
  );
}

/** A lista simples das empresas (nenhuma tem código da sacola, ou mais de uma está sem código). */
function ListaDeEmpresas({
  empresas,
  aoEscolher,
  aoVoltar,
  desabilitado,
}: {
  empresas: EmpresaDaRetiradaNova[];
  aoEscolher: (e: Escolhida) => void;
  aoVoltar: () => void;
  desabilitado: boolean;
}) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-3">
      <h3 id={id} className="text-lg font-bold">
        Escolha a empresa da retirada
      </h3>
      <div className="grid gap-2 sm:grid-cols-2">
        {empresas.map((e) => (
          <BotaoGrande key={e.id} rotulo={e.nome} desabilitado={desabilitado} aoTocar={() => aoEscolher({ empresa: e, como: 'lista' })} />
        ))}
      </div>
      <Voltar aoTocar={aoVoltar} desabilitado={desabilitado} />
    </div>
  );
}

export function EmpresaDaRetirada({
  etiqueta,
  empresas,
  acao,
  estado,
  pendente,
}: {
  /** O código da etiqueta da sacola, já lido. */
  etiqueta: string;
  /** As empresas em que a pessoa abre retiradas (ativas, fora do balde), com o código da sacola. */
  empresas: EmpresaDaRetiradaNova[];
  acao: (dados: FormData) => void;
  estado: EstadoNovaRetirada;
  pendente: boolean;
}) {
  const id = useId();
  const unica = empresas.length === 1 ? empresas[0] : null;
  const [escolhida, setEscolhida] = useState<Escolhida | null>(unica ? { empresa: unica, como: 'unica' } : null);
  const [modo, setModo] = useState<Modo>('pergunta');
  const nenhumCodigo = empresas.every((e) => !e.codigoSacola);
  const semCodigo = empresas.filter((e) => !e.codigoSacola);
  // Sem nenhum código da sacola cadastrado, "Sem etiqueta amarela" vai direto à lista das empresas.
  const abrirSacola = () => setModo(nenhumCodigo ? 'lista' : 'sacola');

  let corpo;
  if (empresas.length === 0) {
    corpo = <p className={ALERTA_ATENCAO}>Nenhuma empresa recebe retirada para você. Peça ao Gestor para liberar uma empresa.</p>;
  } else if (escolhida) {
    corpo = (
      <Confirmacao
        key={escolhida.empresa.id}
        etiqueta={etiqueta}
        escolhida={escolhida}
        acao={acao}
        estado={estado}
        pendente={pendente}
        aoTrocar={
          unica
            ? null
            : () => {
                setEscolhida(null);
                setModo('pergunta');
              }
        }
      />
    );
  } else if (modo === 'amarela') {
    corpo = <PeloPedido aoAchar={setEscolhida} aoUsarSacola={abrirSacola} aoVoltar={() => setModo('pergunta')} ocupadoFora={pendente} />;
  } else if (modo === 'sacola') {
    corpo = <PelaSacola empresas={empresas} aoEscolher={setEscolhida} aoSemCodigo={() => setModo('lista')} aoVoltar={() => setModo('pergunta')} desabilitado={pendente} />;
  } else if (modo === 'lista') {
    corpo = (
      <ListaDeEmpresas
        empresas={nenhumCodigo ? empresas : semCodigo}
        aoEscolher={setEscolhida}
        aoVoltar={() => setModo(nenhumCodigo ? 'pergunta' : 'sacola')}
        desabilitado={pendente}
      />
    );
  } else {
    corpo = (
      <div className="grid gap-2 sm:grid-cols-2">
        <BotaoGrande rotulo="Tem etiqueta amarela" dica="num produto da sacola: pelo ID do pedido" desabilitado={pendente} aoTocar={() => setModo('amarela')} />
        <BotaoGrande rotulo="Sem etiqueta amarela" dica="pelo código escrito na sacola" desabilitado={pendente} aoTocar={abrirSacola} />
      </div>
    );
  }

  return (
    <section aria-labelledby={id} data-testid="empresa-da-retirada" className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 id={id} className="text-xl font-bold">
          {TITULO_EMPRESA_DA_RETIRADA}
        </h2>
        <p className="text-sm text-texto-2 [overflow-wrap:anywhere]">
          Etiqueta <span className="font-mono">{etiqueta}</span>. A empresa do topo da tela não vale aqui: confira pela etiqueta amarela ou pelo código da
          sacola (extra).
        </p>
      </div>
      {corpo}
    </section>
  );
}
