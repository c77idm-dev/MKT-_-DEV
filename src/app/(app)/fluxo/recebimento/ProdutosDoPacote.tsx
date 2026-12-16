'use client';

import { useId, useRef, useState } from 'react';
import { MENSAGEM_CODIGO_DESCONHECIDO } from '@/modules/catalogo/leitura-codigo';
import { DICA_EAN_OU_SKU, EscolhaDoProduto } from '@/components/conferencia/EscolhaDoProduto';
import { LeitorCodigo } from '@/components/conferencia/LeitorCodigo';
import { ALERTA_ATENCAO, ALERTA_ERRO, BOTAO_PRIMARIO, BOTAO_SECUNDARIO, CAMPO, ROTULO } from '@/components/estilos';
import { useTravaToqueDuplo } from '@/components/venda/useTravaToqueDuplo';
import type { ProdutoCandidato } from '@/modules/catalogo/codigo-lido';
import { LIMITE_QUANTIDADE_INFORMADA, ROTULO_CANAL, type Canal } from '@/modules/devolucoes/dominio';
import { descricaoDoEanAcao } from './acoes';

export const TITULO_DOS_PRODUTOS = 'Quais produtos vieram?';

/** `escolhido` e `codigoUsado` (extra): o campo aceita o EAN ou o SKU; `escolhido` é o produto tocado na lista de um SKU repetido. */
type Linha = { chave: number; ean: string; quantidade: string; descricao: string | null | undefined; escolhido: string; codigoUsado?: 'SKU'; sku?: string };

const SEM_ESPACOS = /\s+/g;

/** A quantidade da linha vale de 1 a 99 (inteiro). */
export function quantidadeValida(texto: string): boolean {
  return /^\d+$/.test(texto.trim()) && Number(texto) >= 1 && Number(texto) <= LIMITE_QUANTIDADE_INFORMADA;
}

/**
 * (extra, E32) "Quais produtos vieram?": o Operador que recebe sozinho o pacote de outro marketplace bipa o EAN de cada
 * produto (pela câmera ou digitando) e diz a quantidade; o sistema cria uma unidade por peça e a conferência segue direto,
 * sem esperar o Gestor. EAN sem cadastro vale ("Sem cadastro"). O número do pedido é opcional e só fica de referência
 * (não aparece para o Mercado Livre, que a sincronização liga sozinha). "Registrar sem informar produtos" mantém o caminho
 * da E31 (o Gestor liga pedido e unidades). Os campos vão no mesmo formulário da escolha do marketplace.
 *
 * (extra, E40, Suporte nº 132) O pacote sem nenhum número usa a mesma tela: em vez do `rastreio`, vai o `idEnvio` (um
 * por pacote, o mesmo nos reenvios), e o servidor não cria duas devoluções com ele.
 */
