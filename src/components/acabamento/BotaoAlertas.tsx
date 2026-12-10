'use client';

import Link from 'next/link';
import type { AlertaPainel } from '@/modules/acabamento/alertas';
import { Popover } from '../planilha/Popover';
import { COR_DO_TOM } from './AlertasPainel';

type Nivel = 'nenhum' | 'atencao' | 'erro';

/**
 * (extra) O número do botão: a soma das quantidades como a tela de Alertas mostra (alerta sem quantidade, como "Backup
 * atrasado", conta 1). "Urgente" é o que tem tom de erro (vermelho), na mesma unidade do total.
 */
export function resumirAlertas(alertas: Pick<AlertaPainel, 'quantidade' | 'tom'>[]): { total: number; urgentes: number; nivel: Nivel } {
  let total = 0;
  let urgentes = 0;
  for (const a of alertas) {
    const n = a.quantidade ?? 1;
    total += n;
    if (a.tom === 'erro') urgentes += n;
  }
  return { total, urgentes, nivel: urgentes > 0 ? 'erro' : total > 0 ? 'atencao' : 'nenhum' };
}

const COR_DO_BOTAO: Record<Nivel, string> = {
  erro: 'border-erro bg-erro-suave text-erro',
  atencao: 'border-atencao bg-atencao-suave text-atencao',
  nenhum: 'border-borda-campo bg-superficie text-texto-2',
};

/** O texto lido pelo leitor de tela: a cor não é o único sinal. */
function rotuloAcessivel({ total, urgentes }: { total: number; urgentes: number }): string {
  if (total === 0) return 'Alertas: nenhum';
  return urgentes > 0 ? `Alertas: ${total}, ${urgentes} urgente${urgentes > 1 ? 's' : ''}` : `Alertas: ${total}`;
}

/**
 * (extra, item 3 do dono do produto) Botão "Alertas" do cabeçalho: no lugar das faixas que ficavam no topo do Fluxo. Vermelho se
 * houver alerta de erro, amarelo se só houver de atenção, neutro e sem número sem alerta. Abre a lista (todos os alertas, com os
 * mesmos títulos, números e destinos da tela /fluxo/alertas) num painel ancorado; no celular o painel ocupa a largura do cabeçalho.
 * Só apresentação: os alertas vêm do layout (servidor).
 */
export function BotaoAlertas({ alertas }: { alertas: AlertaPainel[] }) {
  const resumo = resumirAlertas(alertas);
  return (
    <Popover
      rotuloDoPainel="Lista de alertas"
      rotuloDoBotao={rotuloAcessivel(resumo)}
      alinhar="direita"
      classeBotao={COR_DO_BOTAO[resumo.nivel]}
      classeRaiz="max-sm:static shrink-0"
      classePainel="max-sm:inset-x-4 max-sm:w-auto sm:w-80"
      rotulo={
        <>
          <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
            <path d="M6 8a6 6 0 0112 0c0 7 3 9 3 9H3s3-2 3-9" />
            <path d="M10.3 21a1.94 1.94 0 003.4 0" />
          </svg>
          <span className="max-sm:sr-only">Alertas</span>
          {resumo.total > 0 && <span className="font-mono">{resumo.total}</span>}
        </>
      }
    >
      {(fechar) => (
        <div className="flex flex-col gap-2">
          {alertas.length === 0 ? (
            <p className="text-sm text-texto-2">Nenhum alerta agora.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {alertas.map((a) => (
                <li key={a.id}>
                  <Link
                    href={a.href}
                    onClick={fechar}
                    className={`flex min-h-11 items-center justify-between gap-2 rounded-lg px-3 py-2 text-sm font-semibold ${COR_DO_TOM[a.tom]}`}
                  >
                    <span className="min-w-0">{a.titulo}</span>
                    {a.quantidade !== null ? (
                      <span className="shrink-0 font-mono">{a.quantidade}</span>
                    ) : a.detalhe ? (
                      <span className="shrink-0 text-xs font-medium">{a.detalhe}</span>
                    ) : null}
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <Link href="/fluxo/alertas" onClick={fechar} className="inline-flex min-h-11 items-center text-sm font-semibold text-destaque">
            Ver todos os alertas
          </Link>
        </div>
      )}
    </Popover>
  );
}
