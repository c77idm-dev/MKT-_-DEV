'use client';

import Link from 'next/link';
import { BOTAO_PRIMARIO, BOTAO_SECUNDARIO, LINK_VOLTAR, VAZIO } from '@/components/estilos';
import { FotoProduto } from '@/components/FotoProduto';
import { Selo } from '@/components/Selo';
import { formatarDataHora } from '@/lib/formatar';
import { ehCartaoRetirada } from '@/modules/bancada/cartao-retirada';
import type { CartaoFila, CartaoParaGuardar, CartaoRetiradaFila, DecisaoRetiradaFila, FilaBancada as Fila } from '@/modules/bancada/fila';
import { ROTULO_DESTINO_PACOTE, type DestinoDoPacote } from '@/modules/conferencia/regras-v2';
import { LIMITE_FOTOS_V2 } from '@/modules/midia/dominio';
import type { TomSelo } from '@/modules/devolucoes/selos';
import { BotaoConferir } from '../fluxo/conferencia/BotaoConferir';

const BASE_ITEM = 'flex flex-col gap-2 rounded-xl p-3';
const ITEM = `${BASE_ITEM} border border-borda bg-superficie`;
/** (extra, E34) Cartão com a correção pedida pelo Gestor. */
const ITEM_ATENCAO = `${BASE_ITEM} border-2 border-atencao bg-superficie`;
/** (extra, E34, R11-b) Passou do dia da decisão sem guardar: vermelho. */
const ITEM_VENCIDO = `${BASE_ITEM} border-2 border-erro bg-erro-suave`;
const BOTAO_FILA = `${BOTAO_PRIMARIO} min-h-12 w-full`;

/** (extra, E34) A cor da decisão do Gestor no cartão "Para guardar" (rótulos "Estoque Bom" / "Estoque Problema"). */
const TOM_DESTINO: Record<DestinoDoPacote, TomSelo> = { BOM: 'bom', PROBLEMA: 'erro', MISTA: 'atencao', AUSENTE: 'neutro' };

/** (extra, E35) A decisão do Gestor na retirada inteira. */
const ROTULO_DECISAO_RETIRADA: Record<DecisaoRetiradaFila, string> = { BOM: 'Estoque Bom', PROBLEMA: 'Estoque Problema', MISTA: 'Mista (Bom e Problema)' };
const TOM_DECISAO_RETIRADA: Record<DecisaoRetiradaFila, TomSelo> = { BOM: 'bom', PROBLEMA: 'erro', MISTA: 'atencao' };

/**
 * (extra, E35, D12) A retirada do Full nas seções "Aguardando o Gestor" e "Para guardar": o selo "Retirada do Full", o código
 * RF (link para a retirada), "N itens", a decisão e o vermelho de quem passou do dia.
 */
function Retirada({ r }: { r: CartaoRetiradaFila }) {
  const paraGuardar = r.decisao !== null;
  const quando = paraGuardar ? r.analisadaEm : r.enviadaEm;
  const linha = quando ? `${paraGuardar ? 'Decidida' : 'Enviada'} em ${formatarDataHora(quando)}` : null;
  const href = `/fluxo/retiradas-full/${r.codigo}`;
  return (
    <li className={r.vencida ? ITEM_VENCIDO : ITEM} data-vencida={r.vencida ? 'sim' : undefined} data-retirada={r.codigo}>
      <div className="flex min-w-0 flex-col">
        <span className="w-fit">
          <Selo texto="Retirada do Full" tom="destaque" />
        </span>
        <Link href={href} className="inline-flex min-h-11 items-center self-start font-mono font-semibold text-destaque underline">
          {r.codigo}
        </Link>
        <span className="text-sm">{`${r.itens} ${r.itens === 1 ? 'item' : 'itens'}`}</span>
        <span className="break-all text-xs text-texto-2">
          Etiqueta: <span className="font-mono">{r.codigoEtiqueta}</span>
        </span>
        {linha && <span className="text-xs text-texto-2">{linha}</span>}
      </div>
      {r.decisao && (
        <span className="flex flex-wrap items-center gap-1.5">
          <Selo texto={ROTULO_DECISAO_RETIRADA[r.decisao]} tom={TOM_DECISAO_RETIRADA[r.decisao]} />
          {r.vencida && <Selo texto="Guardar hoje: passou do dia da decisão" tom="erro" />}
          {r.editada && <Selo texto="Editada: aguarde o Gestor" tom="atencao" />}
        </span>
      )}
      {r.observacao && <p className="break-words text-sm text-texto-2">{`Obs. do Gestor: ${r.observacao}`}</p>}
      {paraGuardar && (
        <Link href={href} className={BOTAO_FILA}>
          Guardar <span className="sr-only">{r.codigo}</span>
        </Link>
      )}
      <Link href={href} className={`${BOTAO_SECUNDARIO} min-h-12 w-full`}>
        Ver e refazer fotos <span className="sr-only">{r.codigo}</span>
      </Link>
    </li>
  );
}

