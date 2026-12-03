'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { formatarDataIso } from '@/lib/formatar';
import {
  atalhoPeriodo,
  DIAS_DA_SEMANA,
  diasDoMes,
  escolherDia,
  hojeIso,
  mesVizinho,
  nomeDoMes,
  rotuloDia,
  somarDias,
  type AtalhoPeriodo,
  type MesAno,
  type Periodo,
} from '@/modules/planilha/calendario';
import { urlPlanilha, type ParametrosPlanilha } from '@/modules/planilha/parametros';
import { BOTAO_PRIMARIO, BOTAO_SECUNDARIO } from '../estilos';
import { Popover } from './Popover';

const ATALHOS: { id: AtalhoPeriodo; rotulo: string }[] = [
  { id: '7', rotulo: '7 dias' },
  { id: '30', rotulo: '30 dias' },
  { id: '90', rotulo: '90 dias' },
  { id: 'mes', rotulo: 'Este mês' },
];

const SETA = 'inline-flex size-11 items-center justify-center rounded-full border border-borda-campo bg-superficie hover:bg-fundo';
const INICIAL_DO_DIA: Record<string, string> = { dom: 'D', seg: 'S', ter: 'T', qua: 'Q', qui: 'Q', sex: 'S', sáb: 'S' };

/** O número do dia do mês vizinho que preenche a célula vazia (i, j) da grade; conta a partir do dia real mais próximo. */
function diaVizinho(semanas: (string | null)[][], i: number, j: number): number {
  if (i === 0) {
    const primeiro = semanas[0].findIndex((d) => d !== null);
    return Number(somarDias(semanas[0][primeiro] as string, -(primeiro - j)).slice(8));
  }
  const ultima = semanas[i].findLastIndex((d) => d !== null);
  return Number(somarDias(semanas[i][ultima] as string, j - ultima).slice(8));
}

