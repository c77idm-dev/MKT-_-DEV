import type { Metadata } from 'next';
import { FotoAmpliada } from '@/components/FotoAmpliada';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { AbrirPorAncora } from '@/components/AbrirPorAncora';
import { AvisoOutraEmpresa } from '@/components/empresas/AvisoOutraEmpresa';
import { HistoricoRecolhido } from '@/components/HistoricoRecolhido';
import type { EvidenciaServidor } from '@/components/conferencia/estadoSlot';
import { ALERTA_ATENCAO, CARTAO, LINK_VOLTAR, ROTULO } from '@/components/estilos';
import { MensagemSucesso } from '@/components/MensagemSucesso';
import { ConversaRetirada } from '@/components/chat/ConversaRetirada';
import { configSuporte } from '@/modules/suporte/config';
import { RegistrarServiceWorker } from '@/components/pwa/RegistrarServiceWorker';
import { Selo } from '@/components/Selo';
import { obterDb } from '@/db';
import { formatarDataHora } from '@/lib/formatar';
import { primeiroValor, valorDaChave } from '@/lib/parametros';
import { diasParaSumir, textoSomeEm } from '@/modules/apagadas/dominio';
import { mostraOperacao, pode } from '@/modules/auth/permissoes';
import { exigirPermissao } from '@/modules/auth/servidor';
import { lerConfiguracao } from '@/modules/configuracoes/ler';
import { exigirAcessoRetirada } from '@/modules/empresas/acesso';
import { empresasEAtiva } from '@/modules/empresas/escopo-servidor';
import { ErroEmpresa } from '@/modules/empresas/tipos';
import { listarEventos, rotuloDaAcao } from '@/modules/historico/eventos';
import { linksDasEvidencias } from '@/modules/midia/links-evidencias';
import { guardaVencida, ROTULO_DESTINO, ROTULO_MOTIVO } from '@/modules/devolucoes/dominio';
import { FOTOS_DO_PACOTE_V2, ROTULO_EVIDENCIA } from '@/modules/midia/dominio';
import { obterRetirada } from '@/modules/retiradas/consultas';
import { detalheDoEventoRetirada, ROTULOS_SO_DA_RETIRADA } from '@/modules/retiradas/historico';
import { ehCodigoRetirada, FLUXO_RETIRADA_E35, ROTULO_SITUACAO_RETIRADA } from '@/modules/retiradas/dominio';
import { processoDaRetirada } from '@/modules/retiradas/retiradas';
import { nomeComSacola } from '@/modules/retiradas/empresa-da-sacola';
import { rotuloDoItemRetirada } from '@/components/retiradas/rotuloItem';
import { MotivoDoItemRetirada } from '@/components/retiradas/MotivoDoItemRetirada';
import { motivosDosItensDaRetirada } from '@/modules/retiradas/motivo-do-pedido';
import {
  apagarRetiradaAcao,
  biparAcao,
  concluirAcao,
  destinoAcao,
  dividirAcao,
  enviarParaAnaliseAcao,
  guardarAcao,
  juntarAcao,
  mudarEmpresaRetiradaAcao,
  pedidoDoItemGestorAcao,
  pedidoDoItemAcao,
  criarPeloPedidoMLEtiquetaAmarelaAcao,
  darChegadaEtiquetaAmarelaAcao,
  procurarEtiquetaAmarelaAcao,
  quantidadeAcao,
  reabrirRetiradaAcao,
  removerAcao,
  semDefeitoAcao,
  separarAcao,
  trocarDestinoRetiradaAcao,
} from './acoes';
import { CorrigirRetirada } from './CorrigirRetirada';
import { SecaoAnaliseRetirada } from './secoes/SecaoAnaliseRetirada';
import { SecaoLinhaDoTempoRetirada } from './secoes/SecaoLinhaDoTempoRetirada';
import { TelaRetirada } from './TelaRetirada';
import { TelaRetiradaV2, type ModoRetiradaV2 } from './TelaRetiradaV2';
import { AVISO_RETIRADA, AVISO_RETIRADA_FLUXO_ANTIGO } from '../aviso';

