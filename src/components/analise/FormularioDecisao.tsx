'use client';

import { useState } from 'react';
import { ListaErros } from '@/components/ListaErros';
import { MensagemSucesso } from '@/components/MensagemSucesso';
import { useEnvioFormulario } from '@/components/useEnvioFormulario';
import { BOTAO_SECUNDARIO, CAMPO, ROTULO } from '@/components/estilos';
import { LIMITE_MOTIVO_CORRECAO, LIMITE_OBSERVACAO_ANALISE } from '@/modules/analise/dominio';
import { MOTIVOS_ITEM, ROTULO_MOTIVO, type DestinoItem, type MotivoItem } from '@/modules/devolucoes/dominio';
import type { EstadoAnalise } from '@/app/(app)/fluxo/analise/acoes';

type Acao = (anterior: EstadoAnalise, dados: FormData) => Promise<EstadoAnalise>;
export type UnidadeFormulario = { id: string; unidade: number; sku: string; descricao: string | null; ausente: boolean; destino: DestinoItem | null; motivo: MotivoItem | null };
export type PropsFormularioDecisao = {
  devolucaoId: string;
  dadosVersao: number;
  /** AGUARDANDO_ANALISE: decide; AGUARDANDO_GUARDAR: muda a decisão (e, se editada, "Manter a decisão"). */
  emAnalise: boolean;
  editada: boolean;
  observacao: string | null;
  unidades: UnidadeFormulario[];
  fotos: { tipo: string; rotulo: string }[];
  acoes: { decidir: Acao; confirmar: Acao; pedirCorrecao: Acao };
};

const INICIAL: EstadoAnalise = { erros: [], ok: null };
const MOTIVOS_PROBLEMA = MOTIVOS_ITEM.filter((m) => m !== 'AUSENTE');
const BOTAO_BOM = 'inline-flex min-h-13 w-full items-center justify-center rounded-xl bg-bom px-4 text-[15px] font-extrabold text-white hover:opacity-90 disabled:opacity-60';
const BOTAO_PROBLEMA =
  'inline-flex min-h-13 w-full items-center justify-center rounded-xl bg-problema px-4 text-[15px] font-extrabold text-white hover:opacity-90 disabled:opacity-60';
const RESUMO = 'flex min-h-11 cursor-pointer items-center text-sm font-semibold text-destaque';

