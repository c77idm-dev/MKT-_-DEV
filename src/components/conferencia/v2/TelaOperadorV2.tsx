'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ListaErros } from '@/components/ListaErros';
import { ALERTA_ATENCAO, BOTAO_PERIGO, BOTAO_PRIMARIO, BOTAO_SECUNDARIO, LINK_VOLTAR } from '@/components/estilos';
import { comprimirFoto } from '@/components/midia/comprimirFoto';
import { novoIdCliente } from '@/components/midia/idCliente';
import { useFilaEnvios } from '@/components/midia/useFilaEnvios';
import { Selo } from '@/components/Selo';
import { formatarDataHora } from '@/lib/formatar';
import type { ProdutoCandidato } from '@/modules/catalogo/codigo-lido';
import type { ResultadoEan } from '@/modules/conferencia/itens';
import type { ItemConferencia } from '@/modules/conferencia/leitura';
import { videoExigido } from '@/modules/conferencia/regras';
import {
  contagemFotosV2,
  destinoDoPacote,
  entradaV2DoItem,
  fotosExigidasV2,
  pendenciasDoEnvio,
  ROTULO_DESTINO_PACOTE,
  type EntradaItemV2,
} from '@/modules/conferencia/regras-v2';
import type { VideoObrigatorio } from '@/modules/configuracoes/dominio';
import { ROTULO_DESTINO, ROTULO_MOTIVO, type Canal } from '@/modules/devolucoes/dominio';
import { ROTULO_CANAL } from '@/modules/devolucoes/dominio';
import { DESCRICAO_EVIDENCIA, FOTOS_DO_PACOTE_V2, LIMITE_FOTOS_V2, LIMITE_VIDEO_BYTES, ROTULO_EVIDENCIA, type FotoDoPacoteV2, type TipoEvidencia } from '@/modules/midia/dominio';
import type { TomSelo } from '@/modules/devolucoes/selos';
import { estadoDoSlot, evidenciasQueContam, type EvidenciaServidor } from '../estadoSlot';
import { BarraProgresso, SlotEvidencia } from '../SlotEvidencia';
import type { RespostaAcao } from '../tipos';
import { GradeFotos12, vagaTirada } from './GradeFotos12';
import { UnidadeV2 } from './UnidadeV2';

export type AcoesOperadorV2 = {
  salvarItem: (devolucaoId: string, itemId: string, entrada: EntradaItemV2) => Promise<RespostaAcao>;
  registrarEan: (devolucaoId: string, itemId: string, lido: string | null, escolhidoId?: string) => Promise<RespostaAcao<{ resultado: ResultadoEan }>>;
  enviar: (devolucaoId: string, codigo: string, opcoes: { semDefeito?: boolean }) => Promise<RespostaAcao<{ destino: string }>>;
  desistir: (devolucaoId: string, codigo: string) => Promise<RespostaAcao<{ destino: string }>>;
  editarUnidade: (devolucaoId: string, itemId: string, dadosVersao: number, entrada: EntradaItemV2) => Promise<RespostaAcao<{ dadosVersao: number; voltouParaAnalise: boolean }>>;
  guardar: (devolucaoId: string, codigo: string, versoes: { dadosVersao: number; decisaoVersao: number }) => Promise<RespostaAcao<{ destino: string }>>;
};

export type DevolucaoOperadorV2 = {
  id: string;
  codigo: string;
  rastreio: string | null;
  canal: Canal | null;
  empresaId: string | null;
  empresaNome: string | null;
  dadosVersao: number;
  decisaoVersao: number;
  enviadaAnaliseEm: Date | null;
  analisadaEm: Date | null;
  analisadaPorNome: string | null;
  analiseObservacao: string | null;
  editadaAposDecisaoEm: Date | null;
  correcaoPedidaMotivo: string | null;
  /** Passou do dia da decisão sem guardar (R11-b). */
  vencida: boolean;
};

