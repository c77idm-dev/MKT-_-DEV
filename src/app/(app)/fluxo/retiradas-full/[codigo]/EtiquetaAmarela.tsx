'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, useTransition } from 'react';
import { ALERTA_ATENCAO, ALERTA_ERRO, ALERTA_OK, BOTAO_PRIMARIO, BOTAO_SECUNDARIO, CAMPO, CARTAO, ROTULO } from '@/components/estilos';
import { EscolhaDaDevolucao } from '@/components/venda/EscolhaDaDevolucao';
import { useTravaToqueDuplo } from '@/components/venda/useTravaToqueDuplo';
import type { FichaVenda } from '@/modules/mercado-livre/ficha-venda';
import type { ResultadoEtiquetaAmarela } from './acoes';

export type AcoesEtiquetaAmarela = {
  procurar: (retiradaId: string, numero: string) => Promise<ResultadoEtiquetaAmarela>;
  darChegada: (retiradaId: string, devolucaoId: string, codigoLido: string) => Promise<ResultadoEtiquetaAmarela>;
  /** (extra, 08/12) "Criar a devolução e dar chegada": só a retirada e o número; o servidor relê o pedido no ML. */
  criarEDarChegada: (retiradaId: string, numero: string) => Promise<ResultadoEtiquetaAmarela>;
};

type PedidoNoML = Extract<ResultadoEtiquetaAmarela, { tipo: 'pedido_no_ml' }>;

const ID_PAINEL = 'painel-etiqueta-amarela';

/** "A", "A e B", "A, B e C". */
function listaComE(itens: readonly string[]): string {
  return itens.length > 1 ? `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}` : (itens[0] ?? '');
}

/**
 * (extra) O que a região role="status" anuncia quando a ficha (ou a lista) aparece. A ficha não recebe o foco, para o
 * Enter não cair em "Dar chegada nesta devolução"; sem esta região o leitor de tela não diria nada.
 */
function anuncioDaEscolha(fichas: FichaVenda[]): string {
  if (fichas.length > 1) {
    return `Este pedido tem ${fichas.length} devoluções esperando o pacote: ${listaComE(fichas.map((f) => f.codigo))}. Toque em “Dar chegada nesta devolução” na que chegou.`;
  }
  return `Achada: ${fichas[0]?.codigo ?? ''}. Confira a venda e toque em “Dar chegada nesta devolução”. A chegada ainda não foi registrada.`;
}

/** (extra, 08/12) O anúncio do cartão do pedido lido no ML (o cartão não recebe o foco, como a ficha). */
function anuncioDoPedidoNoML(p: PedidoNoML): string {
  return `Pedido ${p.pedido} achado no Mercado Livre. Esta devolução ainda não está no sistema. Confira os itens e toque em “Criar a devolução e dar chegada”.`;
}

/** "Dar chegada nesta devolução", com a trava do toque duplo (a ficha aparece depois do "Procurar"). */
function DarChegada({ ficha, ocupado, aoTocar }: { ficha: FichaVenda; ocupado: boolean; aoTocar: () => void }) {
  const cedoDemais = useTravaToqueDuplo();
  return (
    <button
      type="button"
      disabled={ocupado}
      onClick={() => {
        if (!cedoDemais()) aoTocar();
      }}
      className={`${BOTAO_PRIMARIO} min-h-14 w-full text-lg`}
    >
      Dar chegada nesta devolução{' '}
      <span className="sr-only">{ficha.codigo}</span>
    </button>
  );
}

/** (extra, 08/12) "Criar a devolução e dar chegada", com a mesma trava do toque duplo (o cartão aparece depois do "Procurar"). */
function CriarEDarChegada({ ocupado, aoTocar }: { ocupado: boolean; aoTocar: () => void }) {
  const cedoDemais = useTravaToqueDuplo();
  return (
    <button
      type="button"
      disabled={ocupado}
      onClick={() => {
        if (!cedoDemais()) aoTocar();
      }}
      className={`${BOTAO_PRIMARIO} min-h-14 w-full text-lg`}
    >
      Criar a devolução e dar chegada
    </button>
  );
}

/**
 * (extra, 08/12) O pedido não está no sistema (a reclamação veio antes da integração ou já foi encerrada no ML) e foi lido
 * no ML pela conta da empresa da retirada: a data da venda e cada linha (título, SKU e quantidade), para a pessoa comparar
 * com o pacote na mão antes de criar a devolução.
 */
