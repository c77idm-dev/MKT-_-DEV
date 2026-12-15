import Link from 'next/link';
import type { ReactNode } from 'react';
import { SELO_RETIRADA } from '@/components/analise/FilaAnalise';
import { BotaoDossie } from '@/components/dossie/BotaoDossie';
import { BOTAO_PRIMARIO, BOTAO_SECUNDARIO, CARTAO, VAZIO } from '@/components/estilos';
import { Selo } from '@/components/Selo';
import { formatarDataHora } from '@/lib/formatar';
import { ROTULO_RESUMO_DECISAO, textoDoTempo } from '@/modules/analise/dominio';
import type { CartaoFilaAnalise } from '@/modules/analise/juntar-filas';
import type { LinhaCaixa } from '@/modules/chat/caixa';
import { podeGerarDossie } from '@/modules/dossie/dominio';
import { SELO_URGENTE } from '@/modules/mercado-livre/dominio';
import type { ItemAgora, LinhaFeito } from '@/modules/operador/consultas';
import type { NumerosOperador } from '@/modules/operador/dominio';

/**
 * (extra) Os cartões das seções da aba Operador (/operador, só Gestor). Componentes de servidor, sem consultas: a página
 * busca tudo e passa pronto. Um cartão por linha, em lista, igual no celular e no computador (cabe em 390 px).
 */

/** (extra) Âncoras das seções, usadas também pelos atalhos do topo. */
export const ANCORA = { hoje: 'hoje', decidir: 'decidir', agora: 'agora', esperando: 'esperando', feito: 'feito', conversas: 'conversas' } as const;

/** (extra) "há 5 min", "há 2 h 10 min", "há 3 dias"; sem data, "—". */
export function haQuanto(d: Date | null, agora: Date): string {
  if (!d) return '—';
  const ms = agora.getTime() - d.getTime();
  if (ms < 60_000) return 'há menos de 1 min';
  return `há ${textoDoTempo(ms)}`;
}

function linkDoDetalhe(tipo: 'DEVOLUCAO' | 'RETIRADA', codigo: string): string {
  return tipo === 'RETIRADA' ? `/fluxo/retiradas-full/${codigo}` : `/fluxo/devolucoes/${codigo}`;
}

/** (extra) Seção com o título (h2) que dá nome à região e a âncora para os atalhos. */
export function Secao({ id, titulo, children, extra }: { id: string; titulo: string; children: ReactNode; extra?: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`titulo-${id}`} className="flex scroll-mt-4 flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={`titulo-${id}`} className="text-lg font-bold">
          {titulo}
        </h2>
        {extra}
      </div>
      {children}
    </section>
  );
}

function Lista({ vazio, children, quantos, testId }: { vazio: string; children: ReactNode; quantos: number; testId?: string }) {
  if (quantos === 0) return <p className={VAZIO}>{vazio}</p>;
  return (
    <ul data-testid={testId} className="flex flex-col gap-2">
      {children}
    </ul>
  );
}

function Codigo({ tipo, codigo }: { tipo: 'DEVOLUCAO' | 'RETIRADA'; codigo: string }) {
  return (
    <span className="flex flex-wrap items-center gap-2">
      <Link href={linkDoDetalhe(tipo, codigo)} className="inline-flex min-h-11 items-center font-mono font-bold text-destaque">
        {codigo}
      </Link>
      {tipo === 'RETIRADA' && <Selo texto={SELO_RETIRADA} tom="destaque" />}
    </span>
  );
}

/** (extra) Hoje: uma linha por operador com enviadas, guardadas e o tempo médio da conferência. */
export function SecaoHoje({ numeros }: { numeros: NumerosOperador[] }) {
  return (
    <Secao id={ANCORA.hoje} titulo="Hoje">
      <Lista vazio="Ninguém trabalhou hoje ainda." quantos={numeros.length}>
        {numeros.map((n) => (
          <li key={n.operadorId} className={`${CARTAO} flex flex-col gap-2 p-3`}>
            <span className="font-semibold [overflow-wrap:anywhere]">{n.nome}</span>
            <dl className="grid grid-cols-3 gap-2 text-center">
              <div className="flex flex-col">
                <dt className="text-xs text-texto-2">Enviadas para análise</dt>
                <dd className="text-lg font-bold">{n.enviadas}</dd>
              </div>
              <div className="flex flex-col">
                <dt className="text-xs text-texto-2">Guardadas</dt>
                <dd className="text-lg font-bold">{n.guardadas}</dd>
              </div>
              <div className="flex flex-col">
                <dt className="text-xs text-texto-2">Conferência (média)</dt>
                <dd className="text-lg font-bold">{n.minutosMedioConferencia === null ? '—' : `${n.minutosMedioConferencia} min`}</dd>
              </div>
            </dl>
          </li>
        ))}
      </Lista>
    </Secao>
  );
}