export function ProdutosDoPacote({
  rastreio,
  idEnvio,
  canal,
  acao,
  pendente,
  aoVoltar,
  empresaId = null,
}: {
  /** O código lido que o sistema não conhece. */
  rastreio?: string;
  /** (extra, E40) O pacote sem nenhum número: o id deste envio, no lugar do `rastreio`. */
  idEnvio?: string;
  canal: Canal | '';
  acao: (dados: FormData) => void;
  pendente: boolean;
  aoVoltar: () => void;
  /** (extra, E34, decisão 3) A resposta do "De qual empresa?": o pacote nasce nela. */
  empresaId?: string | null;
}) {
  const id = useId();
  const proxima = useRef(1);
  const campoEan = useRef<HTMLInputElement>(null);
  const cedoDemais = useTravaToqueDuplo();
  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [ean, setEan] = useState('');
  const [aviso, setAviso] = useState('');
  const [escolha, setEscolha] = useState<{ codigo: string; candidatos: ProdutoCandidato[] } | null>(null);

  function adicionar(bruto: string, escolhidoId = '') {
    const lido = bruto.replace(SEM_ESPACOS, '').toUpperCase();
    if (!lido) {
      setAviso('Leia ou digite o código de barras do produto.');
      return;
    }
    if (lido.length > 50) {
      setAviso('Código de barras longo demais (até 50 caracteres).');
      return;
    }
    setAviso('');
    setEan('');
    setEscolha(null);
    const existente = linhas.find((l) => l.ean === lido && l.escolhido === escolhidoId);
    if (existente) {
      setLinhas((atual) => atual.map((l) => (l.chave === existente.chave ? { ...l, quantidade: String(Math.min(LIMITE_QUANTIDADE_INFORMADA, Number(l.quantidade) + 1 || 1)) } : l)));
      return;
    }
    const chave = proxima.current++;
    setLinhas((atual) => [...atual, { chave, ean: lido, quantidade: '1', descricao: undefined, escolhido: escolhidoId }]);
    void (escolhidoId ? descricaoDoEanAcao(lido, escolhidoId) : descricaoDoEanAcao(lido))
      .then((r) => {
        // (extra) O SKU casa com mais de um produto: a linha sai e a pessoa escolhe na lista (nunca escolhemos sozinhos).
        if (r.desconhecido) {
          setLinhas((atual) => atual.filter((l) => l.chave !== chave));
          setAviso(MENSAGEM_CODIGO_DESCONHECIDO);
          return;
        }
        if (r.candidatos || r.escolhaInvalida) {
          setLinhas((atual) => atual.filter((l) => l.chave !== chave));
          if (r.candidatos) setEscolha({ codigo: lido, candidatos: r.candidatos });
          else setAviso('Escolha um dos produtos da lista.');
          return;
        }
        // (extra) O mesmo produto lido uma vez pelo EAN e outra pelo SKU soma na mesma linha (não vira duas).
        setLinhas((atual) => {
          const nova = atual.find((l) => l.chave === chave);
          if (!nova) return atual;
          const outra = r.sku ? atual.find((l) => l.chave !== chave && l.sku === r.sku) : undefined;
          if (outra) {
            const soma = Math.min(LIMITE_QUANTIDADE_INFORMADA, (Number(outra.quantidade) || 0) + (Number(nova.quantidade) || 1));
            return atual.filter((l) => l.chave !== chave).map((l) => (l.chave === outra.chave ? { ...l, quantidade: String(soma) } : l));
          }
          return atual.map((l) => (l.chave === chave ? { ...l, descricao: r.descricao, ...(r.sku ? { sku: r.sku } : {}), ...(r.codigoUsado ? { codigoUsado: r.codigoUsado } : {}) } : l));
        });
      })
      .catch(() => setLinhas((atual) => atual.map((l) => (l.chave === chave ? { ...l, descricao: null } : l))));
    if (typeof window !== 'undefined' && window.matchMedia?.('(pointer: fine)').matches) campoEan.current?.focus();
  }

  function mudarQuantidade(chave: number, quantidade: string) {
    setLinhas((atual) => atual.map((l) => (l.chave === chave ? { ...l, quantidade: quantidade.replace(/\D/g, '').slice(0, 3) } : l)));
  }

  const invalidas = linhas.filter((l) => !quantidadeValida(l.quantidade));
  const total = linhas.reduce((soma, l) => soma + (quantidadeValida(l.quantidade) ? Number(l.quantidade) : 0), 0);
  const podeRegistrar = linhas.length > 0 && invalidas.length === 0 && !pendente;
  const marketplace = canal ? ROTULO_CANAL[canal] : 'marketplace não informado';

  return (
    <form
      action={acao}
      data-testid="produtos-do-pacote"
      aria-labelledby={`${id}-titulo`}
      onSubmit={(evento) => {
        // O toque duplo: a tela acabou de aparecer (e o botão "sem produtos" vale só 0,7 s depois).
        if (cedoDemais() || pendente) evento.preventDefault();
      }}
      className="flex flex-col gap-3"
    >
      {idEnvio ? (
        <>
          <input type="hidden" name="intencao" value="criar_sem_numero" />
          <input type="hidden" name="idEnvio" value={idEnvio} />
        </>
      ) : (
        <>
          <input type="hidden" name="intencao" value="criar_nao_identificada" />
          <input type="hidden" name="rastreio" value={rastreio ?? ''} />
        </>
      )}
      {canal && <input type="hidden" name="canal" value={canal} />}
      {empresaId && <input type="hidden" name="empresaId" value={empresaId} />}
      {linhas.map((l) => (
        <span key={l.chave} hidden>
          <input type="hidden" name="produtoEan" value={l.ean} />
          <input type="hidden" name="produtoQuantidade" value={l.quantidade} />
          <input type="hidden" name="produtoEscolhido" value={l.escolhido} />
        </span>
      ))}

      <div className="flex flex-col gap-1">
        <h3 id={`${id}-titulo`} className="text-lg font-bold">
          {TITULO_DOS_PRODUTOS}
        </h3>
        <p className="text-sm text-texto-2">
          Marketplace: <strong>{marketplace}</strong>. Leia o código de barras de cada produto e diga a quantidade; depois você já confere o pacote, sem esperar o Gestor (extra).
        </p>
      </div>

      <LeitorCodigo
        rotulo="Ler código de barras"
        titulo="Leitor do código de barras do produto"
        instrucao="Aponte para o código de barras do produto."
        aoLer={adicionar}
      />
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-ean`} className={ROTULO}>
          EAN do produto
        </label>
        <div className="flex gap-2">
          <input
            ref={campoEan}
            id={`${id}-ean`}
            value={ean}
            onChange={(e) => setEan(e.target.value)}
            onKeyDown={(e) => {
              // Enter no campo soma o produto (e não envia o formulário).
              if (e.key === 'Enter') {
                e.preventDefault();
                adicionar(ean);
              }
            }}
            placeholder={DICA_EAN_OU_SKU}
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            enterKeyHint="go"
            className={`${CAMPO} min-w-0 font-mono`}
          />
          <button type="button" onClick={() => adicionar(ean)} className={`${BOTAO_SECUNDARIO} shrink-0`}>
            Adicionar
          </button>
        </div>
      </div>
      {escolha && (
        <EscolhaDoProduto
          codigo={escolha.codigo}
          candidatos={escolha.candidatos}
          aoEscolher={(produtoId) => adicionar(escolha.codigo, produtoId)}
          aoCancelar={() => setEscolha(null)}
        />
      )}
      {aviso && (
        <p role="alert" className={ALERTA_ERRO}>
          {aviso}
        </p>
      )}

      <div role="group" aria-label="Produtos informados" className="flex flex-col gap-2">
        {linhas.length === 0 ? (
          <p className="rounded-lg border border-dashed border-borda-forte px-3 py-4 text-center text-sm text-texto-2">Nenhum produto ainda. Leia ou digite o EAN.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {linhas.map((l, i) => {
              const ok = quantidadeValida(l.quantidade);
              return (
                <li key={l.chave} className="flex flex-col gap-2 rounded-xl border border-borda bg-superficie p-3" data-testid="produto-informado">
                  <div className="flex flex-col">
                    <span className="text-[15px] font-semibold">
                      {l.descricao === undefined ? 'Procurando no cadastro…' : (l.descricao ?? 'Sem cadastro')}
                    </span>
                    <span className="break-all font-mono text-sm text-texto-2">
                      {l.codigoUsado === 'SKU' ? 'SKU' : 'EAN'} {l.ean}
                    </span>
                    {l.descricao === null && <span className="text-sm text-atencao">Produto sem cadastro: entra mesmo assim, o Gestor vê.</span>}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      aria-label={`Diminuir a quantidade do produto ${i + 1}`}
                      disabled={Number(l.quantidade) <= 1}
                      onClick={() => mudarQuantidade(l.chave, String(Math.max(1, Number(l.quantidade) - 1)))}
                      className={`${BOTAO_SECUNDARIO} min-h-12 min-w-12 px-0 text-xl`}
                    >
                      −
                    </button>
                    <label className="sr-only" htmlFor={`${id}-q-${l.chave}`}>
                      Quantidade do produto {i + 1} (1 a {LIMITE_QUANTIDADE_INFORMADA})
                    </label>
                    <input
                      id={`${id}-q-${l.chave}`}
                      value={l.quantidade}
                      onChange={(e) => mudarQuantidade(l.chave, e.target.value)}
                      inputMode="numeric"
                      autoComplete="off"
                      aria-invalid={!ok}
                      className={`${CAMPO} min-h-12 w-20 text-center text-lg font-bold`}
                    />
                    <button
                      type="button"
                      aria-label={`Aumentar a quantidade do produto ${i + 1}`}
                      disabled={Number(l.quantidade) >= LIMITE_QUANTIDADE_INFORMADA}
                      onClick={() => mudarQuantidade(l.chave, String(Math.min(LIMITE_QUANTIDADE_INFORMADA, (Number(l.quantidade) || 0) + 1)))}
                      className={`${BOTAO_SECUNDARIO} min-h-12 min-w-12 px-0 text-xl`}
                    >
                      +
                    </button>
                    <button
                      type="button"
                      onClick={() => setLinhas((atual) => atual.filter((o) => o.chave !== l.chave))}
                      className={`${BOTAO_SECUNDARIO} ml-auto min-h-12`}
                    >
                      Remover<span className="sr-only"> o produto {i + 1}</span>
                    </button>
                  </div>
                  {!ok && (
                    <p role="alert" className="text-sm font-medium text-erro">
                      Quantidade inválida: use um número de 1 a {LIMITE_QUANTIDADE_INFORMADA}.
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {linhas.length > 0 && (
          <p role="status" className="text-sm font-semibold">
            Total: {total} {total === 1 ? 'unidade' : 'unidades'}
          </p>
        )}
      </div>

      {canal !== 'MERCADO_LIVRE' && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-pedido`} className={ROTULO}>
            Número do pedido (opcional, extra)
          </label>
          <input id={`${id}-pedido`} name="pedido" maxLength={60} autoComplete="off" spellCheck={false} className={`${CAMPO} font-mono`} />
          <span className="text-xs text-texto-2">Só fica anotado para o Gestor; não liga o pacote a nenhuma devolução.</span>
        </div>
      )}

      <p className={ALERTA_ATENCAO}>Só o Mercado Livre tem conexão automática: este pacote não consulta nenhum marketplace.</p>

      <button type="submit" disabled={!podeRegistrar} className={`${BOTAO_PRIMARIO} min-h-14 w-full text-lg`}>
        {pendente ? 'Registrando…' : 'Registrar chegada e conferir'}
      </button>
      <button type="submit" name="semProdutos" value="1" formNoValidate disabled={pendente} className={`${BOTAO_SECUNDARIO} min-h-12 w-full`}>
        Registrar sem informar produtos (o Gestor liga depois)
      </button>
      <button
        type="button"
        disabled={pendente}
        onClick={() => {
          if (!cedoDemais()) aoVoltar();
        }}
        className={`${BOTAO_SECUNDARIO} min-h-11 w-full`}
      >
        Voltar
      </button>
    </form>
  );
}
