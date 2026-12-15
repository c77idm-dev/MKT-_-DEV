'use client';

import { useRef, useState } from 'react';
import { FormularioConfirmado, Pergunta } from '@/components/FormularioConfirmado';
import { ListaErros } from '@/components/ListaErros';
import { BOTAO_SECUNDARIO, CAMPO, CARTAO, ROTULO } from '@/components/estilos';
import { useEnvioFormulario } from '@/components/useEnvioFormulario';
import { PRAZO_APAGADAS_DIAS } from '@/modules/apagadas/dominio';
import type { Perfil } from '@/modules/auth/perfis';
import { pode } from '@/modules/auth/permissoes';
import { AVISO_PLANILHA_RETIRADA } from '@/modules/devolucoes/correcoes-permitidas';
import { ROTULO_DESTINO, ROTULO_MOTIVO, type DestinoItem, type MotivoItem } from '@/modules/devolucoes/dominio';
import type { ItemRetiradaVista } from '@/modules/retiradas/consultas';
import { MOTIVOS_PROBLEMA_RETIRADA, TAMANHO_OBSERVACAO, type SituacaoRetirada } from '@/modules/retiradas/dominio';
import type { EstadoCorrigirRetirada } from './acoes';

type Acao = (anterior: EstadoCorrigirRetirada, dados: FormData) => Promise<EstadoCorrigirRetirada>;

function atual(i: ItemRetiradaVista): string {
  if (!i.destino) return 'Agora: destino não decidido';
  return `Agora: ${ROTULO_DESTINO[i.destino]}${i.destino === 'PROBLEMA' && i.motivo ? ` · ${ROTULO_MOTIVO[i.motivo]}` : ''}`;
}

/**
 * (extra, E30) Troca o destino de um item (Estoque Bom ↔ Estoque Problema) com o passo de confirmação e o aviso da
 * planilha. Vem marcado o outro destino (é a troca); para só mudar o motivo ou a observação do Problema, escolha Problema
 * de novo.
 */