function produtoDoCartao(c: CartaoFilaAnalise): string {
  return c.tipo === 'RETIRADA' ? `${c.itens} ${c.itens === 1 ? 'item' : 'itens'}` : (c.produto ?? '—');
}
function fotosDoCartao(c: CartaoFilaAnalise): string {
  return c.tipo === 'RETIRADA' ? `${c.fotosProntas}/${c.fotosEsperadas}` : `${c.fotosProntas}/12`;
}

/** (extra) Cartão da fila de análise: Decidir e Revisar levam ao painel; Esperando mostra a decisão e o "Atrasada". */
function CartaoAnaliseOperador({ c, agora, modo, hrefDecidir }: { c: CartaoFilaAnalise; agora: Date; modo: 'decidir' | 'revisar' | 'esperando'; hrefDecidir: string }) {
  const dossie = modo === 'decidir' && c.tipo === 'DEVOLUCAO' && podeGerarDossie({ status: c.status, conferidaEm: null, enviadaAnaliseEm: c.enviadaAnaliseEm });
  return (
    <li className={`${CARTAO} flex flex-col gap-1.5 p-3 ${modo === 'esperando' && c.guardaVencida ? 'border-erro' : ''}`}>
      <span className="flex flex-wrap items-center justify-between gap-2">
        <Codigo tipo={c.tipo} codigo={c.codigo} />
        <span className="flex flex-wrap gap-1">
          {modo === 'esperando' && c.guardaVencida && <Selo texto="Atrasada" tom="erro" />}
          {c.tipo === 'DEVOLUCAO' && c.urgenteML && <Selo texto={SELO_URGENTE} tom="erro" />}
          {modo !== 'decidir' && c.decisao && <Selo texto={ROTULO_RESUMO_DECISAO[c.decisao]} tom={c.decisao === 'BOM' ? 'bom' : c.decisao === 'PROBLEMA' ? 'erro' : 'atencao'} />}
        </span>
      </span>
      <span className="text-sm [overflow-wrap:anywhere]">
        {produtoDoCartao(c)} · {c.unidades} un. · {fotosDoCartao(c)} fotos
      </span>
      <span className="text-xs text-texto-2 [overflow-wrap:anywhere]">
        Enviada por {c.enviadaPorNome ?? '—'} {haQuanto(c.enviadaAnaliseEm, agora)}
        {modo !== 'decidir' && ` · decidida ${c.analisadaPorNome ? `por ${c.analisadaPorNome} ` : ''}${haQuanto(c.analisadaEm, agora)}`}
      </span>
      {modo !== 'esperando' && (
        <div className="flex flex-col gap-2 pt-1 md:flex-row md:items-start">
          <Link href={hrefDecidir} className={`${modo === 'decidir' ? BOTAO_PRIMARIO : BOTAO_SECUNDARIO} w-full md:w-auto`}>
            {modo === 'decidir' ? 'Decidir' : 'Revisar'}
            <span className="sr-only"> {c.codigo}</span>
          </Link>
          {dossie && <BotaoDossie codigo={c.codigo} />}
        </div>
      )}
    </li>
  );
}

/** (extra) Decidir (o "Para decidir" da Análise) e, logo abaixo, Revisar (decididas que o operador editou depois). */
export function SecaoDecidir({
  paraDecidir,
  revisar,
  agora,
  hrefDecidir,
}: {
  paraDecidir: CartaoFilaAnalise[];
  revisar: CartaoFilaAnalise[];
  agora: Date;
  hrefDecidir: (codigo: string) => string;
}) {
  return (
    <Secao id={ANCORA.decidir} titulo="Decidir">
      <Lista vazio="Nada esperando a sua decisão." quantos={paraDecidir.length} testId="lista-para-decidir">
        {paraDecidir.map((c) => (
          <CartaoAnaliseOperador key={`${c.tipo}-${c.id}`} c={c} agora={agora} modo="decidir" hrefDecidir={hrefDecidir(c.codigo)} />
        ))}
      </Lista>
      <section aria-labelledby="titulo-revisar" className="flex flex-col gap-2 pt-2">
        <h3 id="titulo-revisar" className="text-base font-bold">
          Revisar
        </h3>
        <p className="text-xs text-texto-2">Decididas que o operador editou depois: mantenha ou mude a decisão.</p>
        <Lista vazio="Nada para revisar." quantos={revisar.length}>
          {revisar.map((c) => (
            <CartaoAnaliseOperador key={`${c.tipo}-${c.id}`} c={c} agora={agora} modo="revisar" hrefDecidir={hrefDecidir(c.codigo)} />
          ))}
        </Lista>
      </section>
    </Secao>
  );
}

