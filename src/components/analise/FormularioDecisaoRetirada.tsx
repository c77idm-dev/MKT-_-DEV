'use client';

import { useState } from 'react';
import { ListaErros } from '@/components/ListaErros';
import { MensagemSucesso } from '@/components/MensagemSucesso';
import { useEnvioFormulario } from '@/components/useEnvioFormulario';
import { BOTAO_SECUNDARIO, CAMPO, ROTULO } from '@/components/estilos';
import { LIMITE_MOTIVO_CORRECAO, LIMITE_OBSERVACAO_ANALISE } from '@/modules/analise/dominio';
import { ROTULO_MOTIVO, type DestinoItem, type MotivoItem } from '@/modules/devolucoes/dominio';
import { MOTIVOS_PROBLEMA_RETIRADA } from '@/modules/retiradas/dominio';
import type { EstadoAnalise } from '@/app/(app)/fluxo/analise/acoes';

type Acao = (anterior: EstadoAnalise, dados: FormData) => Promise<EstadoAnalise>;
export type ItemFormularioRetirada = {
  id: string;
  rotulo: string;
  descricao: string;
  quantidade: number;
  destino: DestinoItem | null;
  motivo: MotivoItem | null;
  /** As 12 do item (para "Pedir correção"), com o rótulo de cada uma. */
  fotos: { tipo: string; rotulo: string }[];
};
export type PropsFormularioDecisaoRetirada = {
  retiradaId: string;
  dadosVersao: number;
  /** AGUARDANDO_ANALISE: decide (e pode pedir correção); AGUARDANDO_GUARDAR: muda a decisão (e, se editada, "Manter a decisão"). */
  emAnalise: boolean;
  editada: boolean;
  observacao: string | null;
  itens: ItemFormularioRetirada[];
  acoes: { decidir: Acao; confirmar: Acao; pedirCorrecao: Acao };
};

const INICIAL: EstadoAnalise = { erros: [], ok: null };
const BOTAO_BOM = 'inline-flex min-h-13 w-full items-center justify-center rounded-xl bg-bom px-3 py-2 text-center text-[15px] leading-tight font-extrabold text-white hover:opacity-90 disabled:opacity-60';
const BOTAO_PROBLEMA =
  'inline-flex min-h-13 w-full items-center justify-center rounded-xl bg-problema px-3 py-2 text-center text-[15px] leading-tight font-extrabold text-white hover:opacity-90 disabled:opacity-60';
const RESUMO = 'flex min-h-11 cursor-pointer items-center text-sm font-semibold text-destaque';