/** Conferência (EM_CONFERENCIA com a trava), aguardando o Gestor (edição) ou decidida (guardar e editar). */
export type ModoOperadorV2 = 'conferencia' | 'aguardando' | 'guardar';

type Props = {
  modo: ModoOperadorV2;
  devolucao: DevolucaoOperadorV2;
  itens: ItemConferencia[];
  evidencias: EvidenciaServidor[];
  videoObrigatorio: VideoObrigatorio;
  /** (extra, 11/12) O quadro "Motivo do cliente" (montado no servidor), logo abaixo do código. */
  quadroMotivo?: ReactNode;
  acoes: AcoesOperadorV2;
};

const ID_ERROS = 'erros-operador-v2';
const SEM_REDE = 'Sem conexão. Tente de novo quando a internet voltar.';
/** R9-8: foto com menos de ~800 px de largura é aceita, com o aviso para refazer. */
const LARGURA_MINIMA = 800;

const TOM_DESTINO: Record<ReturnType<typeof destinoDoPacote>, TomSelo> = { BOM: 'bom', PROBLEMA: 'erro', MISTA: 'atencao', AUSENTE: 'neutro' };

async function larguraDaFoto(arquivo: Blob): Promise<number | null> {
  try {
    const b = await createImageBitmap(arquivo, { imageOrientation: 'from-image' });
    const largura = b.width;
    b.close();
    return largura;
  } catch {
    return null;
  }
}

function leituraInicial(i: ItemConferencia): ResultadoEan | null {
  if (!i.eanLido) return null;
  const pelaSku = i.codigoUsado === 'SKU' || i.codigoUsado === 'DESCONHECIDO' ? ({ codigoUsado: i.codigoUsado } as const) : {};
  return i.divergente
    ? { situacao: 'diverge', produtoRecebido: i.produtoRecebido, sugerirMotivo: 'DIVERGENTE', ...pelaSku }
    : { situacao: 'confere', produtoRecebido: i.produtoRecebido, sugerirMotivo: null, ...pelaSku };
}

const iguais = (a: EntradaItemV2, b: EntradaItemV2) =>
  a.serial === b.serial && a.loteFabricacao === b.loteFabricacao && a.validade === b.validade && a.observacao === b.observacao && a.ausente === b.ausente;

/**
 * (extra, E34) A tela do Operador no fluxo novo (protótipo aprovado, quadros "Fotos" e "Guardar"; celular primeiro):
 * - conferência: as 12 fotos (barra "n de 12"), os dados de cada unidade (sem destino) e o Vídeo de Prova; "Enviar para o
 *   Gestor analisar" fica desabilitado enquanto falta foto ou há foto na fila do aparelho ("N fotos ainda na fila (sem sinal)");
 * - aguardando o Gestor: ainda dá para refazer fotos e editar os dados (cada edição avisa o Gestor);
 * - decidida: a decisão do Gestor, a foto do produto guardado e "Guardei no estoque"; editar depois da decisão avisa o Gestor
 *   e bloqueia o "Guardei" até ele confirmar; passou do dia da decisão, o aviso é vermelho.
 */