type Props = { params: Promise<{ codigo: string }>; searchParams: Promise<{ ok?: string | string[] }> };

/** (extra, E29) Confirmações do Corrigir (Gestor) (o redirecionamento leva `?ok=`). */
const MENSAGEM_OK: Record<string, string> = {
  reaberta: 'Retirada reaberta. Corrija os itens e as quantidades e conclua de novo.',
  // (extra, E35) No fluxo novo a retirada reaberta volta ao Operador, que envia de novo para o Gestor analisar.
  reaberta_v2: 'Retirada reaberta. O Operador corrige os itens e as fotos e envia de novo para o Gestor analisar.',
  destino_trocado: 'Destino do item trocado. A mudança ficou no histórico. (extra)',
  // (extra, 14/12) O Gestor muda o pedido da etiqueta amarela do item em qualquer situação (Corrigir).
  pedido_salvo: 'Pedido da etiqueta amarela do item salvo. A mudança ficou no histórico. (extra)',
  pedido_tirado: 'Pedido da etiqueta amarela tirado do item. A mudança ficou no histórico. (extra)',
  // (extra, 11/12) "Mudar de empresa", como o da devolução.
  empresa_alterada: 'Empresa da retirada alterada. A mudança ficou no histórico. (extra)',
};

/** Na retirada as evidências são fotos (da etiqueta ou do item): o histórico fala de foto. */
const ROTULO_FOTO: Record<string, string> = {
  evidencia_enviada: 'Foto enviada',
  evidencia_refeita: 'Foto refeita',
  evidencia_processada: 'Foto processada',
  evidencia_falhou: 'Foto falhou no servidor',
};

export async function generateMetadata({ params }: Pick<Props, 'params'>): Promise<Metadata> {
  const { codigo } = await params;
  return { title: `${codigo} · Retirada do Full · Gestão de Devoluções` };
}

function Dado({ rotulo, mono = false, children }: { rotulo: string; mono?: boolean; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className={ROTULO}>{rotulo}</dt>
      <dd className={`break-words text-[15px] ${mono ? 'break-all font-mono' : ''}`}>{children}</dd>
    </div>
  );
}