/** O código (link para o detalhe, só leitura), a foto e o produto, quando chegou e os selos (urgente do ML, prazo…). */
function Devolucao({ d, extra, linha }: { d: CartaoFila; extra?: string; linha?: string }) {
  return (
    <>
      <div className="flex w-0 min-w-full items-center gap-2.5">
        <FotoProduto url={d.foto} descricao={d.titulo} />
        <div className="flex min-w-0 flex-1 flex-col">
          <Link href={`/fluxo/devolucoes/${d.codigo}`} className="inline-flex min-h-11 items-center self-start font-mono font-semibold text-destaque underline">
            {d.codigo}
          </Link>
          <span className="break-words text-sm">{d.titulo}</span>
          {linha ? (
            <span className="text-xs text-texto-2">{linha}</span>
          ) : (
            d.chegouEm && <span className="text-xs text-texto-2">Chegou em {formatarDataHora(d.chegouEm)}</span>
          )}
        </div>
      </div>
      {(extra || d.selos.length > 0) && (
        <span className="flex flex-wrap gap-1.5">
          {extra && <Selo texto={extra} tom="destaque" />}
          {d.selos.map((s) => (
            <Selo key={s.texto} texto={s.texto} tom={s.tom} />
          ))}
        </span>
      )}
    </>
  );
}

/** (extra, E34) A conferência do fluxo novo: fotos tiradas e, se o Gestor pediu correção, o motivo. */
function Continuar({ d }: { d: CartaoFila }) {
  const conferenciaV2 = d.fotosV2 !== undefined;
  return (
    <li className={d.correcaoPedida ? ITEM_ATENCAO : ITEM}>
      <Devolucao d={d} extra={d.semDono ? 'Correção pedida pelo Gestor' : 'Em conferência com você'} />
      {conferenciaV2 && <p className="text-sm font-semibold text-texto-2">{`Fotos: ${d.fotosV2} de ${LIMITE_FOTOS_V2}`}</p>}
      {d.correcaoPedida && (
        <p role="note" className="rounded-lg bg-atencao-suave px-3 py-2 text-sm text-atencao">
          <span className="font-semibold">O Gestor pediu: </span>
          {d.correcaoPedida}
        </p>
      )}
      {d.semDono ? (
        <BotaoConferir codigo={d.codigo} className={BOTAO_FILA}>
          Corrigir <span className="sr-only">{d.codigo}</span>
        </BotaoConferir>
      ) : (
        <Link href={`/fluxo/devolucoes/${d.codigo}/conferencia`} className={BOTAO_FILA}>
          Continuar <span className="sr-only">{d.codigo}</span>
        </Link>
      )}
    </li>
  );
}

/** (extra, E34) Decidida: a decisão do Gestor, o vermelho de quem passou do dia (R11-b) e o "Guardar". */
function ParaGuardar({ d }: { d: CartaoParaGuardar }) {
  const linha = d.analisadaEm ? `Decidida em ${formatarDataHora(d.analisadaEm)}` : undefined;
  return (
    <li className={d.vencida ? ITEM_VENCIDO : ITEM} data-vencida={d.vencida ? 'sim' : undefined}>
      <Devolucao d={d} linha={linha} />
      <span className="flex flex-wrap items-center gap-1.5">
        <Selo texto={ROTULO_DESTINO_PACOTE[d.destino]} tom={TOM_DESTINO[d.destino]} />
        {d.vencida && <Selo texto="Guardar hoje: passou do dia da decisão" tom="erro" />}
        {d.editada && <Selo texto="Editada: aguarde o Gestor" tom="atencao" />}
      </span>
      {d.observacao && <p className="break-words text-sm text-texto-2">{`Obs. do Gestor: ${d.observacao}`}</p>}
      <Link href={`/fluxo/devolucoes/${d.codigo}/conferencia`} className={BOTAO_FILA}>
        Guardar <span className="sr-only">{d.codigo}</span>
      </Link>
    </li>
  );
}

/**
 * (E29) A fila embaixo do "Chegou um pacote", na Bancada do Operador:
 * - "Esperando conferência (N)": primeiro as conferências da pessoa ("Continuar"; no fluxo novo, as fotos tiradas e a
 *   correção pedida pelo Gestor), depois as que esperam, na ordem da etapa 2 (urgentes do ML primeiro), cada uma com
 *   "Conferir". A não identificada espera o Gestor;
 * - (extra, E34) "Aguardando o Gestor (N)": enviadas para análise; o Operador ainda pode editar;
 * - (extra, E34) "Para guardar (N)": decididas; o cartão vermelho passou do dia da decisão;
 * - "Retirada do Full aberta": cada uma com "Continuar" (extra, E35: com a correção pedida pelo Gestor).
 * (extra, E35, D12) A retirada do Full do fluxo novo entra em "Aguardando o Gestor" e "Para guardar" com o selo próprio.
 * Cada lista vazia tem um texto curto.
 */
