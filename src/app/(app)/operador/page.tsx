import type { Metadata } from 'next';
import Link from 'next/link';
import { AtualizarSozinho } from '@/components/operador/AtualizarSozinho';
import { ANCORA, SecaoAgora, SecaoConversas, SecaoDecidir, SecaoEsperando, SecaoFeito, SecaoHoje } from '@/components/operador/SecoesOperador';
import { Paginacao } from '@/components/Paginacao';
import { BOTAO_SECUNDARIO, CAMPO, ROTULO } from '@/components/estilos';
import { obterDb } from '@/db';
import { lerPagina, primeiroValor, type ParametrosBusca } from '@/lib/parametros';
import { filaDeAnalise } from '@/modules/analise/consultas';
import { filaDeAnaliseRetiradas } from '@/modules/analise/consultas-retiradas';
import { juntarFilasDeAnalise, type CartaoFilaAnalise } from '@/modules/analise/juntar-filas';
import { exigirOuBancada } from '@/modules/auth/servidor';
import { caixaDeEntrada } from '@/modules/chat/caixa';
import { empresasEAtiva, obterEscopo } from '@/modules/empresas/escopo-servidor';
import { emAndamento, feitoNoPeriodo, numerosDoDia, operadoresRecentes } from '@/modules/operador/consultas';
import { intervaloDoPeriodo, lerPeriodo, type Periodo } from '@/modules/operador/dominio';

export const metadata: Metadata = { title: 'Operador · Gestão de Devoluções' };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POR_PAGINA_FEITO = 30;
const CONVERSAS_NA_TELA = 10;
const PERIODOS: { valor: Periodo; rotulo: string }[] = [
  { valor: 'hoje', rotulo: 'Hoje' },
  { valor: '7d', rotulo: '7 dias' },
  { valor: '30d', rotulo: '30 dias' },
];

/**
 * (extra) Aba Operador, só do Gestor (pedido do Nathan: "uma aba … operador e lá eu consigo ver os processos todos, tudo que ele
 * está fazendo em tempo real, tudo que já foi feito, decisões que eu tenho que tomar"). Junta numa tela o que estava espalhado
 * (Análise, Fluxo, Histórico, Conversas), reaproveitando as consultas que já existem, e se atualiza sozinha a cada 20 s.
 * O Operador vai para a Bancada e o Fiscal recebe 404 (`exigirOuBancada('analisar_devolucoes')`).
 */