export function TelaOperadorV2({ modo, devolucao, itens, evidencias, videoObrigatorio, quadroMotivo, acoes }: Props) {
  const router = useRouter();
  const atualizar = useCallback(() => {
    if (navigator.onLine) router.refresh();
  }, [router]);
  const { envios, concluidos, adicionar, tentarDeNovo } = useFilaEnvios(devolucao.id, atualizar);
  const [erros, setErros] = useState<string[]>([]);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [semDefeito, setSemDefeito] = useState(false);
  const [baixaResolucao, setBaixaResolucao] = useState<ReadonlySet<FotoDoPacoteV2>>(() => new Set());
  const [editando, setEditando] = useState(modo !== 'guardar');
  const [confirmarDesistencia, setConfirmarDesistencia] = useState(false);
  const [salvandoItem, setSalvandoItem] = useState<string | null>(null);
  // A versão dos dados que a tela mostra (R9-8): a da página (renovada a cada atualização) ou a que a última edição devolveu.
  const [versaoLocal, setVersaoLocal] = useState({ daPagina: devolucao.dadosVersao, valor: devolucao.dadosVersao });
  const dadosVersao = versaoLocal.daPagina === devolucao.dadosVersao ? versaoLocal.valor : devolucao.dadosVersao;

  // O que o servidor já tem de cada unidade (para o "Salvar" e para não repetir o que não mudou).
  const [salvos, setSalvos] = useState<Record<string, EntradaItemV2>>(() => Object.fromEntries(itens.map((i) => [i.id, entradaV2DoItem(i)])));
  const salvosRef = useRef(salvos);
  const [valores, setValores] = useState<Record<string, EntradaItemV2>>(() => ({ ...salvos }));
  const valoresRef = useRef(valores);
  const [leituras, setLeituras] = useState<Record<string, ResultadoEan | null>>(() => Object.fromEntries(itens.map((i) => [i.id, leituraInicial(i)])));
  // (extra) O SKU lido casa com mais de um produto: a lista para escolher (nada foi conferido ainda).
  const [escolha, setEscolha] = useState<{ itemId: string; lido: string; candidatos: ProdutoCandidato[] } | null>(null);

  // Mídia processando: pede os dados de novo de tempos em tempos (como na conferência da v1).
  const processando = evidencias.some((e) => e.situacao === 'RECEBIDA' || e.situacao === 'PROCESSANDO') || concluidos.some((c) => !evidencias.some((e) => e.id === c.evidenciaId));
  useEffect(() => {
    if (!processando) return;
    const relogio = window.setInterval(atualizar, 5_000);
    return () => window.clearInterval(relogio);
  }, [processando, atualizar]);
  useEffect(() => {
    if (erros.length === 0) return;
    const caixa = document.getElementById(ID_ERROS);
    caixa?.focus();
    caixa?.scrollIntoView({ block: 'center' });
  }, [erros]);

  const fonte = { envios, concluidos, evidencias };
  const slot = (tipo: TipoEvidencia) => estadoDoSlot({ tipo, itemId: null }, fonte);
  const contam = evidenciasQueContam(evidencias, concluidos).filter((e) => e.itemId === null);
  const tiradas = FOTOS_DO_PACOTE_V2.filter((t) => vagaTirada(slot(t)));
  const contagem = contagemFotosV2(tiradas.map((tipo) => ({ tipo })));
  const itensRegra = itens.map((i) => ({ id: i.id, unidade: i.unidade, destino: null, motivo: valores[i.id].ausente ? ('AUSENTE' as const) : null }));
  const defeitoVazio = !vagaTirada(slot('PROD_DEFEITO'));
  const falta = pendenciasDoEnvio({ fotos: contam, itens: itensRegra, videoObrigatorio, semDefeito: semDefeito && defeitoVazio });
  const exigidas = new Set<TipoEvidencia>(fotosExigidasV2({ itens: itensRegra, semDefeito: semDefeito && defeitoVazio }));
  const naFila = envios.length;
  const semSinal = envios.some((e) => e.estado === 'erro' || (e.estado === 'pendente' && e.tentativas > 0));
  // Subiu mas ainda não está pronta no servidor (inclusive a que esta tela acabou de enviar e a página ainda não mostra).
  const processandoExigidas = FOTOS_DO_PACOTE_V2.filter((t) => {
    const e = slot(t);
    return exigidas.has(t) && e.tipo === 'enviada' && !e.pronta;
  }).length;
  const exigeVideo = videoExigido(videoObrigatorio, itensRegra);
  const editada = devolucao.editadaAposDecisaoEm !== null;

  async function escolher(tipo: TipoEvidencia, arquivo: File) {
    setErros([]);
    const foto = tipo !== 'VIDEO_PROVA';
    if (!foto && arquivo.size > LIMITE_VIDEO_BYTES) {
      setErros(['Vídeo grande demais (máximo 300 MB). Grave em 1080p, com até 2 minutos.']);
      return;
    }
    try {
      if (foto && (FOTOS_DO_PACOTE_V2 as readonly string[]).includes(tipo)) {
        const largura = await larguraDaFoto(arquivo);
        setBaixaResolucao((atual) => {
          const novo = new Set(atual);
          if (largura !== null && largura < LARGURA_MINIMA) novo.add(tipo as FotoDoPacoteV2);
          else novo.delete(tipo as FotoDoPacoteV2);
          return novo;
        });
      }
      await adicionar({
        idCliente: novoIdCliente(),
        itemId: null,
        tipo,
        nome: foto ? `${tipo.toLowerCase()}.jpg` : arquivo.name || 'video.mp4',
        tipoConteudo: foto ? 'image/jpeg' : arquivo.type || 'video/mp4',
        arquivo: foto ? await comprimirFoto(arquivo) : arquivo,
      });
    } catch {
      setErros([`Não foi possível ler este arquivo. Tire a foto ${ROTULO_EVIDENCIA[tipo]} de novo pela câmera.`]);
    }
  }

  function marcarSalvo(itemId: string, entrada: EntradaItemV2) {
    salvosRef.current = { ...salvosRef.current, [itemId]: entrada };
    setSalvos(salvosRef.current);
  }

  function mudar(itemId: string, parcial: Partial<EntradaItemV2>) {
    valoresRef.current = { ...valoresRef.current, [itemId]: { ...valoresRef.current[itemId], ...parcial } };
    setValores(valoresRef.current);
  }

  /** Na conferência: salva ao sair do campo (sem rede, fica na tela e vai no envio). */
  async function salvarNaConferencia(itemId: string, valor?: EntradaItemV2): Promise<'ok' | 'sem_rede' | 'erro'> {
    const entrada = valor ?? valoresRef.current[itemId];
    if (iguais(entrada, salvosRef.current[itemId])) return 'ok';
    try {
      const r = await acoes.salvarItem(devolucao.id, itemId, entrada);
      if (!r.ok) {
        setErros(r.erros);
        return 'erro';
      }
      marcarSalvo(itemId, entrada);
      return 'ok';
    } catch {
      setAviso('Sem conexão: o que você preencheu fica nesta tela e é salvo quando a internet voltar (no mais tardar, ao enviar).');
      return 'sem_rede';
    }
  }

  /** Depois do envio: cada unidade salva pelo botão, com a versão dos dados que a tela mostrou. */
  async function salvarEdicao(itemId: string) {
    setErros([]);
    setSalvandoItem(itemId);
    try {
      const entrada = valoresRef.current[itemId];
      const r = await acoes.editarUnidade(devolucao.id, itemId, dadosVersao, entrada);
      if (!r.ok) {
        setErros(r.erros);
        return;
      }
      marcarSalvo(itemId, entrada);
      setVersaoLocal({ daPagina: devolucao.dadosVersao, valor: r.dadosVersao });
      setAviso(r.voltouParaAnalise ? 'A troca de "ausente" voltou a devolução para o Gestor decidir de novo.' : 'Unidade salva. O Gestor foi avisado da edição.');
      router.refresh();
    } catch {
      setErros([SEM_REDE]);
    } finally {
      setSalvandoItem(null);
    }
  }

  async function conferirEan(itemId: string, lido: string | null, escolhidoId?: string) {
    setErros([]);
    try {
      const r = await (escolhidoId === undefined ? acoes.registrarEan(devolucao.id, itemId, lido) : acoes.registrarEan(devolucao.id, itemId, lido, escolhidoId));
      if (!r.ok) {
        setErros(r.erros);
        return;
      }
      if (r.resultado.situacao === 'escolher') {
        setEscolha({ itemId, lido: lido ?? '', candidatos: r.resultado.candidatos ?? [] });
        return;
      }
      setEscolha(null);
      setLeituras((l) => ({ ...l, [itemId]: r.resultado }));
    } catch {
      setErros(['Sem conexão: a leitura do código precisa de internet. Tente de novo quando a conexão voltar.']);
    }
  }

  async function enviar() {
    setErros([]);
    setOcupado(true);
    try {
      for (const i of itens) {
        const r = await salvarNaConferencia(i.id);
        if (r === 'sem_rede') {
          setErros([SEM_REDE]);
          return;
        }
        if (r !== 'ok') return;
      }
      const r = await acoes.enviar(devolucao.id, devolucao.codigo, { semDefeito: semDefeito && defeitoVazio });
      if (r.ok) {
        router.push(r.destino);
        return;
      }
      setErros(r.erros);
    } catch {
      setErros([SEM_REDE]);
    } finally {
      setOcupado(false);
    }
  }

  async function desistir() {
    if (envios.some((e) => e.estado !== 'erro')) {
      setErros(['Aguarde: ainda há fotos subindo. Desista depois que terminarem.']);
      return;
    }
    setOcupado(true);
    try {
      const r = await acoes.desistir(devolucao.id, devolucao.codigo);
      if (r.ok) {
        router.push(r.destino);
        return;
      }
      setErros(r.erros);
    } catch {
      setErros([SEM_REDE]);
    } finally {
      setOcupado(false);
    }
  }

  async function guardar() {
    setErros([]);
    setOcupado(true);
    try {
      const r = await acoes.guardar(devolucao.id, devolucao.codigo, { dadosVersao, decisaoVersao: devolucao.decisaoVersao });
      if (r.ok) {
        router.push(r.destino);
        return;
      }
      setErros(r.erros);
      router.refresh();
    } catch {
      setErros([SEM_REDE]);
    } finally {
      setOcupado(false);
    }
  }

  // O que trava o "Enviar" (R9-8): a fila do aparelho primeiro, depois o que falta, depois o processamento.
  const motivoSemEnvio =
    naFila > 0
      ? semSinal
        ?`${naFila} ${naFila === 1 ? 'foto ainda na fila' : 'fotos ainda na fila'} (sem sinal)`
        : `Aguarde: ${naFila} ${naFila === 1 ? 'foto subindo' : 'fotos subindo'}.`
      : falta.length > 0
        ? falta.length === 1
          ? `Falta: ${falta[0]}.`
          : `Faltam ${falta.length} itens para enviar (fotos ou vídeo).`
        : processandoExigidas > 0
          ? `Aguarde: ${processandoExigidas} ${processandoExigidas === 1 ? 'foto sendo processada' : 'fotos sendo processadas'}.`
          : null;

  const slotGuardado = slot('GUARDADO');
  const guardadoTirado = slotGuardado.tipo === 'enviada';
  const motivoSemGuardar = editada
    ? 'Você editou depois da decisão: aguarde o Gestor confirmar a edição.'
    : envios.length > 0
      ? 'Aguarde: a foto ainda está subindo.'
      : !guardadoTirado
        ? 'Tire a foto do produto guardado no estoque.'
        : null;

  const destinoPacote = destinoDoPacote(itens);
  const empresa = devolucao.empresaNome ? `${devolucao.empresaNome} · ` : '';
  const canal = devolucao.canal ? `${ROTULO_CANAL[devolucao.canal]} · ` : '';
  const produto = itens[0]?.descricao ?? itens[0]?.sku ?? 'Sem itens';
  const voltar = devolucao.empresaId ? `/bancada?empresa=${devolucao.empresaId}` : '/bancada';

  return (
    // (extra, 08/12) No computador (lg), duas colunas: as fotos à esquerda; os dados das unidades, o vídeo e o envio à
    // direita. Abaixo de lg nada muda (as classes são só lg:, e o div da direita é `contents`).
    <div className="flex flex-col gap-4 lg:grid lg:grid-cols-2 lg:items-start lg:gap-x-8">
      <div className="flex flex-col gap-1 lg:col-span-2">
        <Link href={voltar} className={`${LINK_VOLTAR} self-start`}>
          ← Bancada
        </Link>
        <h1 className="font-mono text-xl font-bold">{devolucao.codigo}</h1>
        <p className="break-words text-sm text-texto-2">{`${empresa}${canal}${produto} · ${itens.length} un.`}</p>
        {devolucao.rastreio && <p className="break-all font-mono text-xs text-texto-2">{devolucao.rastreio}</p>}
      </div>
      {quadroMotivo}

      {modo === 'conferencia' && devolucao.correcaoPedidaMotivo && (
        <p role="note" className={`${ALERTA_ATENCAO} lg:col-span-2`}>
          <span className="font-semibold">O Gestor pediu correção: </span>
          {devolucao.correcaoPedidaMotivo}
        </p>
      )}
      {modo === 'aguardando' && (
        <p className="rounded-lg bg-destaque-suave px-3 py-2 text-sm font-medium text-destaque lg:col-span-2">
          {`Enviada para o Gestor${devolucao.enviadaAnaliseEm ? ` em ${formatarDataHora(devolucao.enviadaAnaliseEm)}` : ''}. Ainda dá para editar as fotos e os dados enquanto o Gestor não decidiu.`}
        </p>
      )}

      {modo === 'guardar' && (
        <section aria-labelledby="titulo-decisao" className={`flex flex-col gap-2 rounded-2xl border-2 p-4 lg:col-start-1 ${devolucao.vencida ? 'border-erro bg-erro-suave' : 'border-bom bg-bom-suave'}`}>
          <h2 id="titulo-decisao" className="text-sm font-semibold text-texto-2">
            O Gestor decidiu
          </h2>
          <p className="text-2xl font-extrabold">
            <Selo texto={ROTULO_DESTINO_PACOTE[destinoPacote]} tom={TOM_DESTINO[destinoPacote]} />
          </p>
          {destinoPacote === 'MISTA' && (
            <ul className="text-sm">
              {itens.map((i) => (
                <li key={i.id}>{`Unidade ${i.unidade}: ${i.motivo === 'AUSENTE' ? 'ausente' : i.destino ? `${ROTULO_DESTINO[i.destino]}${i.motivo ? ` (${ROTULO_MOTIVO[i.motivo]})` : ''}` : 'sem decisão'}`}</li>
              ))}
            </ul>
          )}
          <p className="text-sm">
            {`Decidido${devolucao.analisadaPorNome ? ` por ${devolucao.analisadaPorNome}` : ''}${devolucao.analisadaEm ? ` · ${formatarDataHora(devolucao.analisadaEm)}` : ''}.`}
            {devolucao.analiseObservacao && ` Obs.: "${devolucao.analiseObservacao}"`}
          </p>
          {devolucao.vencida && (
            <p role="alert" className="font-semibold text-erro">
              Guarde hoje: passou do dia da decisão.
            </p>
          )}
        </section>
      )}

      {aviso && (
        <p role="status" className={`${ALERTA_ATENCAO} lg:col-span-2`}>
          {aviso}
        </p>
      )}
      <ListaErros erros={erros} id={ID_ERROS} className="lg:col-span-2" />

      {modo === 'guardar' && (
        <section aria-labelledby="titulo-guardar" className="flex flex-col gap-3 lg:col-start-2">
          <h2 id="titulo-guardar" className="text-lg font-bold">
            Guardar no estoque
          </h2>
          <SlotEvidencia
            titulo={ROTULO_EVIDENCIA.GUARDADO}
            descricao={`${DESCRICAO_EVIDENCIA.GUARDADO}. Obrigatória para confirmar.`}
            estado={slotGuardado}
            aoEscolher={(a) => void escolher('GUARDADO', a)}
            aoTentarDeNovo={(idCliente) => void tentarDeNovo(idCliente)}
          />
          {editada && <p className={ALERTA_ATENCAO}>Você editou depois da decisão: o Gestor precisa confirmar antes de guardar.</p>}
          <button
            type="button"
            onClick={() => void guardar()}
            disabled={ocupado || motivoSemGuardar !== null}
            aria-describedby="motivo-guardar"
            className="inline-flex min-h-16 w-full items-center justify-center rounded-2xl bg-bom px-5 text-lg font-extrabold text-white disabled:opacity-60"
          >
            {ocupado ? 'Guardando…' : 'Guardei no estoque'}
          </button>
          <p id="motivo-guardar" className="text-center text-[13px] text-texto-2">
            {motivoSemGuardar ?? 'Confirme só depois de pôr o produto no lugar.'}
          </p>
        </section>
      )}

      <section aria-labelledby="titulo-fotos" className="flex flex-col gap-3 lg:col-start-1">
        <div className="flex items-center justify-between gap-2">
          <h2 id="titulo-fotos" className="text-lg font-bold">
            {modo === 'guardar' ? 'O que eu mandei' : 'Fotos do pacote'}
          </h2>
          {modo === 'guardar' && (
            <button type="button" onClick={() => setEditando((e) => !e)} aria-expanded={editando} className={`${BOTAO_SECUNDARIO} min-h-11`}>
              {editando ? 'Fechar a edição' : 'Editar fotos e dados'}
            </button>
          )}
        </div>
        <div className="rounded-xl border border-borda bg-superficie p-3">
          <div className="mb-2 flex justify-between text-sm">
            <span>Fotos tiradas</span>
            <span className="font-bold">{`${contagem.total} de ${LIMITE_FOTOS_V2}`}</span>
          </div>
          <BarraProgresso valor={contagem.total / LIMITE_FOTOS_V2} rotulo={`Fotos tiradas: ${contagem.total} de ${LIMITE_FOTOS_V2}`} />
        </div>
        {modo === 'guardar' && editando && (
          <p className={ALERTA_ATENCAO}>Depois da decisão, a edição fica no histórico, o Gestor é avisado e o &quot;Guardei&quot; espera ele confirmar.</p>
        )}
        {editando && (
          <GradeFotos12
            estadoDe={slot}
            baixaResolucao={baixaResolucao}
            desabilitada={ocupado}
            aoEscolher={(tipo, a) => void escolher(tipo, a)}
            aoTentarDeNovo={(idCliente) => void tentarDeNovo(idCliente)}
            extraDefeito={
              modo === 'conferencia' &&
              defeitoVazio && (
                <label className="flex min-h-11 items-center gap-3 text-[15px]">
                  <input type="checkbox" checked={semDefeito} onChange={(e) => setSemDefeito(e.target.checked)} className="size-5 accent-[var(--color-destaque)]" />
                  Sem defeito (nenhuma unidade tem defeito: dispensa a foto Defeito)
                </label>
              )
            }
          />
        )}
        {editando && <p className="text-[13px] text-texto-2">Foto ruim? Toque nela para tirar de novo.</p>}
      </section>

      <div className="contents lg:col-start-2 lg:flex lg:flex-col lg:gap-4">
        {editando && (
          <section aria-labelledby="titulo-unidades" className="flex flex-col gap-3">
            <h2 id="titulo-unidades" className="text-lg font-bold">
              {itens.length === 1 ? 'Dados da unidade' : `Dados das ${itens.length} unidades`}
            </h2>
            {itens.map((i) => (
              <UnidadeV2
                key={i.id}
                item={i}
                valor={valores[i.id]}
                modo={modo === 'conferencia' ? 'conferencia' : 'edicao'}
                ean={
                  modo === 'conferencia'
                    ? {
                        leitura: leituras[i.id],
                        aoConferir: (lido) => void conferirEan(i.id, lido),
                        escolha:
                          escolha && escolha.itemId === i.id
                            ? {
                                lido: escolha.lido,
                                candidatos: escolha.candidatos,
                                aoEscolher: (produtoId) => void conferirEan(i.id, escolha.lido, produtoId),
                                aoCancelar: () => setEscolha(null),
                              }
                            : null,
                      }
                    : undefined
                }
                aoMudar={(parcial) => mudar(i.id, parcial)}
                aoSalvar={(valor) => {
                  if (modo === 'conferencia') void salvarNaConferencia(i.id, valor);
                  else void salvarEdicao(i.id);
                }}
                alterada={!iguais(valores[i.id], salvos[i.id])}
                salvando={salvandoItem === i.id}
              />
            ))}
          </section>
        )}

        {modo === 'conferencia' && (
          <section aria-labelledby="titulo-video" className="flex flex-col gap-3">
            <h2 id="titulo-video" className="text-lg font-bold">
              Vídeo de Prova
            </h2>
            <p className="text-[15px] text-texto-2">
              {exigeVideo ? 'Obrigatório nesta devolução.' : 'Opcional nesta devolução.'} Um vídeo contínuo, sem cortes, mostrando o teste de funcionamento ou o
              defeito. Grave em 1080p, com até 2 minutos.
            </p>
            <SlotEvidencia
              video
              titulo={ROTULO_EVIDENCIA.VIDEO_PROVA}
              descricao={DESCRICAO_EVIDENCIA.VIDEO_PROVA}
              estado={slot('VIDEO_PROVA')}
              opcional={!exigeVideo}
              aoEscolher={(a) => void escolher('VIDEO_PROVA', a)}
              aoTentarDeNovo={(idCliente) => void tentarDeNovo(idCliente)}
            />
          </section>
        )}

        {modo === 'conferencia' && (
          <>
            {falta.length > 1 && (
              <ul aria-label="O que falta para enviar" className="list-disc pl-5 text-sm text-texto-2">
                {falta.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            )}
            <div className="flex flex-col gap-2">
              {confirmarDesistencia ? (
                <div className={`${ALERTA_ATENCAO} flex flex-col gap-2`}>
                  <p className="text-[15px]">A devolução volta para &quot;Aguardando conferência&quot;. O que já foi feito fica guardado.</p>
                  <button type="button" onClick={() => void desistir()} disabled={ocupado} className={BOTAO_PERIGO}>
                    {ocupado ? 'Desistindo…' : 'Confirmar desistência'}
                  </button>
                  <button type="button" onClick={() => setConfirmarDesistencia(false)} disabled={ocupado} className={BOTAO_SECUNDARIO}>
                    Continuar conferindo
                  </button>
                </div>
              ) : (
                <button type="button" onClick={() => setConfirmarDesistencia(true)} className={BOTAO_PERIGO}>
                  Desistir da conferência
                </button>
              )}
            </div>
            {/* Rodapé fixo logo acima da barra de abas (no computador, no fim da página; extra, 08/12: dentro da coluna). */}
            <div className="acima-barra sticky z-20 -mx-4 flex flex-col gap-1 border-t border-borda bg-superficie/95 px-4 py-3 sm:-mx-8 sm:px-8 lg:mx-0 lg:rounded-xl lg:border">
              <button
                type="button"
                onClick={() => void enviar()}
                disabled={ocupado || motivoSemEnvio !== null}
                aria-describedby="motivo-envio"
                className={`${BOTAO_PRIMARIO} min-h-14 w-full text-lg`}
              >
                {ocupado ? 'Enviando…' : 'Enviar para o Gestor analisar'}
              </button>
              <p id="motivo-envio" className={`text-center text-[13px] ${motivoSemEnvio ? 'text-atencao' : 'text-texto-2'}`}>
                {motivoSemEnvio ?? 'Tudo pronto: o Gestor decide Bom ou Problema.'}
              </p>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