export function FilaBancada({ fila }: { fila: Fila }) {
  const tituloEsperando = `Esperando conferência (${fila.totalEsperando})`;
  const nada = fila.continuar.length === 0 && fila.esperando.length === 0;
  return (
    // (extra, 08/12) Em tela larga (xl), as quatro listas em duas colunas.
    <div className="flex flex-col gap-6 xl:grid xl:grid-cols-2 xl:items-start xl:gap-x-6">
      <section aria-labelledby="titulo-esperando" className="flex flex-col gap-2">
        <h2 id="titulo-esperando" className="text-base font-bold">
          {tituloEsperando}
        </h2>
        {fila.esperando.length < fila.totalEsperando && (
          <p className="text-[13px] text-texto-2">{`Mostrando ${fila.esperando.length} de ${fila.totalEsperando}, na ordem da conferência.`}</p>
        )}
        {nada ? (
          <p className={VAZIO}>Nenhuma devolução esperando conferência.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {fila.continuar.map((d) => (
              <Continuar key={d.id} d={d} />
            ))}
            {fila.esperando.map((d) => (
              <li key={d.id} className={ITEM}>
                <Devolucao d={d} />
                {d.naoIdentificada ? (
                  <p className="text-sm text-texto-2">O Gestor liga ao pedido antes da conferência.</p>
                ) : (
                  <BotaoConferir codigo={d.codigo} className={BOTAO_FILA}>
                    Conferir <span className="sr-only">{d.codigo}</span>
                  </BotaoConferir>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="titulo-aguardando-gestor" className="flex flex-col gap-2">
        <h2 id="titulo-aguardando-gestor" className="text-base font-bold">
          {`Aguardando o Gestor (${fila.aguardandoGestor.length})`}
        </h2>
        {fila.aguardandoGestor.length === 0 ? (
          <p className={VAZIO}>Nada esperando a decisão do Gestor.</p>
        ) : (
          <>
            <ul className="flex flex-col gap-2">
              {fila.aguardandoGestor.map((d) =>
                ehCartaoRetirada(d) ? (
                  <Retirada key={d.id} r={d} />
                ) : (
                <li key={d.id} className={ITEM}>
                  <Devolucao d={d} linha={d.enviadaEm ? `Enviada em ${formatarDataHora(d.enviadaEm)}` : undefined} />
                  <Link href={`/fluxo/devolucoes/${d.codigo}/conferencia`} className={`${BOTAO_SECUNDARIO} min-h-12 w-full`}>
                    Ver e editar <span className="sr-only">{d.codigo}</span>
                  </Link>
                </li>
                ),
              )}
            </ul>
            <p className="text-[13px] text-texto-2">Ainda dá para editar as fotos e os dados enquanto o Gestor não decidiu (na Retirada do Full, só as fotos).</p>
          </>
        )}
      </section>

      <section aria-labelledby="titulo-para-guardar" className="flex flex-col gap-2">
        <h2 id="titulo-para-guardar" className="text-base font-bold">
          {`Para guardar (${fila.paraGuardar.length})`}
        </h2>
        {fila.paraGuardar.length === 0 ? (
          <p className={VAZIO}>Nada para guardar.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {fila.paraGuardar.map((d) => (ehCartaoRetirada(d) ? <Retirada key={d.id} r={d} /> : <ParaGuardar key={d.id} d={d} />))}
          </ul>
        )}
      </section>

      <section aria-labelledby="titulo-retiradas" className="flex flex-col gap-2">
        <h2 id="titulo-retiradas" className="text-base font-bold">
          Retirada do Full aberta
        </h2>
        {fila.retiradas.length === 0 ? (
          <p className={VAZIO}>Nenhuma retirada do Full aberta.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {fila.retiradas.map((r) => (
              <li key={r.id} className={r.correcaoPedida ? ITEM_ATENCAO : ITEM}>
                <span className="font-mono font-semibold">{r.codigo}</span>
                <span className="break-all text-sm">
                  Etiqueta: <span className="font-mono">{r.codigoEtiqueta}</span>
                </span>
                <span className="text-xs text-texto-2">Aberta em {formatarDataHora(r.abertaEm)}</span>
                {r.correcaoPedida && (
                  <p role="note" className="rounded-lg bg-atencao-suave px-3 py-2 text-sm text-atencao">
                    <span className="font-semibold">O Gestor pediu: </span>
                    {r.correcaoPedida}
                  </p>
                )}
                <Link href={`/fluxo/retiradas-full/${r.codigo}`} className={`${BOTAO_SECUNDARIO} min-h-12 w-full`}>
                  Continuar <span className="sr-only">{r.codigo}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <Link href="/fluxo/retiradas-full" className={`${LINK_VOLTAR} self-start`}>
          Ver retiradas do Full
        </Link>
      </section>
    </div>
  );
}
