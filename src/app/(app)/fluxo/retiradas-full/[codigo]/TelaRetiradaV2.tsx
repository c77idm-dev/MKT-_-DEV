'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import { DICA_EAN_OU_SKU, EscolhaDoProduto } from '@/components/conferencia/EscolhaDoProduto';
import { LeitorCodigo } from '@/components/conferencia/LeitorCodigo';
import { SlotEvidencia } from '@/components/conferencia/SlotEvidencia';
import { estadoDoSlot, type EvidenciaServidor } from '@/components/conferencia/estadoSlot';
import type { RespostaAcao } from '@/components/conferencia/tipos';
import { vagaTirada } from '@/components/conferencia/v2/GradeFotos12';
import { ALERTA_ATENCAO, BOTAO_PRIMARIO, BOTAO_SECUNDARIO, CAMPO, CARTAO, ROTULO } from '@/components/estilos';
import { ListaErros } from '@/components/ListaErros';
import { comprimirFoto } from '@/components/midia/comprimirFoto';
import { novoIdCliente } from '@/components/midia/idCliente';
import { useFilaEnvios } from '@/components/midia/useFilaEnvios';
import { rotuloDoItemRetirada } from '@/components/retiradas/rotuloItem';
import { formatarDataHora, formatarDiaMes } from '@/lib/formatar';
import type { ProdutoCandidato } from '@/modules/catalogo/codigo-lido';
import type { VideoObrigatorio } from '@/modules/configuracoes/dominio';
import { DESCRICAO_EVIDENCIA, FOTOS_DO_PACOTE_V2, LIMITE_VIDEO_BYTES, ROTULO_EVIDENCIA, type FotoDoPacoteV2, type TipoEvidencia } from '@/modules/midia/dominio';
import type { ItemRetiradaVista } from '@/modules/retiradas/consultas';
import type { MotivoDoItem } from '@/modules/retiradas/motivo-do-pedido';
import { TAMANHO_DESCRICAO } from '@/modules/retiradas/dominio';
import { fotosExigidasDoItem, pendenciasDoEnvioRetirada, videoExigidoNaRetirada } from '@/modules/retiradas/regras-v2';
import type { ResultadoAcaoRetirada } from './acoes';
import { EtiquetaAmarela, type AcoesEtiquetaAmarela } from './EtiquetaAmarela';
import { ItemRetiradaV2 } from './ItemRetiradaV2';
import { ID_ERROS_PAINEL, PainelFotosItem } from './PainelFotosItem';
import { AVISO_RETIRADA_FLUXO_NOVO } from '../aviso';

export type AcoesRetiradaV2 = {
  bipar: (retiradaId: string, ean: string, descricao: string | null, escolhidoId?: string) => Promise<ResultadoAcaoRetirada>;
  quantidade: (retiradaId: string, itemId: string, delta: 1 | -1) => Promise<ResultadoAcaoRetirada>;
  remover: (retiradaId: string, itemId: string) => Promise<ResultadoAcaoRetirada>;
  separar: (retiradaId: string, itemId: string, quantidade: number) => Promise<ResultadoAcaoRetirada>;
  juntar: (retiradaId: string, itemId: string) => Promise<ResultadoAcaoRetirada>;
  semDefeito: (retiradaId: string, itemId: string, semDefeito: boolean) => Promise<ResultadoAcaoRetirada>;
  /** (extra, 14/12) O pedido da etiqueta amarela do item (vazio tira). */
  pedido: (retiradaId: string, itemId: string, pedido: string) => Promise<ResultadoAcaoRetirada>;
  /** D19: a retirada só com chegadas da etiqueta amarela conclui direto. */
  concluir: (retiradaId: string) => Promise<ResultadoAcaoRetirada>;
  enviar: (retiradaId: string, codigo: string) => Promise<RespostaAcao<{ destino: string }>>;
  guardar: (retiradaId: string, codigo: string, versoes: { dadosVersao: number; decisaoVersao: number }) => Promise<RespostaAcao<{ destino: string }>>;
  etiquetaAmarela: AcoesEtiquetaAmarela;
};