/** (extra, E30) O selo do destino, com as cores do Estoque Bom e do Estoque Problema da conferência. */
function SeloDestino({ destino }: { destino: 'BOM' | 'PROBLEMA' }) {
  const cores = destino === 'BOM' ? 'bg-bom-suave text-bom' : 'bg-problema-suave text-problema';
  return <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${cores}`}>{ROTULO_DESTINO[destino]}</span>;
}

function Foto({ url, alt, grade = false }: { url: string | undefined; alt: string; grade?: boolean }) {
  if (!url) return <span className="text-sm text-texto-2">Foto em processamento.</span>;
  // Na grade de 4 colunas a miniatura ocupa a coluna (em 390 px a coluna tem menos de 96 px).
  return (
    <FotoAmpliada url={url} titulo={alt} className={`inline-flex min-h-11 ${grade ? 'w-full' : 'w-fit'}`}>
      {/* eslint-disable-next-line @next/next/no-img-element -- link temporário de 10 min: não passa pelo otimizador de imagens */}
      <img src={url} alt={alt} className={`${grade ? 'aspect-square w-full' : 'size-24'} rounded-lg object-cover`} />
    </FotoAmpliada>
  );
}

/** (extra, 11/12) O Vídeo de Prova de um item no só leitura: o player quando pronto, senão a situação. */
function VideoDoItem({ url, situacao, rotulo }: { url: string | undefined; situacao: string; rotulo: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[13px] font-semibold">{ROTULO_EVIDENCIA.VIDEO_PROVA}</span>
      {url ? (
        <video controls preload="metadata" src={url} aria-label={`${ROTULO_EVIDENCIA.VIDEO_PROVA} ${rotulo}`} className="aspect-video w-full rounded-lg bg-black" />
      ) : (
        <span className="text-sm text-texto-2">{situacao === 'PRONTA' ? 'Vídeo indisponível.' : 'Vídeo em processamento.'}</span>
      )}
    </div>
  );
}

/** (extra, E35) As fotos de um item (ou da retirada) no só leitura: miniaturas que abrem a foto. */
function Fotos({ fotos, links, rotulo }: { fotos: { id: string; tipo: keyof typeof ROTULO_EVIDENCIA }[]; links: Map<string, string>; rotulo: string }) {
  if (fotos.length === 0) return <p className="text-sm text-texto-2">Sem fotos.</p>;
  return (
    <ul aria-label={`Fotos ${rotulo}`} className="grid grid-cols-4 gap-2">
      {fotos.map((f) => (
        <li key={f.id} className="flex min-w-0 flex-col gap-0.5">
          <Foto url={links.get(f.id)} alt={`${ROTULO_EVIDENCIA[f.tipo]} ${rotulo}`} grade />
          <span className="text-[11px] text-texto-2">{ROTULO_EVIDENCIA[f.tipo]}</span>
        </li>
      ))}
    </ul>
  );
}

/** (extra, E35) Qual tela do Operador mostrar na retirada do fluxo novo (nenhuma: só leitura). */
function modoDoOperador(situacao: string): ModoRetiradaV2 | null {
  if (situacao === 'ABERTA') return 'aberta';
  if (situacao === 'AGUARDANDO_ANALISE') return 'aguardando';
  if (situacao === 'AGUARDANDO_GUARDAR') return 'guardar';
  return null;
}

/**
 * Retirada do Full (melhoria 3). Aberta + quem opera: a tela de conferência. Senão (Conferida ou Fiscal): só leitura.
 * (extra, E35) No fluxo novo (`fluxo_versao` 2), quem opera tem a tela de fotos e envio (Aberta), a de aguardar o Gestor e a
 * de guardar; o só leitura mostra a decisão por item, as fotos, a análise do Gestor, a linha do tempo e a conversa. O fluxo
 * antigo continua igual.
 */
export default async function PaginaRetirada({ params, searchParams }: Props) {
  const usuario = await exigirPermissao('ver_listas');
  const { codigo } = await params;
  if (!ehCodigoRetirada(codigo)) notFound();
  const db = obterDb();
  const ehGestor = pode(usuario.perfil, 'administrar');
  // (extra, E29) Só o Gestor abre a apagada (pela lista Apagadas), só para ver.
  const r = (await obterRetirada(db, codigo)) ?? (ehGestor ? await obterRetirada(db, codigo, { incluirApagada: true }) : null);
  if (!r) notFound();
  // (extra, E34) Só da empresa que a pessoa acessa; a de outra empresa é "não encontrada".
  if (!(await exigirAcessoRetirada(db, usuario, r.id).then(() => true, (erro: unknown) => (erro instanceof ErroEmpresa ? false : Promise.reject(erro))))) notFound();
  const apagada = r.apagadaEm !== null;
  const chaveOk = primeiroValor((await searchParams).ok);
  const links = await linksDasEvidencias(r.evidencias);
  // (E36, decisão do usuário 03/12) Conferir a retirada é do Operador: o Gestor abre a aberta só para ver e corrigir.
  const mostraOperar = mostraOperacao(usuario.perfil);
  const aberta = r.situacao === 'ABERTA' && !apagada;
  // (extra, E35) O fluxo da retirada vem gravado nela: a antiga segue a tela de hoje.
  const processo = await processoDaRetirada(db, usuario, r.id);
  if (!processo) notFound();
  const v2 = processo.fluxoVersao === FLUXO_RETIRADA_E35;
  const ok = valorDaChave(MENSAGEM_OK, v2 && chaveOk === 'reaberta' ? 'reaberta_v2' : chaveOk);
  const modo = v2 && mostraOperar && !apagada ? modoDoOperador(r.situacao) : null;
  const voltaParaBancada = mostraOperar && (v2 ? modo !== null : aberta);
  // (extra, 11/12; E34 R9-8, como na devolução) Aberta com outra empresa ativa (que a pessoa acessa): avisa de quem é e oferece
  // a troca. O Gestor também ganha as empresas do "Mudar de empresa" (ativas, fora do balde e diferentes da atual).
  const { permitidas, ativa } = await empresasEAtiva(usuario);
  const daRetirada = permitidas.find((e) => e.id === r.empresaId) ?? null;
  const outraEmpresa = daRetirada && ativa && daRetirada.id !== ativa.id ? daRetirada : null;
  const empresasParaMudar = {
    atual: daRetirada?.nome ?? null,
    opcoes: permitidas.filter((e) => e.ativa && !e.aClassificar && e.id !== r.empresaId).map((e) => ({ id: e.id, nome: e.nome })),
  };

  const cabecalho = (
    <div className="flex flex-col gap-1">
      {/* (E29) Aberta, quem recebe pacotes volta para a Bancada. */}
      <Link href={voltaParaBancada ? '/bancada' : '/fluxo/retiradas-full'} className={LINK_VOLTAR}>
        ← {voltaParaBancada ? 'Bancada' : 'Retiradas do Full'}
      </Link>
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="font-mono text-xl font-bold">{r.codigo}</h1>
        {/* (extra, E35) As duas situações novas também em atenção: só a Conferida é verde. */}
        <Selo texto={ROTULO_SITUACAO_RETIRADA[r.situacao]} tom={r.situacao === 'CONFERIDA' ? 'bom' : 'atencao'} />
        {apagada && <Selo texto="Apagada" tom="erro" />}
      </div>
      <p className="break-all text-sm text-texto-2">
        Retirada do Full · Etiqueta <span className="font-mono">{r.codigoEtiqueta}</span>
      </p>
      {/* (extra, 11/12) A empresa da retirada com o código da sacola dela ("GENERAL · sacola IDMS"). */}
      <p data-testid="empresa-no-cabecalho" className="text-sm font-semibold [overflow-wrap:anywhere]">
        Empresa: {r.empresaNome ? nomeComSacola(r.empresaNome, r.codigoSacola) : 'A classificar'}
      </p>
      {ok && <MensagemSucesso texto={ok} />}
      {outraEmpresa && <AvisoOutraEmpresa empresa={outraEmpresa} voltar={`/fluxo/retiradas-full/${r.codigo}`} oQue="Esta retirada" />}
      {r.apagadaEm && (
        <div className={`${ALERTA_ATENCAO} flex flex-col`}>
          <p>
            Apagada em {formatarDataHora(r.apagadaEm)}
            {r.apagadaPorNome ? ` por ${r.apagadaPorNome}` : ''}. {textoSomeEm(diasParaSumir(r.apagadaEm, new Date()))}. Para trazê-la de volta, use
            Restaurar em Apagadas. (extra)
          </p>
          <Link href="/fluxo/apagadas" className={LINK_VOLTAR}>
            Ir para Apagadas
          </Link>
        </div>
      )}
    </div>
  );

  // (extra, 14/12) O "Motivo do cliente" dos itens com o pedido da etiqueta amarela (fluxo novo).
  const motivos = v2 && r.itens.some((i) => i.pedidoMl) ? await motivosDosItensDaRetirada(db, usuario, r.id) : {};

  // (extra, E29) Corrigir (Gestor): o último bloco da página, recolhido. Não aparece na apagada (ela volta por Apagadas).
  const corrigir = !apagada && (
    <>
      <AbrirPorAncora />
      <CorrigirRetirada
      codigo={r.codigo}
      situacao={r.situacao}
      fluxoVersao={processo.fluxoVersao}
      perfil={usuario.perfil}
      itens={r.itens}
      empresas={empresasParaMudar}
      acoes={{
        reabrir: reabrirRetiradaAcao.bind(null, r.id, r.codigo),
        apagar: apagarRetiradaAcao.bind(null, r.id, r.codigo),
        trocarDestino: trocarDestinoRetiradaAcao.bind(null, r.id, r.codigo),
        mudarEmpresa: mudarEmpresaRetiradaAcao.bind(null, r.id, r.codigo),
        pedido: pedidoDoItemGestorAcao.bind(null, r.id, r.codigo),
      }}
      />
    </>
  );

  const evidencias: EvidenciaServidor[] = r.evidencias.map((e) => ({
    id: e.id,
    tipo: e.tipo,
    itemId: e.itemId,
    situacao: e.situacao,
    erro: e.erro,
    url: links.get(e.id) ?? null,
  }));
  // (extra, E35) A conversa da retirada, nos dois fluxos e em qualquer situação: quem opera e o Gestor escrevem; o Fiscal só lê
  // (o componente decide). A apagada não tem conversa (volta por Apagadas).
  const conversa = !apagada && (
    <ConversaRetirada retiradaId={r.id} codigo={r.codigo} podeResolver={pode(usuario.perfil, 'resolver_conversa')} suporte={configSuporte().ligado} />
  );


  if (modo) {
    // (extra, 11/12) O Vídeo de Prova de cada item segue Configurações › Conferência e mídias, como na devolução.
    const config = await lerConfiguracao(db);
    return (
      // (extra, 08/12) No computador (lg), mais larga: a TelaRetiradaV2 vira duas colunas.
      <div className="mx-auto flex w-full max-w-md flex-col gap-3 lg:max-w-6xl">
        <RegistrarServiceWorker />
        {cabecalho}
        <TelaRetiradaV2
          // De uma retirada para outra sem recarregar, o estado do aparelho (itens, "Sem defeito") recomeça.
          key={r.id}
          modo={modo}
          retirada={{
            id: r.id,
            codigo: r.codigo,
            codigoEtiqueta: r.codigoEtiqueta,
            dadosVersao: processo.dadosVersao,
            decisaoVersao: processo.decisaoVersao,
            enviadaAnaliseEm: processo.enviadaAnaliseEm,
            analisadaEm: processo.analisadaEm,
            analisadaPorNome: processo.analisadaPorNome,
            analiseObservacao: processo.analiseObservacao,
            editadaAposDecisaoEm: processo.editadaAposDecisaoEm,
            correcaoPedidaMotivo: processo.correcaoPedidaMotivo,
            vencida: modo === 'guardar' && guardaVencida(processo.analisadaEm, new Date()),
          }}
          itensIniciais={r.itens}
          semDefeitoInicial={processo.semDefeito}
          chegadasEtiquetaAmarelaIniciais={r.chegadasEtiquetaAmarela}
          evidencias={evidencias}
          videoObrigatorio={config.videoObrigatorio}
          motivosIniciais={motivos}
          acoes={{
            bipar: biparAcao,
            quantidade: quantidadeAcao,
            remover: removerAcao,
            separar: separarAcao,
            juntar: juntarAcao,
            semDefeito: semDefeitoAcao,
            pedido: pedidoDoItemAcao,
            concluir: concluirAcao,
            enviar: enviarParaAnaliseAcao,
            guardar: guardarAcao,
            etiquetaAmarela: { procurar: procurarEtiquetaAmarelaAcao, darChegada: darChegadaEtiquetaAmarelaAcao, criarEDarChegada: criarPeloPedidoMLEtiquetaAmarelaAcao },
          }}
        />
        {/* (extra, 08/12) No computador, o histórico e a conversa lado a lado; abaixo de lg o div é `contents`. */}
        <div className="contents lg:grid lg:grid-cols-2 lg:items-start lg:gap-x-8">
          {modo !== 'aberta' && <SecaoLinhaDoTempoRetirada retiradaId={r.id} codigo={r.codigo} />}
          {conversa}
        </div>
        {corrigir}
      </div>
    );
  }

  if (v2) {
    const semDefeito = new Set(processo.semDefeito);
    const valida = (e: (typeof r.evidencias)[number]) => e.situacao !== 'FALHOU' && e.situacao !== 'APAGADA' && e.tipo !== 'CHAT';
    const fotoEtiqueta = r.evidencias.find((e) => e.tipo === 'FOTO_1_ETIQUETA' && e.itemId === null && valida(e));
    const fotoGuardado = r.evidencias.find((e) => e.tipo === 'GUARDADO' && valida(e));
    const unidades = r.itens.reduce((n, i) => n + i.quantidade, 0);
    return (
      // (extra, 08/12) No computador (lg), mais larga; os itens em duas colunas.
      <div className="mx-auto flex w-full max-w-md flex-col gap-3 lg:max-w-5xl">
        {cabecalho}
        <p className="rounded-lg bg-atencao-suave px-3 py-2 text-sm font-medium text-atencao">{AVISO_RETIRADA}</p>
        {/* (extra, 08/12) No computador, os dados numa coluna estreita e os itens (ou a análise) ao lado; abaixo de lg o div é `contents`. */}
        <div className="contents lg:grid lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)] lg:items-start lg:gap-x-8">
          <section aria-labelledby="titulo-dados" className={CARTAO}>
            <h2 id="titulo-dados" className="sr-only">
              Dados da retirada
            </h2>
            <dl className="flex flex-col gap-3">
              <Dado rotulo="Recebida em">{formatarDataHora(r.recebidaEm)}</Dado>
              <Dado rotulo="Recebida por">{r.recebidaPorNome ?? 'usuário removido'}</Dado>
              {processo.enviadaAnaliseEm && <Dado rotulo="Enviada ao Gestor em">{formatarDataHora(processo.enviadaAnaliseEm)}</Dado>}
              {processo.analisadaEm && (
                <Dado rotulo="Decidida">{`${formatarDataHora(processo.analisadaEm)}${processo.analisadaPorNome ? ` por ${processo.analisadaPorNome}` : ''}`}</Dado>
              )}
              {processo.analiseObservacao && <Dado rotulo="Observação do Gestor">{processo.analiseObservacao}</Dado>}
              {processo.guardadaEm && (
                <Dado rotulo="Guardada">{`${formatarDataHora(processo.guardadaEm)}${processo.guardadaPorNome ? ` por ${processo.guardadaPorNome}` : ''}`}</Dado>
              )}
              {!processo.guardadaEm && r.concluidaEm && <Dado rotulo="Conferida em">{formatarDataHora(r.concluidaEm)}</Dado>}
              <Dado rotulo="Foto da etiqueta">
                {fotoEtiqueta ? <Foto url={links.get(fotoEtiqueta.id)} alt={`Foto da etiqueta ${r.codigoEtiqueta}`} /> : 'Sem foto'}
              </Dado>
              {fotoGuardado && (
                <Dado rotulo={ROTULO_EVIDENCIA.GUARDADO}>
                  <Foto url={links.get(fotoGuardado.id)} alt={`${ROTULO_EVIDENCIA.GUARDADO} ${r.codigo}`} />
                </Dado>
              )}
            </dl>
          </section>
          {/* (extra, 14/12) O Gestor e o Fiscal veem a análise; antes do primeiro envio ela não existe, e eles veem os itens (com
              o pedido e o "Motivo do cliente"), como quem opera. */}
          {mostraOperar || (!processo.enviadaAnaliseEm && !processo.analisadaEm) ? (
            <section aria-labelledby="titulo-itens" className="flex flex-col gap-3 lg:grid lg:grid-cols-2 lg:items-start">
              <h2 id="titulo-itens" className="text-base font-bold lg:col-span-2">
                Itens ({unidades})
              </h2>
              {r.itens.length === 0 && <p className="text-sm text-texto-2 lg:col-span-2">Nenhum produto bipado.</p>}
              {r.itens.map((item, n) => {
                const rotulo = rotuloDoItemRetirada(n + 1, { sku: item.sku, descricao: item.descricao });
                const fotos = r.evidencias.filter((e) => e.itemId === item.id && valida(e) && (FOTOS_DO_PACOTE_V2 as readonly string[]).includes(e.tipo));
                const video = r.evidencias.findLast((e) => e.itemId === item.id && valida(e) && e.tipo === 'VIDEO_PROVA');
                return (
                  <article key={item.id} aria-labelledby={`item-${item.id}`} className={`${CARTAO} flex flex-col gap-2`}>
                    <p className="text-[13px] font-semibold text-texto-2">{rotulo}</p>
                    <h3 id={`item-${item.id}`} className="min-w-0 break-words text-base font-bold">
                      {item.descricao}
                    </h3>
                    <p className="break-all font-mono text-[13px] text-texto-2">
                      {item.sku ? `${item.sku} · ` : ''}EAN {item.eanLido ?? '—'}
                    </p>
                    <p className="text-[15px]">
                      Quantidade: <span className="font-bold">{item.quantidade}</span>
                      {semDefeito.has(item.id) && <span className="text-texto-2"> · sem defeito</span>}
                    </p>
                    {/* (extra, 14/12) O pedido da etiqueta amarela e o que o cliente reclamou. */}
                    {item.pedidoMl && (
                      <p className="text-sm">
                        Pedido da etiqueta amarela: <span className="break-all font-mono font-semibold">{item.pedidoMl}</span>
                      </p>
                    )}
                    {motivos[item.id] && <MotivoDoItemRetirada motivo={motivos[item.id]} idItem={item.id} />}
                    <div className="flex flex-col gap-1" data-testid={`destino-${item.id}`}>
                      <span className="w-fit">
                        {item.destino ? <SeloDestino destino={item.destino} /> : <Selo texto="Aguardando a decisão do Gestor" tom="atencao" />}
                      </span>
                      {item.destino === 'PROBLEMA' && item.motivo && <p className="text-sm">Motivo: {ROTULO_MOTIVO[item.motivo]}</p>}
                    </div>
                    <Fotos fotos={fotos} links={links} rotulo={`do ${rotulo.charAt(0).toLowerCase()}${rotulo.slice(1)}`} />
                    {video && <VideoDoItem url={links.get(video.id)} situacao={video.situacao} rotulo={`do ${rotulo.charAt(0).toLowerCase()}${rotulo.slice(1)}`} />}
                  </article>
                );
              })}
            </section>
          ) : (
            <SecaoAnaliseRetirada retiradaId={r.id} codigo={r.codigo} />
          )}
        </div>
        {/* (extra, 08/12) No computador, o histórico e a conversa lado a lado; abaixo de lg o div é `contents`. */}
        <div className="contents lg:grid lg:grid-cols-2 lg:items-start lg:gap-x-8">
          <SecaoLinhaDoTempoRetirada retiradaId={r.id} codigo={r.codigo} />
          {conversa}
        </div>
        {corrigir}
      </div>
    );
  }

  if (aberta && mostraOperar) {
    return (
      // (extra, 08/12) Fluxo antigo: um pouco mais larga no computador (lg).
      <div className="mx-auto flex w-full max-w-md flex-col gap-3 lg:max-w-3xl">
        <RegistrarServiceWorker />
        {cabecalho}
        <TelaRetirada
          retirada={{ id: r.id, codigo: r.codigo, codigoEtiqueta: r.codigoEtiqueta }}
          itensIniciais={r.itens}
          chegadasEtiquetaAmarelaIniciais={r.chegadasEtiquetaAmarela}
          evidencias={evidencias}
          acoes={{
            bipar: biparAcao,
            quantidade: quantidadeAcao,
            remover: removerAcao,
            concluir: concluirAcao,
            destino: destinoAcao,
            dividir: dividirAcao,
            juntar: juntarAcao,
            etiquetaAmarela: { procurar: procurarEtiquetaAmarelaAcao, darChegada: darChegadaEtiquetaAmarelaAcao, criarEDarChegada: criarPeloPedidoMLEtiquetaAmarelaAcao },
          }}
        />
        {conversa}
        {corrigir}
      </div>
    );
  }

  const fotoEtiqueta = r.evidencias.find((e) => e.tipo === 'FOTO_1_ETIQUETA' && e.itemId === null && e.situacao !== 'FALHOU');
  const eventos = await listarEventos(db, 'retirada_full', r.id);
  const unidades = r.itens.reduce((n, i) => n + i.quantidade, 0);
  return (
    // (extra, 08/12) No computador (lg), mais larga; os itens em duas colunas.
    <div className="mx-auto flex w-full max-w-md flex-col gap-3 lg:max-w-5xl">
      {cabecalho}
      {/* (E36) A instrução de conferir é para o Operador; o Gestor e o Fiscal só veem o que é a retirada. */}
      <p className="rounded-lg bg-atencao-suave px-3 py-2 text-sm font-medium text-atencao">
        {mostraOperar ? AVISO_RETIRADA_FLUXO_ANTIGO : AVISO_RETIRADA}
      </p>
      {/* (extra, 08/12) No computador, os dados numa coluna estreita e os itens ao lado; abaixo de lg o div é `contents`. */}
      <div className="contents lg:grid lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)] lg:items-start lg:gap-x-8">
        <section aria-labelledby="titulo-dados" className={CARTAO}>
          <h2 id="titulo-dados" className="sr-only">
            Dados da retirada
          </h2>
          <dl className="flex flex-col gap-3">
            <Dado rotulo="Recebida em">{formatarDataHora(r.recebidaEm)}</Dado>
            <Dado rotulo="Recebida por">{r.recebidaPorNome ?? 'usuário removido'}</Dado>
            {r.concluidaEm && <Dado rotulo="Conferida em">{formatarDataHora(r.concluidaEm)}</Dado>}
            <Dado rotulo="Foto da etiqueta">
              {fotoEtiqueta ? <Foto url={links.get(fotoEtiqueta.id)} alt={`Foto da etiqueta ${r.codigoEtiqueta}`} /> : 'Sem foto'}
            </Dado>
          </dl>
        </section>
        <section aria-labelledby="titulo-itens" className="flex flex-col gap-3 lg:grid lg:grid-cols-2 lg:items-start">
          <h2 id="titulo-itens" className="text-base font-bold lg:col-span-2">
            Itens ({unidades})
          </h2>
          {r.itens.length === 0 && <p className="text-sm text-texto-2 lg:col-span-2">Nenhum produto bipado.</p>}
          {r.itens.map((item) => {
            const foto = r.evidencias.find((e) => e.itemId === item.id && e.situacao !== 'FALHOU');
            return (
              <article key={item.id} aria-labelledby={`item-${item.id}`} className={`${CARTAO} flex flex-col gap-2`}>
                <div className="flex items-start justify-between gap-2">
                  <h3 id={`item-${item.id}`} className="min-w-0 break-words text-base font-bold">
                    {item.descricao}
                  </h3>
                  {item.semCadastro && (
                    <span className="shrink-0 whitespace-nowrap">
                      <Selo texto="sem cadastro" tom="atencao" />
                    </span>
                  )}
                </div>
                <p className="break-all font-mono text-[13px] text-texto-2">
                  {item.sku ? `${item.sku} · ` : ''}EAN {item.eanLido ?? '—'}
                </p>
                <p className="text-[15px]">
                  Quantidade: <span className="font-bold">{item.quantidade}</span>
                </p>
                {/* (extra, E30) O que o Operador decidiu: o destino, o motivo e a observação. */}
                <div className="flex flex-col gap-1" data-testid={`destino-${item.id}`}>
                  <span className="w-fit">
                    {item.destino ? <SeloDestino destino={item.destino} /> : <Selo texto="Destino não decidido" tom="atencao" />}
                  </span>
                  {item.destino === 'PROBLEMA' && item.motivo && <p className="text-sm">Motivo: {ROTULO_MOTIVO[item.motivo]}</p>}
                  {item.observacao && <p className="break-words text-sm text-texto-2">Observação: {item.observacao}</p>}
                </div>
                {foto && <Foto url={links.get(foto.id)} alt={`Foto do item ${item.descricao}`} />}
              </article>
            );
          })}
        </section>
      </div>
      {/* (extra, 08/12) Recolhido: toca em "Histórico (N)" para ver. */}
      <HistoricoRecolhido idTitulo="titulo-historico" titulo="Histórico" total={eventos.length}>
        <ol className="flex flex-col gap-3">
          {eventos.map((e) => (
            <li key={e.id} className="flex flex-col text-sm">
              <span className="font-semibold">{ROTULO_FOTO[e.acao] ?? ROTULOS_SO_DA_RETIRADA[e.acao] ?? rotuloDaAcao(e.acao)}</span>
              {(() => {
                const detalhe = detalheDoEventoRetirada(e.acao, e.dados, (id) => r.itens.find((i) => i.id === id)?.descricao ?? null);
                return detalhe ? <span className="break-words text-sm">{detalhe}</span> : null;
              })()}
              <span className="text-xs text-texto-2">
                {formatarDataHora(e.em)} · {e.usuarioNome ?? 'Sistema'}
              </span>
            </li>
          ))}
        </ol>
      </HistoricoRecolhido>
      {conversa}
      {corrigir}
    </div>
  );
}