function SelectMotivo({ nome, id, rotulo, valor }: { nome: string; id: string; rotulo: string; valor?: MotivoItem | null }) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className={ROTULO}>
        {rotulo}
      </label>
      <select id={id} name={nome} defaultValue={valor && valor !== 'AUSENTE' ? valor : ''} className={CAMPO}>
        <option value="">Escolha o motivo</option>
        {MOTIVOS_PROBLEMA.map((m) => (
          <option key={m} value={m}>
            {ROTULO_MOTIVO[m]}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * (extra, E34) A decisão do Gestor: um clique para o pacote todo (Estoque Bom ou Estoque Problema com motivo), observação
 * opcional, "Ajustar por unidade" recolhido, "Manter a decisão" quando o Operador editou depois, e "Pedir correção".
 */
export function FormularioDecisao(p: PropsFormularioDecisao) {
  const [observacao, setObservacao] = useState(p.observacao ?? '');
  const [problema, setProblema] = useState(false);
  const [estado, enviar, pendente] = useEnvioFormulario(p.acoes.decidir, INICIAL, 'erros-decisao');
  const [estadoConfirmar, enviarConfirmar, pendenteConfirmar] = useEnvioFormulario(p.acoes.confirmar, INICIAL, 'erros-confirmar');
  const [estadoCorrecao, enviarCorrecao, pendenteCorrecao] = useEnvioFormulario(p.acoes.pedirCorrecao, INICIAL, 'erros-correcao');
  const presentes = p.unidades.filter((u) => !u.ausente);
  const todasAusentes = presentes.length === 0;
  const ocupado = pendente || pendenteConfirmar || pendenteCorrecao;
  const ocultos = (
    <>
      <input type="hidden" name="devolucaoId" value={p.devolucaoId} />
      <input type="hidden" name="dadosVersao" value={p.dadosVersao} />
      <input type="hidden" name="observacao" value={observacao} />
    </>
  );
  const ok = estado.ok ?? estadoConfirmar.ok ?? estadoCorrecao.ok;

  return (
    <div className="flex flex-col gap-3">
      {ok && <MensagemSucesso texto={ok} />}
      <ListaErros erros={estado.erros} id="erros-decisao" />
      <ListaErros erros={estadoConfirmar.erros} id="erros-confirmar" />

      {p.editada && (
        <form onSubmit={enviarConfirmar} className="flex flex-col gap-2 rounded-lg bg-atencao-suave p-3">
          <p className="text-sm font-medium text-atencao">O Operador editou depois da decisão. Confira as fotos e os dados: mantenha a decisão ou mude abaixo.</p>
          <input type="hidden" name="devolucaoId" value={p.devolucaoId} />
          <input type="hidden" name="dadosVersao" value={p.dadosVersao} />
          <button type="submit" className={BOTAO_SECUNDARIO} disabled={ocupado}>
            Manter a decisão
          </button>
        </form>
      )}

      <div className="flex flex-col gap-1">
        <label htmlFor={`obs-${p.devolucaoId}`} className={ROTULO}>
          Observação (opcional)
        </label>
        <input
          id={`obs-${p.devolucaoId}`}
          type="text"
          value={observacao}
          maxLength={LIMITE_OBSERVACAO_ANALISE}
          onChange={(e) => setObservacao(e.target.value)}
          placeholder="Ex.: embalagem amassada, produto sem uso"
          className={CAMPO}
        />
      </div>

      {todasAusentes ? (
        <form onSubmit={enviar}>
          {ocultos}
          <input type="hidden" name="soConfirmar" value="1" />
          <p className="mb-2 text-sm text-texto-2">Todas as unidades estão ausentes: não há estoque a decidir.</p>
          <button type="submit" className={BOTAO_SECUNDARIO} disabled={ocupado}>
            Confirmar (todas ausentes)
          </button>
        </form>
      ) : (
        <div className="grid grid-cols-2 gap-2.5">
          <form onSubmit={enviar}>
            {ocultos}
            <input type="hidden" name="geral" value="BOM" />
            <button type="submit" className={BOTAO_BOM} disabled={ocupado}>
              Estoque Bom
            </button>
          </form>
          <button type="button" className={BOTAO_PROBLEMA} disabled={ocupado} aria-expanded={problema} onClick={() => setProblema((v) => !v)}>
            Estoque Problema
          </button>
          {problema && (
            <form onSubmit={enviar} className="col-span-2 flex flex-col gap-2 rounded-lg border border-borda p-3">
              {ocultos}
              <input type="hidden" name="geral" value="PROBLEMA" />
              <SelectMotivo nome="motivoGeral" id={`motivo-${p.devolucaoId}`} rotulo="Motivo do problema" />
              <button type="submit" className={BOTAO_PROBLEMA} disabled={ocupado}>
                Confirmar Estoque Problema
              </button>
            </form>
          )}
        </div>
      )}
      <p className="text-xs text-texto-2">A decisão volta para a Bancada do Operador, que guarda o produto. Dá para mudar a decisão até ele guardar.</p>

      {presentes.length > 1 && (
        <details className="rounded-lg border border-borda px-3">
          <summary className={RESUMO}>Ajustar por unidade</summary>
          <form onSubmit={enviar} className="flex flex-col gap-3 pb-3">
            {ocultos}
            {p.unidades.map((u) => (
              <fieldset key={u.id} className="flex flex-col gap-2 border-t border-borda pt-2">
                <legend className="text-sm font-semibold">
                  Unidade {u.unidade} · <span className="font-mono">{u.sku}</span>
                </legend>
                {u.ausente ? (
                  <p className="text-sm text-texto-2">Ausente (o Operador marcou): sem estoque.</p>
                ) : (
                  <>
                    <div className="flex gap-4">
                      {(['BOM', 'PROBLEMA'] as const).map((d) => (
                        <label key={d} className="flex min-h-11 items-center gap-2 text-sm">
                          <input type="radio" name={`unidade:${u.id}`} value={d} defaultChecked={u.destino === d} required className="size-5" />
                          {d === 'BOM' ? 'Bom' : 'Problema'}
                        </label>
                      ))}
                    </div>
                    <SelectMotivo nome={`motivo:${u.id}`} id={`motivo-${u.id}`} rotulo="Motivo (se Problema)" valor={u.motivo} />
                  </>
                )}
              </fieldset>
            ))}
            <button type="submit" className={BOTAO_SECUNDARIO} disabled={ocupado}>
              Salvar a decisão por unidade
            </button>
          </form>
        </details>
      )}

      {p.emAnalise && (
        <details className="rounded-lg border border-borda px-3">
          <summary className={RESUMO}>Pedir correção ao Operador</summary>
          <form onSubmit={enviarCorrecao} className="flex flex-col gap-3 pb-3">
            <ListaErros erros={estadoCorrecao.erros} id="erros-correcao" />
            <input type="hidden" name="devolucaoId" value={p.devolucaoId} />
            <div className="flex flex-col gap-1">
              <label htmlFor={`correcao-${p.devolucaoId}`} className={ROTULO}>
                O que o Operador precisa corrigir
              </label>
              <textarea
                id={`correcao-${p.devolucaoId}`}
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
              <div className="grid grid-cols-2 gap-x-3 sm:grid-cols-3">
                {p.fotos.map((f) => (
                  <label key={f.tipo} className="flex min-h-11 items-center gap-2 text-sm">
                    <input type="checkbox" name="fotosRecusadas" value={f.tipo} className="size-5" />
                    {f.rotulo}
                  </label>
                ))}
              </div>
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