function CartaoPedidoNoML({ pedido, ocupado, aoCriar }: { pedido: PedidoNoML; ocupado: boolean; aoCriar: () => void }) {
  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-xl border-2 border-destaque p-3">
      <p className="text-base font-bold [overflow-wrap:anywhere]">{`Pedido ${pedido.pedido} no Mercado Livre`}</p>
      {pedido.vendidaEm && (
        <dl className="flex flex-col gap-0.5">
          <dt className={ROTULO}>Data da venda</dt>
          <dd className="text-[15px]">{pedido.vendidaEm}</dd>
        </dl>
      )}
      <ul aria-label="Itens do pedido" className="flex flex-col gap-2">
        {pedido.itens.map((item, i) => (
          <li key={`${item.sku ?? ''}-${i}`} className="flex min-w-0 flex-col gap-0.5">
            <span className="text-sm font-semibold [overflow-wrap:anywhere]">{item.titulo ?? 'Item sem nome'}</span>
            <span className="break-all font-mono text-xs text-texto-2">{item.sku ? `SKU ${item.sku}` : 'Sem SKU: não entra na devolução (extra)'}</span>
            <span className="text-sm">Quantidade: {item.quantidade ?? '—'}</span>
          </li>
        ))}
      </ul>
      <p className="text-sm font-semibold">Esta devolução ainda não está no sistema.</p>
      <CriarEDarChegada ocupado={ocupado} aoTocar={aoCriar} />
    </div>
  );
}

/**
 * (extra, 11/12) O atalho do Gestor para o "Mudar de empresa": abre o "Corrigir (Gestor)" desta página (o `<details id="corrigir">`)
 * e leva o foco ao campo "Nova empresa".
 */