export type RetiradaOperadorV2 = {
  id: string;
  codigo: string;
  codigoEtiqueta: string;
  dadosVersao: number;
  decisaoVersao: number;
  enviadaAnaliseEm: Date | null;
  analisadaEm: Date | null;
  analisadaPorNome: string | null;
  analiseObservacao: string | null;
  editadaAposDecisaoEm: Date | null;
  correcaoPedidaMotivo: string | null;
  /** Passou do dia da decisão sem guardar (D6): vermelho. */
  vencida: boolean;
};

/** Aberta (bipar, fotografar, enviar), aguardando o Gestor (só refazer fotos) ou decidida (guardar). */
export type ModoRetiradaV2 = 'aberta' | 'aguardando' | 'guardar';

type Props = {
  modo: ModoRetiradaV2;
  retirada: RetiradaOperadorV2;
  itensIniciais: ItemRetiradaVista[];
  semDefeitoInicial: string[];
  chegadasEtiquetaAmarelaIniciais: number;
  evidencias: EvidenciaServidor[];
  /** (extra, 11/12) Configurações › Conferência e mídias: com "Sempre", cada item precisa do seu Vídeo de Prova. */
  videoObrigatorio: VideoObrigatorio;
  /** (extra, 14/12) O "Motivo do cliente" dos itens com o pedido da etiqueta amarela (pelo id do item). */
  motivosIniciais?: Record<string, MotivoDoItem>;
  acoes: AcoesRetiradaV2;
};

const ID_ERROS = 'erros-retirada-v2';
const SEM_REDE = 'Sem conexão. Tente de novo quando a internet voltar.';
/** Como na devolução (R9-8 da E34): foto com menos de ~800 px de largura é aceita, com o aviso para refazer. */
const LARGURA_MINIMA = 800;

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

const mesmoProduto = (a: ItemRetiradaVista, b: ItemRetiradaVista) =>
  a.produtoId !== null ? a.produtoId === b.produtoId : b.produtoId === null && a.eanLido === b.eanLido;

/**
 * (extra, E35, §6 e §9.1) A retirada do Full no fluxo novo, para o Operador (celular primeiro):
 * - Aberta: foto da etiqueta, bipar, itens em cartões com "Fotos n de 12" e o painel das 12 de cada item ("Sem defeito"), e o
 *   rodapé preso "Enviar para o Gestor analisar", desabilitado com a lista do que falta e a fila do aparelho;
 * - (extra, 11/12) cada item tem o seu Vídeo de Prova, no painel das fotos; obrigatório ou opcional pela configuração;
 * - aguardando o Gestor: só leitura dos itens; refazer foto avisa o Gestor;
 * - decidida: a decisão por item, a observação, a foto do produto guardado e "Guardei no estoque" (vermelho depois do dia).
 */
