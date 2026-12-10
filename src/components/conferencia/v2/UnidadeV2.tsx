'use client';

import { useId, useState } from 'react';
import { FotoProduto } from '@/components/FotoProduto';
import { ALERTA_ATENCAO, ALERTA_OK, BOTAO_PRIMARIO, BOTAO_SECUNDARIO, CAMPO, CARTAO, ROTULO } from '@/components/estilos';
import type { ProdutoCandidato } from '@/modules/catalogo/codigo-lido';
import type { ResultadoEan } from '@/modules/conferencia/itens';
import type { ItemConferencia } from '@/modules/conferencia/leitura';
import type { EntradaItemV2 } from '@/modules/conferencia/regras-v2';
import { MENSAGEM_CODIGO_DESCONHECIDO, rotuloDoCodigoLido } from '@/modules/catalogo/leitura-codigo';
import { DICA_EAN_OU_SKU, EscolhaDoProduto } from '../EscolhaDoProduto';
import { LeitorCodigo } from '../LeitorCodigo';

function textoDaLeitura(ean: ResultadoEan): string {
  switch (ean.situacao) {
    case 'escolher':
      return '';
    case 'confere':
      return ean.codigoUsado === 'SKU' ? 'Confere com o esperado (lido pelo SKU).' : 'Confere com o esperado.';
    case 'confirmado':
      return 'Produto confirmado sem leitura.';
    case 'sem_referencia':
      return 'O produto esperado não tem EAN no cadastro: confira pela descrição.';
    case 'diverge':
      if (ean.codigoUsado === 'DESCONHECIDO') return `${MENSAGEM_CODIGO_DESCONHECIDO} Anote na observação; o Gestor decide.`;
      return `Diferente do esperado: ${ean.produtoRecebido ? `${ean.produtoRecebido.sku} · ${ean.produtoRecebido.descricao}` : 'produto fora do cadastro'}. Anote na observação; o Gestor decide.`;
  }
}

const CAMPOS_TEXTO = [
  ['serial', 'Nº de série (S/N)', undefined],
  ['loteFabricacao', 'Lote', undefined],
  ['validade', 'Validade', '12/2027'],
] as const;

type Props = {
  item: ItemConferencia;
  valor: EntradaItemV2;
  /** Na conferência: lê o código de barras (mesma trava da v1). Depois do envio, só mostra o que foi lido. */
  ean?: {
    leitura: ResultadoEan | null;
    aoConferir: (lido: string | null) => void;
    /** (extra) O SKU lido casa com mais de um produto: a lista para escolher (nada foi conferido ainda). */
    escolha?: { lido: string; candidatos: ProdutoCandidato[]; aoEscolher: (produtoId: string) => void; aoCancelar: () => void } | null;
  };
  aoMudar: (parcial: Partial<EntradaItemV2>) => void;
  /** Na conferência, salva ao sair do campo; depois do envio, o botão "Salvar" (cada edição avisa o Gestor). */
  aoSalvar: (valor?: EntradaItemV2) => void;
  modo: 'conferencia' | 'edicao';
  alterada?: boolean;
  salvando?: boolean;
};

/**
 * (extra, E34) Os dados de uma unidade no fluxo novo: código de barras, S/N, lote, validade, observação e "Não veio no
 * pacote (ausente)". Sem destino: quem decide Bom ou Problema é o Gestor.
 */