export default async function PaginaOperador({ searchParams }: { searchParams: Promise<ParametrosBusca> }) {
  const usuario = await exigirOuBancada('analisar_devolucoes');
  const p = await searchParams;
  const pedida = primeiroValor(p.empresa);
  const empresa = UUID.test(pedida) ? pedida : null;
  const db = obterDb();
  const escopo = await obterEscopo(usuario, empresa);
  const { permitidas } = await empresasEAtiva(usuario, empresa);
  const pedidoOperador = primeiroValor(p.operador);
  const operadorId = UUID.test(pedidoOperador) ? pedidoOperador : null;
  const periodo = lerPeriodo(primeiroValor(p.periodo));
  const pagina = lerPagina(p);
  const agora = new Date();
  const { de, ate } = intervaloDoPeriodo(periodo, agora);

  const [devolucoes, retiradas, andamento, feito, numeros, operadores, conversas] = await Promise.all([
    filaDeAnalise(db, escopo, {}, agora),
    filaDeAnaliseRetiradas(db, escopo, agora),
    emAndamento(db, escopo),
    feitoNoPeriodo(db, escopo, { de, ate, operadorId, pagina }),
    numerosDoDia(db, escopo, agora),
    operadoresRecentes(db, escopo, agora),
    caixaDeEntrada(db, escopo, { aba: 'ABERTAS', pagina: 1 }),
  ]);
  const fila = juntarFilasDeAnalise(devolucoes, retiradas);

  // (extra) O filtro de operador: na fila de análise por quem enviou; em Agora por quem está fazendo (a sem dono some).
  const doOperador = (c: CartaoFilaAnalise) => !operadorId || c.enviadaPorId === operadorId;
  const paraDecidir = fila.paraDecidir.filter(doOperador);
  const revisar = fila.revisar.filter(doOperador);
  const esperando = fila.aguardandoGuardar.filter(doOperador);
  const agoraItens = operadorId ? andamento.filter((i) => i.operadorId === operadorId) : andamento;
  const hoje = operadorId ? numeros.filter((n) => n.operadorId === operadorId) : numeros;
  // (extra) Um operador escolhido que não aparece na lista (sem trabalho em 30 dias) continua escolhido no filtro.
  const opcoes = operadorId && !operadores.some((o) => o.id === operadorId) ? [...operadores, { id: operadorId, nome: 'Operador escolhido' }] : operadores;

  const base = {
    empresa: escopo.empresaId,
    ...(operadorId ? { operador: operadorId } : {}),
    ...(periodo !== 'hoje' ? { periodo } : {}),
  };
  const hrefFeito = (n: number) => `/operador?${new URLSearchParams({ ...base, pagina: String(n) }).toString()}#${ANCORA.feito}`;
  const hrefDecidir = (codigo: string) => `/fluxo/analise?${new URLSearchParams({ codigo, empresa: escopo.empresaId }).toString()}`;
  const hrefConversa = (codigo: string) => `/fluxo/mensagens?${new URLSearchParams({ conversa: codigo, empresa: escopo.empresaId }).toString()}`;

  const atalhos = [
    { ancora: ANCORA.decidir, rotulo: `Decidir (${paraDecidir.length + revisar.length})` },
    { ancora: ANCORA.agora, rotulo: `Agora (${agoraItens.length})` },
    { ancora: ANCORA.esperando, rotulo: `Esperando (${esperando.length})` },
    { ancora: ANCORA.feito, rotulo: 'Feito' },
    { ancora: ANCORA.conversas, rotulo: `Conversas (${conversas.total})` },
  ];

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-bold">Operador</h1>
        <AtualizarSozinho geradoEm={agora.toISOString()} />
      </div>

      <form method="get" action="/operador" className="grid grid-cols-2 gap-3 rounded-xl border border-borda bg-superficie p-3 sm:grid-cols-4 sm:items-end">
        {permitidas.length > 1 ? (
          <div className="col-span-2 flex flex-col gap-1 sm:col-span-1">
            <label htmlFor="op-empresa" className={ROTULO}>
              Empresa
            </label>
            <select id="op-empresa" name="empresa" defaultValue={escopo.empresaId} className={CAMPO}>
              {permitidas.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.nome}
                </option>
              ))}
            </select>
          </div>
        ) : (
          <input type="hidden" name="empresa" value={escopo.empresaId} />
        )}
        <div className="flex flex-col gap-1">
          <label htmlFor="op-operador" className={ROTULO}>
            Operador
          </label>
          <select id="op-operador" name="operador" defaultValue={operadorId ?? ''} className={CAMPO}>
            <option value="">Todos</option>
            {opcoes.map((o) => (
              <option key={o.id} value={o.id}>
                {o.nome}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="op-periodo" className={ROTULO}>
            Feito em
          </label>
          <select id="op-periodo" name="periodo" defaultValue={periodo} className={CAMPO}>
            {PERIODOS.map((x) => (
              <option key={x.valor} value={x.valor}>
                {x.rotulo}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className={`${BOTAO_SECUNDARIO} col-span-2 sm:col-span-1`}>
          Filtrar
        </button>
      </form>

      <SecaoHoje numeros={hoje} />

      <nav aria-label="Seções desta tela" className="flex flex-wrap gap-2">
        {atalhos.map((a) => (
          <Link key={a.ancora} href={`#${a.ancora}`} className="inline-flex min-h-11 items-center rounded-full border border-borda bg-superficie px-4 text-sm font-semibold text-destaque hover:bg-fundo">
            {a.rotulo}
          </Link>
        ))}
      </nav>

      <SecaoDecidir paraDecidir={paraDecidir} revisar={revisar} agora={agora} hrefDecidir={hrefDecidir} />
      <SecaoAgora itens={agoraItens} agora={agora} />
      <SecaoEsperando cartoes={esperando} agora={agora} />
      <SecaoFeito
        linhas={feito.linhas}
        paginacao={<Paginacao pagina={pagina} total={feito.total} porPagina={POR_PAGINA_FEITO} hrefDaPagina={hrefFeito} />}
      />
      <SecaoConversas linhas={conversas.linhas.slice(0, CONVERSAS_NA_TELA)} hrefConversa={hrefConversa} />
    </div>
  );
}