export function TelaRetiradaV2({
  modo,
  retirada,
  itensIniciais,
  semDefeitoInicial,
  chegadasEtiquetaAmarelaIniciais,
  evidencias,
  videoObrigatorio,
  motivosIniciais = {},
  acoes,
}: Props) {
  const router = useRouter();
  const atualizar = useCallback(() => {
    if (navigator.onLine) router.refresh();
  }, [router]);
  const { envios, concluidos: concluidosDaFila, adicionar, tentarDeNovo, descartar } = useFilaEnvios(retirada.id, atualizar, 'retirada');
  const [itens, setItens] = useState(itensIniciais);
  // (revisão da integração) As fotos enviadas nesta tela de um item que foi removido ou juntado somem do servidor com ele:
  // sem este filtro, a tela pediria os dados de novo a cada 5 s até sair da página.
  const concluidos = concluidosDaFila.filter((c) => c.itemId === null || itens.some((i) => i.id === c.itemId));
  const [semDefeito, setSemDefeito] = useState<ReadonlySet<string>>(() => new Set(semDefeitoInicial));
  const [motivos, setMotivos] = useState(motivosIniciais);
  const [chegadas, setChegadas] = useState(chegadasEtiquetaAmarelaIniciais);
  const [painel, setPainel] = useState<string | null>(null);
  const [erros, setErros] = useState<string[]>([]);
  const [aviso, setAviso] = useState('');
  const [baixaResolucao, setBaixaResolucao] = useState<ReadonlySet<string>>(() => new Set());
  const [ocupado, iniciar] = useTransition();
  const [ean, setEan] = useState('');
  const [pedido, setPedido] = useState<string | null>(null);
  // (extra) O SKU lido casa com mais de um produto: a lista para escolher (nada foi registrado).
  const [escolha, setEscolha] = useState<{ codigo: string; candidatos: ProdutoCandidato[] } | null>(null);
  const [descricao, setDescricao] = useState('');
  const campoEanRef = useRef<HTMLInputElement>(null);
  const campoDescricaoRef = useRef<HTMLInputElement>(null);
  const aberta = modo === 'aberta';

  useEffect(() => {
    if (pedido) campoDescricaoRef.current?.focus();
  }, [pedido]);
  useEffect(() => {
    if (erros.length === 0) return;
    // (extra, 11/12) Com o painel do item aberto, os erros aparecem nele (ele cobre a tela).
    const caixa = document.getElementById(ID_ERROS_PAINEL) ?? document.getElementById(ID_ERROS);
    caixa?.focus();
    caixa?.scrollIntoView({ block: 'center' });
  }, [erros]);

  const fonte = { envios, concluidos, evidencias };
  const slot = (tipo: TipoEvidencia, itemId: string | null) => estadoDoSlot({ tipo, itemId }, fonte);
  const tiradasDo = (itemId: string) => FOTOS_DO_PACOTE_V2.filter((t) => vagaTirada(slot(t, itemId)));
  // "Sem defeito" só vale enquanto a vaga do Defeito está vazia (a foto tirada depois desmarca no servidor).
  const semDefeitoValendo = (itemId: string) => semDefeito.has(itemId) && !vagaTirada(slot('PROD_DEFEITO', itemId));
  const rotulos = new Map(itens.map((i, n) => [i.id, rotuloDoItemRetirada(n + 1, { sku: i.sku, descricao: i.descricao })]));
  const etiqueta = slot('FOTO_1_ETIQUETA', null);
  // (extra, 11/12) O Vídeo de Prova de cada item: enviado, na fila ou ainda convertendo conta (como na devolução).
  const exigeVideo = videoExigidoNaRetirada(videoObrigatorio);
  const temVideo = (itemId: string) => vagaTirada(slot('VIDEO_PROVA', itemId));

  const falta = pendenciasDoEnvioRetirada({
    fotoEtiqueta: vagaTirada(etiqueta),
    itens: itens.map((i) => ({
      id: i.id,
      rotulo: rotulos.get(i.id) ?? '',
      semDefeito: semDefeitoValendo(i.id),
      fotos: [...tiradasDo(i.id).map((tipo) => ({ tipo })), ...(temVideo(i.id) ? [{ tipo: 'VIDEO_PROVA' as const }] : [])],
    })),
    chegadasEtiquetaAmarela: chegadas,
    videoObrigatorio,
  });
  const naFila = envios.filter((e) => e.estado !== 'erro').length;
  const semSinal = envios.some((e) => e.estado === 'pendente' && e.tentativas > 0);
  const exigidas = [etiqueta, ...itens.flatMap((i) => fotosExigidasDoItem({ semDefeito: semDefeitoValendo(i.id) }).map((t) => slot(t, i.id)))];
  const processandoExigidas = exigidas.filter((e) => e.tipo === 'enviada' && !e.pronta).length;
  const soChegadas = itens.length === 0 && chegadas > 0;

  // Foto subindo ou processando: pede os dados de novo de tempos em tempos (como a conferência).
  const processando =
    evidencias.some((e) => e.situacao === 'RECEBIDA' || e.situacao === 'PROCESSANDO') ||
    concluidos.some((c) => !evidencias.some((e) => e.id === c.evidenciaId));
  useEffect(() => {
    if (!processando) return;
    const relogio = window.setInterval(atualizar, 5_000);
    return () => window.clearInterval(relogio);
  }, [processando, atualizar]);

  async function escolherFoto(tipo: TipoEvidencia, itemId: string | null, arquivo: File) {
    setErros([]);
    // (extra, 11/12) O Vídeo de Prova do item vai como foi gravado (os mesmos limites da devolução).
    const video = tipo === 'VIDEO_PROVA';
    if (video && arquivo.size > LIMITE_VIDEO_BYTES) {
      setErros(['Vídeo grande demais (máximo 300 MB). Grave em 1080p, com até 2 minutos.']);
      return;
    }
    try {
      if ((FOTOS_DO_PACOTE_V2 as readonly string[]).includes(tipo) && itemId) {
        const largura = await larguraDaFoto(arquivo);
        const chave = `${itemId}:${tipo}`;
        setBaixaResolucao((atual) => {
          const novo = new Set(atual);
          if (largura !== null && largura < LARGURA_MINIMA) novo.add(chave);
          else novo.delete(chave);
          return novo;
        });
      }
      await adicionar({
        idCliente: novoIdCliente(),
        itemId,
        tipo,
        nome: video ? arquivo.name || 'video.mp4' : `${tipo.toLowerCase()}.jpg`,
        tipoConteudo: video ? arquivo.type || 'video/mp4' : 'image/jpeg',
        arquivo: video ? arquivo : await comprimirFoto(arquivo),
      });
      // A Defeito tirada desmarca o "Sem defeito" (o servidor faz o mesmo ao registrar).
      if (tipo === 'PROD_DEFEITO' && itemId) setSemDefeito((atual) => new Set([...atual].filter((id) => id !== itemId)));
    } catch {
      setErros([
        video ? 'Não foi possível ler este vídeo. Grave o Vídeo de Prova de novo.' : `Não foi possível ler esta foto. Tire a foto ${ROTULO_EVIDENCIA[tipo]} de novo pela câmera.`,
      ]);
    }
  }

  function aplicar(r: ResultadoAcaoRetirada): boolean {
    if (!r.ok) {
      setErros([r.mensagem]);
      return false;
    }
    setItens(r.itens);
    setSemDefeito(new Set(r.semDefeito ?? []));
    if (r.motivos) setMotivos(r.motivos);
    return true;
  }

  function mudar(fazer: () => Promise<ResultadoAcaoRetirada>, depois?: (r: Extract<ResultadoAcaoRetirada, { ok: true }>) => void) {
    setErros([]);
    setAviso('');
    iniciar(async () => {
      try {
        const r = await fazer();
        if (aplicar(r) && r.ok) depois?.(r);
      } catch {
        setErros([SEM_REDE]);
      }
    });
  }

  /** "Sem defeito" marca na hora (a caixa responde ao toque); se o servidor recusar, volta como estava. */
  function mudarSemDefeito(itemId: string, marcado: boolean) {
    const antes = semDefeito;
    const novo = new Set(antes);
    if (marcado) novo.add(itemId);
    else novo.delete(itemId);
    setSemDefeito(novo);
    setErros([]);
    setAviso('');
    iniciar(async () => {
      try {
        if (!aplicar(await acoes.semDefeito(retirada.id, itemId, marcado))) setSemDefeito(antes);
      } catch {
        setSemDefeito(antes);
        setErros([SEM_REDE]);
      }
    });
  }

  function bipar(lido: string, texto: string | null, escolhidoId?: string) {
    if (!lido.trim()) return;
    mudar(
      () => (escolhidoId === undefined ? acoes.bipar(retirada.id, lido, texto) : acoes.bipar(retirada.id, lido, texto, escolhidoId)),
      (r) => {
        if (r.escolher) {
          setEscolha(r.escolher);
          return;
        }
        setEscolha(null);
        if (r.pedirDescricao) {
          setPedido(r.pedirDescricao);
          setDescricao('');
          return;
        }
        setPedido(null);
        setEan('');
        const lidoNormalizado = lido.replace(/\s+/g, '').toUpperCase();
        const somado = r.itens.find((i) => i.id === r.somadoItemId) ?? r.itens.find((i) => i.eanLido === lidoNormalizado) ?? null;
        setAviso(somado ? `Somado: ${somado.descricao} (${somado.quantidade}).` : 'Produto somado.');
        if (window.matchMedia?.('(pointer: fine)').matches) campoEanRef.current?.focus();
      },
    );
  }

  /** Antes de tirar o item (Remover, Juntar), as fotos dele ainda na fila saem do aparelho: o servidor as recusaria. */
  async function descartarFotosDoItem(itemId: string) {
    for (const e of envios.filter((x) => x.itemId === itemId)) await descartar(e.idCliente);
  }

  function enviar() {
    setErros([]);
    iniciar(async () => {
      try {
        const r = await acoes.enviar(retirada.id, retirada.codigo);
        if (!r.ok) {
          setErros(r.erros);
          return;
        }
        // As recusadas de vez pelo servidor não têm mais para onde ir: saem do aparelho.
        for (const e of envios.filter((x) => x.estado === 'erro')) await descartar(e.idCliente);
        router.push(r.destino);
      } catch {
        setErros([SEM_REDE]);
      }
    });
  }

  function concluir() {
    setErros([]);
    iniciar(async () => {
      try {
        const r = await acoes.concluir(retirada.id);
        if (!aplicar(r)) return;
        router.refresh();
      } catch {
        setErros([SEM_REDE]);
      }
    });
  }

  function guardar() {
    setErros([]);
    iniciar(async () => {
      try {
        const r = await acoes.guardar(retirada.id, retirada.codigo, { dadosVersao: retirada.dadosVersao, decisaoVersao: retirada.decisaoVersao });
        if (r.ok) {
          router.push(r.destino);
          return;
        }
        setErros(r.erros);
        router.refresh();
      } catch {
        setErros([SEM_REDE]);
      }
    });
  }

  // O que trava o "Enviar" (como na devolução): a fila do aparelho primeiro, depois o que falta, depois o processamento.
  const motivoSemEnvio =
    naFila > 0
      ? semSinal
        ? `${naFila} ${naFila === 1 ? 'foto ainda na fila' : 'fotos ainda na fila'} (sem sinal)`
        : `Aguarde: ${naFila} ${naFila === 1 ? 'foto subindo' : 'fotos subindo'}.`
      : falta.length > 0
        ? falta.length === 1
          ? `Falta: ${falta[0]}.`
          : `Faltam ${falta.length} coisas para enviar (veja a lista).`
        : processandoExigidas > 0
          ? `Aguarde: ${processandoExigidas} ${processandoExigidas === 1 ? 'foto sendo processada' : 'fotos sendo processadas'}.`
          : null;

  const slotGuardado = slot('GUARDADO', null);
  const editada = retirada.editadaAposDecisaoEm !== null;
  const motivoSemGuardar = editada
    ? 'Você refez uma foto depois da decisão: aguarde o Gestor confirmar a edição.'
    : naFila > 0
      ? 'Aguarde: a foto ainda está subindo.'
      : slotGuardado.tipo !== 'enviada'
        ? 'Tire a foto do produto guardado no estoque.'
        : null;

  const itemDoPainel = itens.find((i) => i.id === painel) ?? null;
  const unidades = itens.reduce((n, i) => n + i.quantidade, 0);
  const avisoEdicao =
    modo === 'aguardando'
      ? 'O Gestor verá a foto nova.'
      : modo === 'guardar'
        ? 'Depois da decisão, a foto refeita fica no histórico, o Gestor é avisado e o "Guardei" espera ele confirmar.'
        : null;

  return (
    // (extra, 08/12) No computador (lg), duas colunas: a etiqueta, o bipar e a decisão à esquerda; os itens à direita.
    // Abaixo de lg nada muda (as classes são só lg:, e o div da esquerda é `contents`).
    <div className="flex flex-col gap-3 lg:grid lg:grid-cols-2 lg:items-start lg:gap-x-8">
      {aberta && retirada.correcaoPedidaMotivo && (
        <p role="note" className={`${ALERTA_ATENCAO} border-2 border-atencao lg:col-span-2`}>
          <span className="font-semibold">O Gestor pediu correção: </span>
          {retirada.correcaoPedidaMotivo}
        </p>
      )}
      {aberta && (
        <p className={`${ALERTA_ATENCAO} text-[15px] font-semibold lg:col-span-2`}>{AVISO_RETIRADA_FLUXO_NOVO}</p>
      )}
      {modo === 'aguardando' && (
        <p className="rounded-lg bg-destaque-suave px-3 py-2 text-sm font-medium text-destaque lg:col-span-2">
          {`Enviada para o Gestor${retirada.enviadaAnaliseEm ? ` em ${formatarDataHora(retirada.enviadaAnaliseEm)}` : ''}. Os itens não mudam mais; ainda dá para refazer as fotos (o Gestor verá a foto nova).`}
        </p>
      )}

      <div className="contents lg:col-start-1 lg:flex lg:flex-col lg:gap-3">
        {modo === 'guardar' && (
          <section
            aria-labelledby="titulo-decisao-retirada"
            data-vencida={retirada.vencida ? 'sim' : undefined}
            className={`flex flex-col gap-2 rounded-2xl border-2 p-4 ${retirada.vencida ? 'border-erro bg-erro-suave' : 'border-bom bg-bom-suave'}`}
          >
            <h2 id="titulo-decisao-retirada" className="text-base font-bold">
              O Gestor decidiu
            </h2>
            <p className="text-sm">
              {`Decidida${retirada.analisadaPorNome ? ` por ${retirada.analisadaPorNome}` : ''}${retirada.analisadaEm ? ` · ${formatarDataHora(retirada.analisadaEm)}` : ''}. Veja o destino de cada item abaixo.`}
            </p>
            {retirada.analiseObservacao && <p className="break-words text-sm">{`Obs. do Gestor: "${retirada.analiseObservacao}"`}</p>}
            {retirada.vencida && retirada.analisadaEm && (
              <p role="alert" className="font-semibold text-erro">{`Guarde hoje: decidida em ${formatarDiaMes(retirada.analisadaEm)}.`}</p>
            )}
          </section>
        )}

        {aviso && (
          <p role="status" className="text-sm font-semibold text-bom">
            {aviso}
          </p>
        )}
        {!itemDoPainel && <ListaErros erros={erros} id={ID_ERROS} />}

        {modo === 'guardar' && (
          <section aria-labelledby="titulo-guardar-retirada" className="flex flex-col gap-3">
            <h2 id="titulo-guardar-retirada" className="text-lg font-bold">
              Guardar no estoque
            </h2>
            <SlotEvidencia
              titulo={ROTULO_EVIDENCIA.GUARDADO}
              descricao={`${DESCRICAO_EVIDENCIA.GUARDADO}. Obrigatória para confirmar.`}
              estado={slotGuardado}
              aoEscolher={(a) => void escolherFoto('GUARDADO', null, a)}
              aoTentarDeNovo={(idCliente) => void tentarDeNovo(idCliente)}
            />
            {editada && <p className={ALERTA_ATENCAO}>Você refez uma foto depois da decisão: o Gestor precisa confirmar antes de guardar.</p>}
          </section>
        )}

        <section aria-labelledby="titulo-foto-etiqueta" className="flex flex-col gap-2">
          <h2 id="titulo-foto-etiqueta" className="text-base font-bold">
            Foto da etiqueta da retirada
          </h2>
          <SlotEvidencia
            titulo="Foto da etiqueta"
            descricao={`Etiqueta ${retirada.codigoEtiqueta} (o saco do armazém)`}
            estado={etiqueta}
            aoEscolher={(a) => void escolherFoto('FOTO_1_ETIQUETA', null, a)}
            aoTentarDeNovo={(id) => void tentarDeNovo(id)}
          />
        </section>

        {aberta && (
          <section aria-labelledby="titulo-bipar" className={`${CARTAO} flex flex-col gap-3`}>
            <h2 id="titulo-bipar" className="text-base font-bold">
              Bipar produto
            </h2>
            <LeitorCodigo
              rotulo="Ler código de barras"
              titulo="Leitor do código de barras"
              instrucao="Aponte para o código de barras do produto."
              aoLer={(codigo) => bipar(codigo, null)}
            />
            <form
              onSubmit={(e) => {
                e.preventDefault();
                bipar(ean, null);
              }}
              className="flex flex-col gap-1.5"
            >
              <label htmlFor="ean-retirada" className={ROTULO}>
                EAN do produto
              </label>
              <div className="flex gap-2">
                <input
                  ref={campoEanRef}
                  id="ean-retirada"
                  value={ean}
                  onChange={(e) => setEan(e.target.value)}
                  placeholder={DICA_EAN_OU_SKU}
                  autoCapitalize="characters"
                  autoComplete="off"
                  spellCheck={false}
                  enterKeyHint="go"
                  className={`${CAMPO} min-w-0 font-mono`}
                />
                <button type="submit" disabled={ocupado} className={`${BOTAO_SECUNDARIO} shrink-0`}>
                  Somar
                </button>
              </div>
            </form>
            {escolha && (
              <EscolhaDoProduto
                codigo={escolha.codigo}
                candidatos={escolha.candidatos}
                ocupado={ocupado}
                aoEscolher={(produtoId) => bipar(escolha.codigo, null, produtoId)}
                aoCancelar={() => setEscolha(null)}
              />
            )}
            {pedido && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  bipar(pedido, descricao);
                }}
                className={`${ALERTA_ATENCAO} flex flex-col gap-2`}
              >
                <p>
                  O EAN <span className="break-all font-mono">{pedido}</span> não está no cadastro. Escreva uma descrição curta do produto.
                </p>
                <label htmlFor="descricao-retirada" className={ROTULO}>
                  Descrição curta
                </label>
                <input
                  ref={campoDescricaoRef}
                  id="descricao-retirada"
                  value={descricao}
                  onChange={(e) => setDescricao(e.target.value)}
                  maxLength={TAMANHO_DESCRICAO}
                  autoComplete="off"
                  className={CAMPO}
                />
                <div className="flex flex-col gap-2 sm:flex-row">
                  <button type="submit" disabled={ocupado || !descricao.trim()} className={BOTAO_PRIMARIO}>
                    Incluir sem cadastro
                  </button>
                  <button type="button" onClick={() => setPedido(null)} className={BOTAO_SECUNDARIO}>
                    Cancelar
                  </button>
                </div>
              </form>
            )}
          </section>
        )}

        {aberta && <EtiquetaAmarela retiradaId={retirada.id} acoes={acoes.etiquetaAmarela} aoDarChegada={(n) => setChegadas((atual) => atual + n)} />}
      </div>

      <section aria-labelledby="titulo-itens" className="flex flex-col gap-3 lg:col-start-2">
        <h2 id="titulo-itens" className="text-base font-bold">
          {modo === 'guardar' ? `Itens e decisão (${unidades})` : `Itens (${unidades})`}
        </h2>
        {itens.length === 0 ? (
          <p className="rounded-lg border border-dashed border-borda-forte px-3 py-6 text-center text-sm text-texto-2">Nenhum produto bipado ainda.</p>
        ) : (
          itens.map((item) => (
            <ItemRetiradaV2
              key={item.id}
              item={item}
              rotulo={rotulos.get(item.id) ?? ''}
              fotos={tiradasDo(item.id).length}
              exigidas={fotosExigidasDoItem({ semDefeito: semDefeitoValendo(item.id) }).length}
              semDefeito={semDefeitoValendo(item.id)}
              video={temVideo(item.id) ? 'enviado' : exigeVideo ? 'falta' : 'opcional'}
              editavel={aberta}
              mostrarDecisao={modo === 'guardar'}
              ocupado={ocupado}
              podeJuntar={itens.some((o) => o.id !== item.id && mesmoProduto(item, o))}
              motivo={motivos[item.id]}
              aoInformarPedido={(numero, depois) =>
                mudar(
                  () => acoes.pedido(retirada.id, item.id, numero),
                  (r) => {
                    depois();
                    const m = r.motivos?.[item.id];
                    setAviso(numero ? (m?.tipo === 'achado' ? 'Pedido salvo: veja o motivo do cliente no item.' : 'Pedido salvo.') : 'Pedido tirado do item.');
                  },
                )
              }
              rotuloFotos={aberta ? 'Fotografar' : 'Ver e refazer fotos'}
              aoFotografar={() => setPainel(item.id)}
              aoMudarQuantidade={(delta) => mudar(() => acoes.quantidade(retirada.id, item.id, delta))}
              aoSeparar={(q) => mudar(() => acoes.separar(retirada.id, item.id, q))}
              aoJuntar={() =>
                mudar(async () => {
                  await descartarFotosDoItem(item.id);
                  return acoes.juntar(retirada.id, item.id);
                })
              }
              aoRemover={() =>
                mudar(async () => {
                  await descartarFotosDoItem(item.id);
                  return acoes.remover(retirada.id, item.id);
                })
              }
            />
          ))
        )}
      </section>

      {itemDoPainel && (
        <PainelFotosItem
          rotulo={rotulos.get(itemDoPainel.id) ?? ''}
          descricao={itemDoPainel.descricao}
          estadoDe={(tipo: FotoDoPacoteV2) => slot(tipo, itemDoPainel.id)}
          tiradas={tiradasDo(itemDoPainel.id).length}
          baixaResolucao={new Set(FOTOS_DO_PACOTE_V2.filter((t) => baixaResolucao.has(`${itemDoPainel.id}:${t}`)))}
          semDefeito={
            aberta && !vagaTirada(slot('PROD_DEFEITO', itemDoPainel.id))
              ? { marcado: semDefeito.has(itemDoPainel.id), aoMudar: (marcado) => mudarSemDefeito(itemDoPainel.id, marcado) }
              : null
          }
          aviso={avisoEdicao}
          desabilitado={ocupado}
          aoEscolher={(tipo, a) => void escolherFoto(tipo, itemDoPainel.id, a)}
          aoTentarDeNovo={(id) => void tentarDeNovo(id)}
          aoFechar={() => setPainel(null)}
          video={{ estado: slot('VIDEO_PROVA', itemDoPainel.id), exigido: exigeVideo, aoEscolher: (a) => void escolherFoto('VIDEO_PROVA', itemDoPainel.id, a) }}
          erros={erros}
        />
      )}

      {aberta && (
        <div className="acima-barra sticky z-20 -mx-4 flex flex-col gap-2 border-t border-borda bg-superficie px-4 py-3 sm:-mx-8 sm:px-8 md:bottom-0 lg:col-span-2 lg:mx-0 lg:rounded-xl lg:border">
          {soChegadas ? (
            <>
              <button
                type="button"
                onClick={concluir}
                disabled={ocupado || !vagaTirada(etiqueta) || naFila > 0}
                className={`${BOTAO_PRIMARIO} min-h-14 w-full text-lg`}
              >
                Concluir retirada
              </button>
              <p className="text-center text-[13px] text-texto-2">
                {`Só devoluções pela etiqueta amarela (${chegadas}): nada a analisar nem a guardar. (extra)`}
              </p>
            </>
          ) : (
            <>
              {falta.length > 1 && (
                <ul aria-label="O que falta para enviar" className="list-disc pl-5 text-sm text-texto-2">
                  {falta.map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                </ul>
              )}
              <button
                type="button"
                onClick={enviar}
                disabled={ocupado || motivoSemEnvio !== null}
                aria-describedby="motivo-envio-retirada"
                className={`${BOTAO_PRIMARIO} min-h-14 w-full text-lg`}
              >
                {ocupado ? 'Enviando…' : 'Enviar para o Gestor analisar'}
              </button>
              <p id="motivo-envio-retirada" className={`text-center text-[13px] ${motivoSemEnvio ? 'text-atencao' : 'text-texto-2'}`}>
                {motivoSemEnvio ?? 'Tudo pronto: o Gestor decide Estoque Bom ou Estoque Problema de cada item.'}
              </p>
            </>
          )}
        </div>
      )}

      {modo === 'guardar' && (
        <div className="acima-barra sticky z-20 -mx-4 flex flex-col gap-1 border-t border-borda bg-superficie px-4 py-3 sm:-mx-8 sm:px-8 md:bottom-0 lg:col-span-2 lg:mx-0 lg:rounded-xl lg:border">
          <button
            type="button"
            onClick={guardar}
            disabled={ocupado || motivoSemGuardar !== null}
            aria-describedby="motivo-guardar-retirada"
            className="inline-flex min-h-14 w-full items-center justify-center rounded-2xl bg-bom px-5 text-lg font-extrabold text-white disabled:opacity-60"
          >
            {ocupado ? 'Guardando…' : 'Guardei no estoque'}
          </button>
          <p id="motivo-guardar-retirada" className={`text-center text-[13px] ${motivoSemGuardar ? 'text-atencao' : 'text-texto-2'}`}>
            {motivoSemGuardar ?? 'Confirme só depois de pôr os itens no lugar.'}
          </p>
        </div>
      )}
    </div>
  );
}