export function UnidadeV2({ item, valor, ean, aoMudar, aoSalvar, modo, alterada = false, salvando = false }: Props) {
  const [digitado, setDigitado] = useState('');
  const id = useId();
  const confere = ean?.leitura?.situacao === 'confere' || ean?.leitura?.situacao === 'confirmado';
  const naConferencia = modo === 'conferencia';
  return (
    <section aria-labelledby={`${id}-titulo`} className={`${CARTAO} flex flex-col gap-3`}>
      <div className="flex items-start gap-3">
        <FotoProduto url={item.fotoUrl} descricao={item.descricao ?? item.sku} tamanho="m" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h3 id={`${id}-titulo`} className="text-base font-bold">
            Unidade {item.unidade}
          </h3>
          <p className="break-all font-mono text-[13px] font-semibold">{item.sku}</p>
          <p className="break-words text-[15px]">{item.descricao ?? 'SKU fora do cadastro de produtos'}</p>
          <p className="text-sm text-texto-2">
            EAN esperado: <span className="font-mono">{item.eanEsperado ?? 'sem EAN no cadastro'}</span>
          </p>
        </div>
      </div>

      {valor.ausente ? (
        <div className={`${ALERTA_ATENCAO} flex flex-col gap-2`}>
          <p className="text-[15px] font-semibold">Unidade marcada como ausente (não veio no pacote).</p>
          <button
            type="button"
            onClick={() => {
              const novo = { ...valor, ausente: false };
              aoMudar({ ausente: false });
              if (naConferencia) aoSalvar(novo);
            }}
            className={BOTAO_SECUNDARIO}
          >
            Desfazer: a unidade veio
          </button>
        </div>
      ) : (
        <>
          {naConferencia && ean ? (
            <div className="flex flex-col gap-2">
              <LeitorCodigo rotulo={`Ler código de barras da unidade ${item.unidade}`} titulo="Leitor do código de barras" aoLer={(codigo) => ean.aoConferir(codigo)} />
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (digitado.trim()) ean.aoConferir(digitado);
                }}
                className="flex flex-col gap-1.5"
              >
                <label htmlFor={`${id}-ean`} className={ROTULO}>
                  EAN lido
                </label>
                <div className="flex gap-2">
                  <input
                    id={`${id}-ean`}
                    value={digitado}
                    onChange={(e) => setDigitado(e.target.value)}
                    placeholder={DICA_EAN_OU_SKU}
                    autoCapitalize="characters"
                    autoComplete="off"
                    spellCheck={false}
                    enterKeyHint="go"
                    className={`${CAMPO} min-w-0 font-mono`}
                  />
                  <button type="submit" className={`${BOTAO_SECUNDARIO} shrink-0`}>
                    Conferir
                  </button>
                </div>
              </form>
              <button type="button" onClick={() => ean.aoConferir(null)} className="min-h-11 text-left text-sm font-semibold text-destaque underline">
                Não dá para ler: o produto é o esperado
              </button>
              {ean.escolha && (
                <EscolhaDoProduto codigo={ean.escolha.lido} candidatos={ean.escolha.candidatos} aoEscolher={ean.escolha.aoEscolher} aoCancelar={ean.escolha.aoCancelar} />
              )}
              {ean.leitura && ean.leitura.situacao !== 'escolher' && !ean.escolha && (
                <p role="status" className={confere ? ALERTA_OK : ALERTA_ATENCAO}>
                  {confere && <span aria-hidden="true">✓ </span>}
                  {textoDaLeitura(ean.leitura)}
                </p>
              )}
            </div>
          ) : (
            item.eanLido && (
              <p className="text-sm text-texto-2">
                {rotuloDoCodigoLido(item.codigoUsado)}: <span className="font-mono font-semibold text-texto">{item.eanLido}</span>
              </p>
            )
          )}
          {CAMPOS_TEXTO.map(([campo, rotulo, exemplo]) => (
            <div key={campo} className="flex flex-col gap-1.5">
              <label htmlFor={`${id}-${campo}`} className={ROTULO}>
                {rotulo}
              </label>
              <input
                id={`${id}-${campo}`}
                value={valor[campo]}
                onChange={(e) => aoMudar({ [campo]: e.target.value })}
                onBlur={() => naConferencia && aoSalvar()}
                placeholder={exemplo}
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                className={`${CAMPO} font-mono`}
              />
            </div>
          ))}
        </>
      )}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-obs`} className={ROTULO}>
          Observação para o Gestor
        </label>
        <textarea
          id={`${id}-obs`}
          value={valor.observacao}
          maxLength={500}
          rows={2}
          onChange={(e) => aoMudar({ observacao: e.target.value })}
          onBlur={() => naConferencia && aoSalvar()}
          className="min-h-11 w-full rounded-lg border border-borda-campo bg-superficie px-3 py-2 text-[15px]"
        />
      </div>
      {!valor.ausente && (
        <button
          type="button"
          onClick={() => {
            const novo = { ...valor, ausente: true };
            aoMudar({ ausente: true });
            if (naConferencia) aoSalvar(novo);
          }}
          className={BOTAO_SECUNDARIO}
        >
          Não veio no pacote (ausente)
        </button>
      )}
      {!naConferencia && (
        <button type="button" onClick={() => aoSalvar()} disabled={!alterada || salvando} className={`${BOTAO_PRIMARIO} min-h-12`}>
          {salvando ? 'Salvando…' : `Salvar a unidade ${item.unidade}`}
        </button>
      )}
    </section>
  );
}