/** (extra) Esperando o operador: decididas que falta guardar; "Atrasada" quando passou do dia da decisão. */
export function SecaoEsperando({ cartoes, agora }: { cartoes: CartaoFilaAnalise[]; agora: Date }) {
  return (
    <Secao id={ANCORA.esperando} titulo="Esperando o operador">
      <Lista vazio="Nada esperando o operador guardar." quantos={cartoes.length}>
        {cartoes.map((c) => (
          <CartaoAnaliseOperador key={`${c.tipo}-${c.id}`} c={c} agora={agora} modo="esperando" hrefDecidir="" />
        ))}
      </Lista>
    </Secao>
  );
}

/** (extra) Agora: conferências em andamento e retiradas abertas, com quem está fazendo e desde quando. */
export function SecaoAgora({ itens, agora }: { itens: ItemAgora[]; agora: Date }) {
  return (
    <Secao id={ANCORA.agora} titulo="Agora">
      <Lista vazio="Ninguém está conferindo agora." quantos={itens.length}>
        {itens.map((i) => (
          <li key={`${i.tipo}-${i.id}`} className={`${CARTAO} flex flex-col gap-1.5 p-3`}>
            <span className="flex flex-wrap items-center justify-between gap-2">
              <Codigo tipo={i.tipo} codigo={i.codigo} />
              {i.tipo === 'DEVOLUCAO' && i.correcaoPedida && <Selo texto="Devolvida para correção" tom="atencao" />}
            </span>
            <span className="text-sm [overflow-wrap:anywhere]">
              {i.tipo === 'DEVOLUCAO'
                ? `${i.produto ?? '—'} · ${i.bipadas}/${i.unidades} bipadas · ${i.fotos}/12 fotos`
                : `${i.itens} ${i.itens === 1 ? 'item' : 'itens'} · ${i.quantidade} un.`}
            </span>
            <span className="text-xs text-texto-2 [overflow-wrap:anywhere]">
              {i.operadorNome ?? 'Sem operador'} · começou {haQuanto(i.desde, agora)}
            </span>
          </li>
        ))}
      </Lista>
    </Secao>
  );
}

/** (extra) Feito: guardadas (ou conferidas no fluxo antigo) no período, mais recente primeiro; tocar abre o detalhe. */
export function SecaoFeito({ linhas, paginacao }: { linhas: LinhaFeito[]; paginacao: ReactNode }) {
  return (
    <Secao id={ANCORA.feito} titulo="Feito">
      <Lista vazio="Nada feito neste período." quantos={linhas.length}>
        {linhas.map((l) => (
          <li key={`${l.tipo}-${l.id}`}>
            <Link href={linkDoDetalhe(l.tipo, l.codigo)} className="flex min-h-11 flex-col gap-1 rounded-xl border border-borda bg-superficie p-3 hover:border-destaque">
              <span className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-bold">{l.codigo}</span>
                  {l.tipo === 'RETIRADA' && <Selo texto={SELO_RETIRADA} tom="destaque" />}
                </span>
                <span className="text-xs text-texto-2">{formatarDataHora(l.em)}</span>
              </span>
              <span className="text-sm">
                {l.bom} Bom · {l.problema} Problema
              </span>
              <span className="text-xs text-texto-2 [overflow-wrap:anywhere]">{l.operadorNome ?? '—'}</span>
            </Link>
          </li>
        ))}
      </Lista>
      {paginacao}
    </Secao>
  );
}

/** (extra) Conversas sem resposta: as abertas da caixa (o operador falou por último), até 10. */
export function SecaoConversas({ linhas, hrefConversa }: { linhas: LinhaCaixa[]; hrefConversa: (codigo: string) => string }) {
  return (
    <Secao id={ANCORA.conversas} titulo="Conversas sem resposta">
      <Lista vazio="Nenhuma conversa esperando você." quantos={linhas.length}>
        {linhas.map((l) => (
          <li key={l.codigo}>
            <Link href={hrefConversa(l.codigo)} className="flex min-h-11 flex-col gap-1 rounded-xl border border-borda bg-superficie p-3 hover:border-destaque">
              <span className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-bold">{l.codigo}</span>
                  {l.tipo === 'RETIRADA' && <Selo texto={SELO_RETIRADA} tom="destaque" />}
                </span>
                <span className="text-xs text-texto-2">{formatarDataHora(l.ultimaMensagemEm)}</span>
              </span>
              <span className="text-sm text-texto-2 [overflow-wrap:anywhere]">{l.trecho}</span>
            </Link>
          </li>
        ))}
      </Lista>
    </Secao>
  );
}