export function FormularioTrocarDestinoRetirada({ acao, item }: { acao: Acao; item: ItemRetiradaVista }) {
  const idErros = `erros-trocar-destino-${item.id}`;
  const idTitulo = `titulo-trocar-destino-${item.id}`;
  const [estado, aoEnviar, pendente] = useEnvioFormulario(acao, { erros: [] }, idErros);
  const [destino, setDestino] = useState<DestinoItem>(item.destino === 'BOM' ? 'PROBLEMA' : 'BOM');
  const [confirmando, setConfirmando] = useState(false);
  return (
    <form onSubmit={aoEnviar} aria-labelledby={idTitulo} className="flex flex-col gap-2 rounded-lg border border-borda p-3">
      <input type="hidden" name="item" value={item.id} />
      <p id={idTitulo} className="break-words text-sm font-semibold">
        {item.descricao} <span className="font-normal text-texto-2">({item.quantidade})</span>
      </p>
      <p className="text-sm text-texto-2 [overflow-wrap:anywhere]">{atual(item)}</p>
      <fieldset disabled={pendente} className="flex flex-col gap-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`novo-destino-${item.id}`} className={ROTULO}>
            Novo destino
          </label>
          <select
            id={`novo-destino-${item.id}`}
            name="destino"
            value={destino}
            onChange={(e) => {
              setDestino(e.target.value === 'PROBLEMA' ? 'PROBLEMA' : 'BOM');
              setConfirmando(false);
            }}
            className={CAMPO}
          >
            <option value="BOM">{ROTULO_DESTINO.BOM}</option>
            <option value="PROBLEMA">{ROTULO_DESTINO.PROBLEMA}</option>
          </select>
        </div>
        {destino === 'PROBLEMA' && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`novo-motivo-${item.id}`} className={ROTULO}>
              Motivo do Estoque Problema
            </label>
            <select
              id={`novo-motivo-${item.id}`}
              name="motivo"
              required
              defaultValue={item.destino === 'PROBLEMA' ? (item.motivo ?? '') : ''}
              className={CAMPO}
            >
              <option value="">Escolha o motivo</option>
              {MOTIVOS_PROBLEMA_RETIRADA.map((m: MotivoItem) => (
                <option key={m} value={m}>
                  {ROTULO_MOTIVO[m]}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`nova-observacao-${item.id}`} className={ROTULO}>
            Observação (opcional)
          </label>
          <textarea
            id={`nova-observacao-${item.id}`}
            name="observacao"
            defaultValue={item.observacao ?? ''}
            maxLength={TAMANHO_OBSERVACAO}
            rows={2}
            className={`${CAMPO} min-h-20 py-2`}
          />
        </div>
      </fieldset>
      <ListaErros erros={estado.erros} id={idErros} />
      {confirmando ? (
        <Pergunta
          texto={
            destino === 'BOM'
              ? `Tem certeza? O item passa para o Estoque Bom e entra na planilha Volta ao armazém, na data da conclusão da retirada. ${AVISO_PLANILHA_RETIRADA}`
              : `Tem certeza? O item passa para o Estoque Problema e sai da planilha Volta ao armazém: se já foi lançado no estoque, ajuste no AnyMarket e no ERP. Fica só marcado para os gestores, sem lote nem NF. (extra)`
          }
          confirmar="Sim, trocar o destino"
          enviando="Trocando…"
          pendente={pendente}
          voltar={() => setConfirmando(false)}
        />
      ) : (
        <button type="button" onClick={() => setConfirmando(true)} className={BOTAO_SECUNDARIO}>
          Trocar destino
        </button>
      )}
    </form>
  );
}

function SecaoTrocarDestino({ acao, itens }: { acao: Acao; itens: ItemRetiradaVista[] }) {
  return (
    <section aria-labelledby="titulo-trocar-destino" className="flex flex-col gap-2">
      <h3 id="titulo-trocar-destino" className="text-base font-bold">
        Trocar o destino de um item
      </h3>
      <p className="text-sm text-texto-2">Estoque Bom ou Estoque Problema. Ir para o Problema pede o motivo. O Problema da retirada não vai a lote nem a NF.</p>
      <ul className="flex flex-col gap-2">
        {itens.map((i) => (
          <li key={i.id}>
            {/* A chave refaz o estado (o novo destino vem do destino de agora) quando a troca volta à mesma URL. */}
            <FormularioTrocarDestinoRetirada key={`${i.id}|${i.destino}|${i.motivo}|${i.observacao}`} acao={acao} item={i} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * (extra, 14/12) O Gestor informa, troca ou tira o pedido da etiqueta amarela de um item em qualquer situação da retirada
 * (o Operador só na Aberta). Mesma validação do campo do Operador; o servidor confere. O histórico guarda quem mudou.
 */
export function FormularioPedidoDoItemRetirada({ acao, item }: { acao: Acao; item: ItemRetiradaVista }) {
  const idErros = `erros-pedido-item-${item.id}`;
  const idTitulo = `titulo-pedido-item-${item.id}`;
  const idCampo = `pedido-gestor-${item.id}`;
  const [estado, aoEnviar, pendente] = useEnvioFormulario(acao, { erros: [] }, idErros);
  const tirar = useRef<HTMLInputElement>(null);
  return (
    <form onSubmit={aoEnviar} aria-labelledby={idTitulo} className="flex flex-col gap-2 rounded-lg border border-borda p-3">
      <input type="hidden" name="item" value={item.id} />
      <input ref={tirar} type="hidden" name="tirar" defaultValue="0" />
      <p id={idTitulo} className="break-words text-sm font-semibold">
        <span className="sr-only">Pedido da etiqueta amarela: </span>
        {item.descricao} <span className="font-normal text-texto-2">({item.quantidade})</span>
      </p>
      <p className="text-sm text-texto-2 [overflow-wrap:anywhere]">
        {item.pedidoMl ? (
          <>
            Agora: pedido <span className="font-mono">{item.pedidoMl}</span>
          </>
        ) : (
          'Agora: sem pedido'
        )}
      </p>
      <fieldset disabled={pendente} className="flex flex-col gap-1.5">
        <label htmlFor={idCampo} className={ROTULO}>
          ID do pedido (etiqueta amarela)
        </label>
        <input
          id={idCampo}
          name="pedido"
          defaultValue={item.pedidoMl ?? ''}
          inputMode="numeric"
          autoComplete="off"
          spellCheck={false}
          aria-describedby={`${idCampo}-dica`}
          className={`${CAMPO} font-mono`}
        />
        <p id={`${idCampo}-dica`} className="text-[13px] text-texto-2">
          O número depois de “ID do pedido”, que começa com 2000. O QR code é o do triage e não serve.
        </p>
      </fieldset>
      <ListaErros erros={estado.erros} id={idErros} />
      <div className="flex flex-col gap-2 sm:flex-row">
        <button type="submit" disabled={pendente} onClick={() => {
            if (tirar.current) tirar.current.value = '0';
          }} className={BOTAO_SECUNDARIO}>
          {pendente ? 'Salvando…' : 'Salvar pedido'}
          <span className="sr-only"> do item {item.descricao}</span>
        </button>
        {item.pedidoMl && (
          <button type="submit" disabled={pendente} onClick={() => {
              if (tirar.current) tirar.current.value = '1';
            }} className={BOTAO_SECUNDARIO}>
            Tirar o pedido<span className="sr-only"> do item {item.descricao}</span>
          </button>
        )}
      </div>
    </form>
  );
}

function SecaoPedidoDosItens({ acao, itens }: { acao: Acao; itens: ItemRetiradaVista[] }) {
  return (
    <section aria-labelledby="titulo-pedido-dos-itens" className="flex flex-col gap-2">
      <h3 id="titulo-pedido-dos-itens" className="text-base font-bold">
        Pedido da etiqueta amarela dos itens (extra)
      </h3>
      <p className="text-sm text-texto-2">Com o pedido, o item mostra o que o cliente reclamou (o &quot;Motivo do cliente&quot;). Vale em qualquer situação da retirada.</p>
      <ul className="flex flex-col gap-2">
        {itens.map((i) => (
          <li key={i.id}>
            {/* A chave refaz o campo com o pedido de agora quando a mudança volta à mesma URL. */}
            <FormularioPedidoDoItemRetirada key={`${i.id}|${i.pedidoMl ?? ''}`} acao={acao} item={i} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** (extra, E35) O texto do "Reabrir" pelo fluxo: no fluxo 2 a decisão do Gestor e o "Guardei" são desfeitos. */
function textoDoReabrir(situacao: SituacaoRetirada, fluxoVersao: number): string {
  if (situacao === 'CONFERIDA' && fluxoVersao !== 2) return 'Volta para Aberta, para corrigir os itens e as quantidades. Depois, conclua a retirada de novo.';
  const desfaz = situacao === 'AGUARDANDO_ANALISE' ? 'O envio para o Gestor é desfeito' : 'O envio, a decisão do Gestor e o "Guardei" são desfeitos (a foto do guardado sai)';
  return `Volta para Aberta, para corrigir os itens, as quantidades e as fotos. ${desfaz}: depois, o Operador envia para o Gestor analisar de novo. (extra)`;
}

function FormularioReabrirRetirada({ acao, situacao, fluxoVersao }: { acao: Acao; situacao: SituacaoRetirada; fluxoVersao: number }) {
  const [estado, aoEnviar, pendente] = useEnvioFormulario(acao, { erros: [] }, 'erros-reabrir-retirada');
  return (
    <form onSubmit={aoEnviar} aria-labelledby="titulo-reabrir-retirada" className="flex flex-col gap-2">
      <h3 id="titulo-reabrir-retirada" className="text-base font-bold">
        Reabrir
      </h3>
      <p className="text-sm text-texto-2">{textoDoReabrir(situacao, fluxoVersao)}</p>
      {situacao === 'CONFERIDA' && <p className="text-sm font-semibold text-atencao">{AVISO_PLANILHA_RETIRADA}</p>}
      <ListaErros erros={estado.erros} id="erros-reabrir-retirada" />
      <button type="submit" disabled={pendente} className={BOTAO_SECUNDARIO}>
        {pendente ? 'Reabrindo…' : 'Reabrir a retirada'}
      </button>
    </form>
  );
}

/** (extra, 11/12) O que o "Mudar de empresa" mostra: a empresa de hoje e as que recebem registro (ativas, fora do balde). */
export type DadosMudarEmpresaRetirada = {
  atual: string | null;
  opcoes: { id: string; nome: string }[];
};

/**
 * (extra, 11/12) "Mudar de empresa", como o da devolução (`FormularioMudarEmpresa`): a retirada, os itens, as fotos e a
 * conversa passam para a empresa escolhida. Pede o motivo (vai para o histórico). Sem outra empresa para escolher, não aparece.
 */
export function FormularioMudarEmpresaRetirada({ acao, dados, situacao }: { acao: Acao; dados: DadosMudarEmpresaRetirada; situacao: SituacaoRetirada }) {
  const [estado, aoEnviar, pendente] = useEnvioFormulario(acao, { erros: [] }, 'erros-mudar-empresa');
  const [escolhida, setEscolhida] = useState('');
  if (dados.opcoes.length === 0) return null;
  const nome = dados.opcoes.find((o) => o.id === escolhida)?.nome;
  return (
    <form onSubmit={aoEnviar} aria-labelledby="titulo-mudar-empresa" className="flex flex-col gap-2">
      <h3 id="titulo-mudar-empresa" className="text-base font-bold">
        Mudar de empresa (extra)
      </h3>
      <p className="text-sm text-texto-2">
        Hoje: <strong>{dados.atual ?? 'A classificar'}</strong>. Os itens, as fotos e a conversa da retirada vão junto
        {situacao === 'CONFERIDA' ? ', e os itens passam para a planilha Volta ao armazém da nova empresa' : ''}. As devoluções que chegaram pela etiqueta
        amarela nesta retirada não mudam.
      </p>
      <label htmlFor="mudar-empresa-destino" className={ROTULO}>
        Nova empresa
      </label>
      <select id="mudar-empresa-destino" name="empresaId" required value={escolhida} onChange={(e) => setEscolhida(e.target.value)} className={CAMPO}>
        <option value="">Escolha…</option>
        {dados.opcoes.map((o) => (
          <option key={o.id} value={o.id}>
            {o.nome}
          </option>
        ))}
      </select>
      <label htmlFor="mudar-empresa-motivo" className={ROTULO}>
        Motivo
      </label>
      <textarea id="mudar-empresa-motivo" name="motivo" required minLength={3} maxLength={500} rows={2} className={CAMPO} />
      <ListaErros erros={estado.erros} id="erros-mudar-empresa" />
      <button type="submit" disabled={pendente || !escolhida} className={BOTAO_SECUNDARIO}>
        {pendente ? 'Mudando…' : nome ? `Mudar para ${nome}` : 'Mudar de empresa'}
      </button>
    </form>
  );
}

/**
 * Corrigir (Gestor) (extra, emenda E29, itens 7 e 8) na Retirada do Full: "Reabrir" (a Conferida e, (extra, E35) no fluxo 2,
 * também Aguardando análise e Aguardando guardar), (extra, 11/12) "Mudar de empresa" (em qualquer situação) e "Apagar", com o
 * passo de confirmação da E24; (extra, 14/12) no fluxo 2, o pedido da etiqueta amarela de cada item. Só o Gestor; as ações do servidor exigem `administrar`.
 */
export function CorrigirRetirada({
  codigo,
  situacao,
  perfil,
  itens,
  acoes,
  empresas,
  fluxoVersao = 1,
}: {
  codigo: string;
  situacao: SituacaoRetirada;
  /** (extra, E35) 1 = fluxo antigo, 2 = o mesmo processo da devolução (muda o texto do "Reabrir"). */
  fluxoVersao?: number;
  perfil: Perfil;
  /** (extra, E30) Os itens, para trocar o destino. */
  itens: ItemRetiradaVista[];
  /** (extra, 11/12) `mudarEmpresa` com `empresas`: o "Mudar de empresa". */
  acoes: { reabrir: Acao; apagar: Acao; trocarDestino: Acao; mudarEmpresa?: Acao; /** (extra, 14/12) Só no fluxo 2. */ pedido?: Acao };
  empresas?: DadosMudarEmpresaRetirada;
}) {
  if (!pode(perfil, 'administrar')) return null;
  return (
    <details id="corrigir" className={`${CARTAO} group`}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 text-base font-bold [&::-webkit-details-marker]:hidden">
        Corrigir (Gestor) (extra)
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          className="size-5 shrink-0 text-texto-2 transition-transform group-open:rotate-180"
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </summary>
      <div className="mt-3 flex flex-col gap-4 [&>*+*]:border-t [&>*+*]:border-borda [&>*+*]:pt-4">
        <p className="text-sm text-texto-2">Cada correção fica no histórico, com quem, quando e o valor de antes e de depois.</p>
        {situacao === 'CONFERIDA' && itens.length > 0 && <SecaoTrocarDestino acao={acoes.trocarDestino} itens={itens} />}
        {acoes.pedido && fluxoVersao === 2 && itens.length > 0 && <SecaoPedidoDosItens acao={acoes.pedido} itens={itens} />}
        {situacao !== 'ABERTA' && <FormularioReabrirRetirada acao={acoes.reabrir} situacao={situacao} fluxoVersao={fluxoVersao} />}
        {acoes.mudarEmpresa && empresas && <FormularioMudarEmpresaRetirada acao={acoes.mudarEmpresa} dados={empresas} situacao={situacao} />}
        <FormularioConfirmado
          acao={acoes.apagar}
          id="apagar-retirada"
          titulo="Apagar"
          descricao={`A retirada fica ${PRAZO_APAGADAS_DIAS} dias em Apagadas, de onde o Gestor a restaura. As devoluções que chegaram pela etiqueta amarela nesta retirada não mudam: se precisar, use "Desfazer a chegada" nelas.`}
          botao="Apagar retirada"
          pergunta={`Tem certeza? A ${codigo} sai da lista de Retiradas do Full e da planilha Volta ao armazém e vai para Apagadas.`}
          confirmar="Sim, apagar retirada"
          enviando="Apagando…"
        />
      </div>
    </details>
  );
}