function SelectMotivo({ nome, id, rotulo, valor }: { nome: string; id: string; rotulo: string; valor?: MotivoItem | null }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className={ROTULO}>
        {rotulo}
      </label>
      <select id={id} name={nome} defaultValue={valor && valor !== 'AUSENTE' ? valor : ''} className={CAMPO}>
        <option value="">Escolha o motivo</option>
        {MOTIVOS_PROBLEMA_RETIRADA.map((m) => (
          <option key={m} value={m}>
            {ROTULO_MOTIVO[m]}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * (extra, E35) A decisão do Gestor na Retirada do Full (plano §5, D5, D9): um toque para todos os itens ("Estoque Bom" ou
 * "Estoque Ruim" com motivo; (extra, 15/12) rótulos curtos pedidos pelo usuário, o destino continua o Estoque Problema), observação opcional, "Ajustar por item" recolhido, "Manter a decisão"
 * quando o Operador refez foto depois, e "Pedir correção" com as fotos recusadas (a etiqueta da retirada e as de cada item).
 * Separado do `FormularioDecisao` da devolução (que não muda).
 */
export function FormularioDecisaoRetirada(p: PropsFormularioDecisaoRetirada) {
  const [observacao, setObservacao] = useState(p.observacao ?? '');
  const [problema, setProblema] = useState(false);
  const [estado, enviar, pendente] = useEnvioFormulario(p.acoes.decidir, INICIAL, 'erros-decisao-retirada');
  const [estadoConfirmar, enviarConfirmar, pendenteConfirmar] = useEnvioFormulario(p.acoes.confirmar, INICIAL, 'erros-confirmar-retirada');
  const [estadoCorrecao, enviarCorrecao, pendenteCorrecao] = useEnvioFormulario(p.acoes.pedirCorrecao, INICIAL, 'erros-correcao-retirada');
  const ocupado = pendente || pendenteConfirmar || pendenteCorrecao;
  const ocultos = (
    <>
      <input type="hidden" name="retiradaId" value={p.retiradaId} />
      <input type="hidden" name="dadosVersao" value={p.dadosVersao} />
      <input type="hidden" name="observacao" value={observacao} />
    </>
  );
  const ok = estado.ok ?? estadoConfirmar.ok ?? estadoCorrecao.ok;

  return (
    <div className="flex flex-col gap-3" data-testid="formulario-decisao-retirada">
      {ok && <MensagemSucesso texto={ok} />}
      <ListaErros erros={estado.erros} id="erros-decisao-retirada" />
      <ListaErros erros={estadoConfirmar.erros} id="erros-confirmar-retirada" />

      {p.editada && (
        <form onSubmit={enviarConfirmar} className="flex flex-col gap-2 rounded-lg bg-atencao-suave p-3">
          <p className="text-sm font-medium text-atencao">O Operador refez fotos depois da decisão. Confira as fotos: mantenha a decisão ou mude abaixo.</p>
          <input type="hidden" name="retiradaId" value={p.retiradaId} />
          <input type="hidden" name="dadosVersao" value={p.dadosVersao} />
          <button type="submit" className={BOTAO_SECUNDARIO} disabled={ocupado}>
            Manter a decisão
          </button>
        </form>
      )}

      <div className="flex flex-col gap-1">
        <label htmlFor={`obs-${p.retiradaId}`} className={ROTULO}>
          Observação (opcional)
        </label>
        <input
          id={`obs-${p.retiradaId}`}
          type="text"
          value={observacao}
          maxLength={LIMITE_OBSERVACAO_ANALISE}
          onChange={(e) => setObservacao(e.target.value)}
          placeholder="Ex.: caixas lacradas, uma com a embalagem rasgada"
          className={CAMPO}
        />
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <form onSubmit={enviar}>
          {ocultos}
          <input type="hidden" name="geral" value="BOM" />
          <button type="submit" className={BOTAO_BOM} disabled={ocupado}>
            Estoque Bom
          </button>
        </form>
        <button type="button" className={BOTAO_PROBLEMA} disabled={ocupado} aria-expanded={problema} onClick={() => setProblema((v) => !v)}>
          Estoque Ruim
        </button>
        {problema && (
          <form onSubmit={enviar} className="col-span-2 flex flex-col gap-2 rounded-lg border border-borda p-3">
            {ocultos}
            <input type="hidden" name="geral" value="PROBLEMA" />
            <SelectMotivo nome="motivoGeral" id={`motivo-geral-${p.retiradaId}`} rotulo="Motivo do Estoque Problema" />
            <button type="submit" className={BOTAO_PROBLEMA} disabled={ocupado}>
              Confirmar Estoque Problema
            </button>
          </form>
        )}
      </div>
      <p className="text-xs text-texto-2">A decisão volta para a Bancada do Operador, que guarda os itens. Dá para mudar a decisão até ele guardar.</p>

      {p.itens.length > 1 && (
        <details className="rounded-lg border border-borda px-3">
          <summary className={RESUMO}>Ajustar por item</summary>
          {/* A chave refaz os rádios (não controlados) quando a decisão muda: senão ficam os de antes e o "required" trava o envio. */}
          <form key={p.itens.map((i) => `${i.id}:${i.destino ?? ''}:${i.motivo ?? ''}`).join('|')} onSubmit={enviar} className="flex flex-col gap-3 pb-3">
            {ocultos}
            {p.itens.map((i) => (
              <fieldset key={i.id} className="flex min-w-0 flex-col gap-2 border-t border-borda pt-2">
                <legend className="text-sm font-semibold [overflow-wrap:anywhere]">
                  {i.rotulo} · {i.descricao} ({i.quantidade})
                </legend>
                <div className="flex gap-4">
                  {(['BOM', 'PROBLEMA'] as const).map((d) => (
                    <label key={d} className="flex min-h-11 items-center gap-2 text-sm">
                      <input type="radio" name={`item:${i.id}`} value={d} defaultChecked={i.destino === d} required className="size-5" />
                      {d === 'BOM' ? 'Bom' : 'Problema'}
                    </label>
                  ))}
                </div>
                <SelectMotivo nome={`motivo:${i.id}`} id={`motivo-${i.id}`} rotulo="Motivo (se Problema)" valor={i.motivo} />
              </fieldset>
            ))}
            <button type="submit" className={BOTAO_SECUNDARIO} disabled={ocupado}>
              Salvar a decisão por item
            </button>
          </form>
        </details>
      )}

      {p.emAnalise && (
        <details className="rounded-lg border border-borda px-3">
          <summary className={RESUMO}>Pedir correção ao Operador</summary>
          <form onSubmit={enviarCorrecao} className="flex flex-col gap-3 pb-3">
            <ListaErros erros={estadoCorrecao.erros} id="erros-correcao-retirada" />
            <input type="hidden" name="retiradaId" value={p.retiradaId} />
            <div className="flex flex-col gap-1">
              <label htmlFor={`correcao-${p.retiradaId}`} className={ROTULO}>
                O que o Operador precisa corrigir
              </label>
              <textarea
                id={`correcao-${p.retiradaId}`}
                name="motivo"
                required
                minLength={3}
                maxLength={LIMITE_MOTIVO_CORRECAO}
                rows={2}
                className="w-full rounded-lg border border-borda-campo bg-superficie px-3 py-2 text-[15px]"
              />
            </div>
            <fieldset className="flex flex-col gap-1">
              <legend className={`${ROTULO} mb-1`}>Fotos para refazer (opcional)</legend>
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" name="fotosRecusadas" value="etiqueta" className="size-5" />
                Etiqueta da retirada
              </label>
              {p.itens.map((i) => (
                <fieldset key={i.id} className="flex min-w-0 flex-col gap-1 border-t border-borda pt-2">
                  <legend className="text-sm font-semibold [overflow-wrap:anywhere]">{i.rotulo}</legend>
                  <div className="grid grid-cols-2 gap-x-3 sm:grid-cols-3">
                    {i.fotos.map((f) => (
                      <label key={f.tipo} className="flex min-h-11 items-center gap-2 text-sm">
                        <input type="checkbox" name="fotosRecusadas" value={`${i.id}:${f.tipo}`} aria-label={`${f.rotulo} do ${i.rotulo}`} className="size-5" />
                        {f.rotulo}
                      </label>
                    ))}
                  </div>
                </fieldset>
              ))}
            </fieldset>
            <button type="submit" className={BOTAO_SECUNDARIO} disabled={ocupado}>
              Devolver ao Operador
            </button>
          </form>
        </details>
      )}
    </div>
  );
}