function Calendario({ atual, fechar }: { atual: ParametrosPlanilha; fechar: () => void }) {
  const router = useRouter();
  const [hoje] = useState(() => hojeIso());
  const [selecao, setSelecao] = useState<Periodo>({
    de: atual.de,
    ate: atual.ate,
  });
  const [mes, setMes] = useState<MesAno>(() => {
    const base = atual.de ?? hojeIso();
    return { ano: Number(base.slice(0, 4)), mes: Number(base.slice(5, 7)) - 1 };
  });
  const focoPendente = useRef<string | null>(null);

  useEffect(() => {
    if (!focoPendente.current) return;
    document.getElementById(`dia-${focoPendente.current}`)?.focus();
    focoPendente.current = null;
  }, [mes]);

  function aplicar(periodo: Periodo) {
    fechar();
    router.push(
      urlPlanilha(atual, {
        de: periodo.de ?? null,
        ate: periodo.ate ?? periodo.de ?? null,
      }),
    );
  }

  function moverFoco(e: KeyboardEvent<HTMLButtonElement>, dia: string) {
    const passo = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (passo === undefined) return;
    e.preventDefault();
    const alvo = somarDias(dia, passo);
    if (alvo.slice(0, 7) !== dia.slice(0, 7)) {
      focoPendente.current = alvo;
      setMes({
        ano: Number(alvo.slice(0, 4)),
        mes: Number(alvo.slice(5, 7)) - 1,
      });
    } else {
      document.getElementById(`dia-${alvo}`)?.focus();
    }
  }

  const semanas = diasDoMes(mes.ano, mes.mes);
  const { de, ate } = selecao;

  return (
    <div className="flex w-[19rem] flex-col gap-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Atalhos de período">
        {ATALHOS.map((a) => (
          <button
            key={a.id}
            type="button"
            onClick={() => aplicar(atalhoPeriodo(a.id, hoje))}
            className={`${BOTAO_SECUNDARIO} !min-h-11 !px-3 !text-sm`}
          >
            {a.rotulo}
          </button>
        ))}
      </div>
      <div className="flex items-center justify-between gap-2">
        <button type="button" aria-label="Mês anterior" onClick={() => setMes((m) => mesVizinho(m, -1))} className={SETA}>
          <span aria-hidden="true">‹</span>
        </button>
        <p aria-live="polite" className="text-sm font-bold first-letter:uppercase">
          {nomeDoMes(mes)}
        </p>
        <button type="button" aria-label="Próximo mês" onClick={() => setMes((m) => mesVizinho(m, 1))} className={SETA}>
          <span aria-hidden="true">›</span>
        </button>
      </div>
      <table aria-label={`Calendário de ${nomeDoMes(mes)}`} className="w-full border-collapse text-center text-sm">
        <thead>
          <tr>
            {DIAS_DA_SEMANA.map((d) => (
              <th key={d} scope="col" aria-label={d} className="pb-1 text-xs font-semibold uppercase text-texto-2">
                {INICIAL_DO_DIA[d]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {semanas.map((semana, i) => (
            <tr key={i}>
              {semana.map((dia, j) => {
                if (!dia) {
                  // Dia do mês vizinho: só preenche a grade, apagado (não escolhe nada; use as setas do mês).
                  const vizinho = diaVizinho(semanas, i, j);
                  return (
                    <td key={j} aria-hidden="true" className="text-texto-2/50">
                      <span className="flex size-10 items-center justify-center text-sm">{vizinho}</span>
                    </td>
                  );
                }
                const ponta = dia === de || dia === ate;
                const dentro = de && ate && dia > de && dia < ate;
                return (
                  <td key={j} className={dentro ? 'bg-destaque-suave' : ''}>
                    <button
                      type="button"
                      id={`dia-${dia}`}
                      aria-label={rotuloDia(dia)}
                      aria-pressed={ponta || Boolean(dentro)}
                      aria-current={dia === hoje ? 'date' : undefined}
                      onClick={() => setSelecao((s) => escolherDia(s, dia))}
                      onKeyDown={(e) => moverFoco(e, dia)}
                      className={`size-10 rounded-full text-sm font-medium hover:bg-destaque-suave ${
                        ponta ? 'bg-destaque text-white hover:bg-destaque-escuro' : dia === hoje ? 'border border-destaque' : ''
                      }`}
                    >
                      {Number(dia.slice(8))}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="min-h-5 text-xs text-texto-2" aria-live="polite">
        {de
          ? `${formatarDataIso(de)} até ${ate ? formatarDataIso(ate) : '… (escolha o último dia)'}`
          : 'Escolha o primeiro e o último dia.'}
      </p>
      <div className="flex gap-2">
        <button type="button" disabled={!de} onClick={() => aplicar(selecao)} className={`${BOTAO_PRIMARIO} !min-h-10 flex-1`}>
          Aplicar
        </button>
        <button type="button" onClick={() => aplicar({})} className={`${BOTAO_SECUNDARIO} !min-h-10`}>
          Limpar
        </button>
      </div>
    </div>
  );
}

/** Botão "Período" com o calendário (mês navegável, atalhos e intervalo início-fim). O período vai para a URL (de, ate). */
export function PeriodoPlanilha({ atual }: { atual: ParametrosPlanilha }) {
  const ativo = Boolean(atual.de || atual.ate);
  const texto = ativo ? `${atual.de ? formatarDataIso(atual.de) : '…'} a ${atual.ate ? formatarDataIso(atual.ate) : '…'}` : null;
  return (
    <Popover
      rotuloDoPainel="Escolher o período"
      alinhar="direita"
      ativo={ativo}
      rotulo={
        <>
          <svg
            aria-hidden="true"
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="3" y="5" width="18" height="16" rx="2" />
            <path d="M3 10h18M8 3v4M16 3v4" />
          </svg>
          Período{texto ? `: ${texto}` : ''}
        </>
      }
    >
      {(fechar) => <Calendario atual={atual} fechar={fechar} />}
    </Popover>
  );
}