function abrirMudarEmpresa() {
  const corrigir = document.getElementById('corrigir');
  if (corrigir instanceof HTMLDetailsElement) corrigir.open = true;
  const campo = document.getElementById('mudar-empresa-destino');
  (campo ?? corrigir)?.scrollIntoView({ block: 'center' });
  campo?.focus();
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
 * (extra, emenda E27) Etiqueta amarela: no meio da retirada do Full vem um pacote com a etiqueta amarela do ML, que é
 * devolução, não estoque. O botão abre o campo do número do pedido impresso na etiqueta; achada, a ficha da venda mostra
 * "Dar chegada nesta devolução", que registra a chegada como no Receber pacote. O produto não entra nos itens da
 * retirada; os produtos sem etiqueta amarela continuam pelo EAN.
 */
export function EtiquetaAmarela({
  retiradaId,
  acoes,
  aoDarChegada,
}: {
  retiradaId: string;
  acoes: AcoesEtiquetaAmarela;
  /** Quantas chegadas o toque registrou (a retirada só com etiquetas amarelas também conclui). */
  aoDarChegada?: (registradas: number) => void;
}) {
  const [aberta, setAberta] = useState(false);
  const [numero, setNumero] = useState('');
  const [resultado, setResultado] = useState<ResultadoEtiquetaAmarela | null>(null);
  const [ocupado, iniciar] = useTransition();
  const campoRef = useRef<HTMLInputElement>(null);
  const avisoRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (aberta) campoRef.current?.focus();
  }, [aberta]);
  // A resposta recebe o foco (o leitor de tela a lê); a ficha (e o cartão do pedido no ML) não, para o Enter não cair no botão.
  useEffect(() => {
    if (resultado && resultado.tipo !== 'escolher' && resultado.tipo !== 'pedido_no_ml') avisoRef.current?.focus();
  }, [resultado]);

  function procurar() {
    if (!numero.trim()) {
      setResultado({ tipo: 'erro', mensagem: 'Digite o número do pedido.' });
      return;
    }
    iniciar(async () => setResultado(await acoes.procurar(retiradaId, numero)));
  }

  function depoisDaChegada(r: ResultadoEtiquetaAmarela) {
    setResultado(r);
    if (r.tipo === 'chegada') {
      setNumero('');
      aoDarChegada?.(r.codigos.length);
    }
  }

  function darChegada(ficha: FichaVenda, codigoLido: string) {
    iniciar(async () => depoisDaChegada(await acoes.darChegada(retiradaId, ficha.devolucaoId, codigoLido)));
  }

  function criarEDarChegada(codigoLido: string) {
    iniciar(async () => depoisDaChegada(await acoes.criarEDarChegada(retiradaId, codigoLido)));
  }

  return (
    <section aria-labelledby="titulo-etiqueta-amarela" className={`${CARTAO} flex flex-col gap-3`}>
      <h2 id="titulo-etiqueta-amarela" className="text-base font-bold">
        Devolução do ML no pacote? <span className="font-normal text-texto-2">(extra)</span>
      </h2>
      <p className="text-sm text-texto-2">Produto com a etiqueta amarela do ML é devolução, não estoque: não bipe o EAN dele.</p>
      {/* (extra) Sempre no DOM, para o leitor de tela anunciar a ficha (ou a lista) sem o foco sair do campo. */}
      <p id="anuncio-etiqueta-amarela" role="status" className="sr-only">
        {resultado?.tipo === 'escolher' ? anuncioDaEscolha(resultado.fichas) : resultado?.tipo === 'pedido_no_ml' ? anuncioDoPedidoNoML(resultado) : ''}
      </p>
      <button
        type="button"
        aria-expanded={aberta}
        aria-controls={ID_PAINEL}
        onClick={() => setAberta((a) => !a)}
        className={`${BOTAO_SECUNDARIO} min-h-14 w-full`}
      >
        Etiqueta amarela (devolução do ML)
      </button>
      {aberta && (
        <div id={ID_PAINEL} className="flex flex-col gap-3">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              procurar();
            }}
            className="flex flex-col gap-1.5"
          >
            <label htmlFor="pedido-etiqueta-amarela" className={ROTULO}>
              Número do pedido (impresso na etiqueta)
            </label>
            <div className="flex gap-2">
              <input
                ref={campoRef}
                id="pedido-etiqueta-amarela"
                value={numero}
                onChange={(e) => setNumero(e.target.value)}
                inputMode="numeric"
                autoComplete="off"
                spellCheck={false}
                enterKeyHint="search"
                className={`${CAMPO} min-w-0 font-mono`}
              />
              <button type="submit" disabled={ocupado} className={`${BOTAO_SECUNDARIO} shrink-0`}>
                Procurar
              </button>
            </div>
          </form>
          {resultado?.tipo === 'escolher' && (
            <div key={resultado.lidaEm} className="flex flex-col gap-3 rounded-xl border-2 border-destaque p-3">
              <p className="text-sm font-semibold">
                {resultado.fichas.length > 1
                  ? `Este pedido tem ${resultado.fichas.length} devoluções esperando o pacote. Toque em “Dar chegada nesta devolução” na que chegou.`
                  : 'Confira a venda e toque em “Dar chegada nesta devolução”. A chegada ainda não foi registrada.'}
              </p>
              <EscolhaDaDevolucao
                fichas={resultado.fichas}
                acao={(ficha) => <DarChegada ficha={ficha} ocupado={ocupado} aoTocar={() => darChegada(ficha, resultado.codigoLido)} />}
              />
            </div>
          )}
          {resultado?.tipo === 'pedido_no_ml' && (
            <CartaoPedidoNoML key={resultado.lidaEm} pedido={resultado} ocupado={ocupado} aoCriar={() => criarEDarChegada(resultado.codigoLido)} />
          )}
          {resultado?.tipo === 'chegada' && (
            <div ref={avisoRef} tabIndex={-1} role="status" className={`${ALERTA_OK} flex flex-col gap-1`}>
              <p className="font-bold">{resultado.criada ? 'Devolução criada e chegada registrada' : 'Chegada registrada'}</p>
              <p>{resultado.mensagem}</p>
              <p>A devolução vai para a conferência; não entra nos itens desta retirada.</p>
              <LinksDevolucoes codigos={resultado.codigos} />
            </div>
          )}
          {resultado?.tipo === 'aviso' && (
            <div ref={avisoRef} tabIndex={-1} role="alert" className={`${ALERTA_ATENCAO} flex flex-col gap-1`}>
              <p className="font-bold">{resultado.titulo}</p>
              <p>{resultado.mensagem}</p>
              <LinksDevolucoes codigos={resultado.codigos} />
            </div>
          )}
          {resultado?.tipo === 'outra_empresa_ml' && (
            <div ref={avisoRef} tabIndex={-1} role="alert" data-testid="pedido-de-outra-empresa" className={`${ALERTA_ATENCAO} flex flex-col gap-2`}>
              <p className="font-bold">{`Este pedido é da empresa ${resultado.dona}`}</p>
              <p>{resultado.mensagem}</p>
              {resultado.podeMudar && (
                <button type="button" onClick={abrirMudarEmpresa} className={`${BOTAO_SECUNDARIO} min-h-11 w-full`}>
                  Mudar a empresa desta retirada (Corrigir)
                </button>
              )}
            </div>
          )}
          {resultado?.tipo === 'erro' && (
            <div ref={avisoRef} tabIndex={-1} role="alert" className={ALERTA_ERRO}>
              {resultado.mensagem}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
