import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { AbrirPorAncora } from '@/components/AbrirPorAncora';
import type { EvidenciaServidor } from '@/components/conferencia/estadoSlot';
import { ALERTA_ATENCAO, CARTAO, LINK_VOLTAR, ROTULO } from '@/components/estilos';
import { MensagemSucesso } from '@/components/MensagemSucesso';
import { RegistrarServiceWorker } from '@/components/pwa/RegistrarServiceWorker';
import { Selo } from '@/components/Selo';
import { obterDb } from '@/db';
import { formatarDataHora } from '@/lib/formatar';
import { primeiroValor, valorDaChave } from '@/lib/parametros';
import { diasParaSumir, textoSomeEm } from '@/modules/apagadas/dominio';
import { mostraOperacao, pode } from '@/modules/auth/permissoes';
import { exigirPermissao } from '@/modules/auth/servidor';
import { exigirAcessoRetirada } from '@/modules/empresas/acesso';
import { ErroEmpresa } from '@/modules/empresas/tipos';
import { listarEventos, rotuloDaAcao } from '@/modules/historico/eventos';
import { linksDasEvidencias } from '@/modules/midia/links-evidencias';
import { ROTULO_DESTINO, ROTULO_MOTIVO } from '@/modules/devolucoes/dominio';
import { obterRetirada } from '@/modules/retiradas/consultas';
import { detalheDoEventoRetirada } from '@/modules/retiradas/historico';
import { ehCodigoRetirada, ROTULO_SITUACAO_RETIRADA } from '@/modules/retiradas/dominio';
import {
  apagarRetiradaAcao,
  biparAcao,
  concluirAcao,
  destinoAcao,
  dividirAcao,
  juntarAcao,
  darChegadaEtiquetaAmarelaAcao,
  procurarEtiquetaAmarelaAcao,
  quantidadeAcao,
  reabrirRetiradaAcao,
  removerAcao,
  trocarDestinoRetiradaAcao,
} from './acoes';
import { CorrigirRetirada } from './CorrigirRetirada';
import { TelaRetirada } from './TelaRetirada';

type Props = { params: Promise<{ codigo: string }>; searchParams: Promise<{ ok?: string | string[] }> };

/** (extra, E29) Confirmações do Corrigir (Gestor) (o redirecionamento leva `?ok=`). */
const MENSAGEM_OK: Record<string, string> = {
  reaberta: 'Retirada reaberta. Corrija os itens e as quantidades e conclua de novo.',
  destino_trocado: 'Destino do item trocado. A mudança ficou no histórico. (extra)',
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

function Foto({ url, alt }: { url: string | undefined; alt: string }) {
  if (!url) return <span className="text-sm text-texto-2">Foto em processamento.</span>;
  return (
    <a href={url} target="_blank" rel="noreferrer" className="inline-flex min-h-11 w-fit">
      {/* eslint-disable-next-line @next/next/no-img-element -- link temporário de 10 min: não passa pelo otimizador de imagens */}
      <img src={url} alt={alt} className="size-24 rounded-lg object-cover" />
    </a>
  );
}

/** Retirada do Full (melhoria 3). Aberta + quem opera: a tela de conferência. Senão (Conferida ou Fiscal): só leitura. */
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
  const ok = valorDaChave(MENSAGEM_OK, primeiroValor((await searchParams).ok));
  const links = await linksDasEvidencias(r.evidencias);
  // (E36, decisão do usuário 03/12) Conferir a retirada é do Operador: o Gestor abre a aberta só para ver e corrigir.
  const mostraOperar = mostraOperacao(usuario.perfil);
  const aberta = r.situacao === 'ABERTA' && !apagada;

  const cabecalho = (
    <div className="flex flex-col gap-1">
      {/* (E29) Aberta, quem recebe pacotes volta para a Bancada. */}
      <Link href={mostraOperar && aberta ? '/bancada' : '/fluxo/retiradas-full'} className={LINK_VOLTAR}>
        ← {mostraOperar && aberta ? 'Bancada' : 'Retiradas do Full'}
      </Link>
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="font-mono text-xl font-bold">{r.codigo}</h1>
        <Selo texto={ROTULO_SITUACAO_RETIRADA[r.situacao]} tom={r.situacao === 'ABERTA' ? 'atencao' : 'bom'} />
        {apagada && <Selo texto="Apagada" tom="erro" />}
      </div>
      <p className="break-all text-sm text-texto-2">
        Retirada do Full · Etiqueta <span className="font-mono">{r.codigoEtiqueta}</span>
      </p>
      {ok && <MensagemSucesso texto={ok} />}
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

  // (extra, E29) Corrigir (Gestor): o último bloco da página, recolhido. Não aparece na apagada (ela volta por Apagadas).
  const corrigir = !apagada && (
    <>
      <AbrirPorAncora />
      <CorrigirRetirada
      codigo={r.codigo}
      situacao={r.situacao}
      perfil={usuario.perfil}
      itens={r.itens}
      acoes={{
        reabrir: reabrirRetiradaAcao.bind(null, r.id, r.codigo),
        apagar: apagarRetiradaAcao.bind(null, r.id, r.codigo),
        trocarDestino: trocarDestinoRetiradaAcao.bind(null, r.id, r.codigo),
      }}
      />
    </>
  );

  if (aberta && mostraOperar) {
    const evidencias: EvidenciaServidor[] = r.evidencias.map((e) => ({
      id: e.id,
      tipo: e.tipo,
      itemId: e.itemId,
      situacao: e.situacao,
      erro: e.erro,
      url: links.get(e.id) ?? null,
    }));
    return (
      <div className="mx-auto flex w-full max-w-md flex-col gap-3">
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
            etiquetaAmarela: { procurar: procurarEtiquetaAmarelaAcao, darChegada: darChegadaEtiquetaAmarelaAcao },
          }}
        />
        {corrigir}
      </div>
    );
  }

  const fotoEtiqueta = r.evidencias.find((e) => e.tipo === 'FOTO_1_ETIQUETA' && e.itemId === null && e.situacao !== 'FALHOU');
  const eventos = await listarEventos(db, 'retirada_full', r.id);
  const unidades = r.itens.reduce((n, i) => n + i.quantidade, 0);
  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-3">
      {cabecalho}
      {/* (E36) A instrução de conferir é para o Operador; o Gestor e o Fiscal só veem que não é devolução. */}
      <p className="rounded-lg bg-atencao-suave px-3 py-2 text-sm font-medium text-atencao">
        {mostraOperar ? 'Isto não é devolução. Confira os itens e guarde no estoque.' : 'Isto não é devolução: é mercadoria da empresa voltando do Full.'}
      </p>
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
      <section aria-labelledby="titulo-itens" className="flex flex-col gap-3">
        <h2 id="titulo-itens" className="text-base font-bold">
          Itens ({unidades})
        </h2>
        {r.itens.length === 0 && <p className="text-sm text-texto-2">Nenhum produto bipado.</p>}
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
      <section aria-labelledby="titulo-historico" className={CARTAO}>
        <h2 id="titulo-historico" className="mb-3 text-base font-bold">
          Histórico
        </h2>
        <ol className="flex flex-col gap-3">
          {eventos.map((e) => (
            <li key={e.id} className="flex flex-col text-sm">
              <span className="font-semibold">{ROTULO_FOTO[e.acao] ?? rotuloDaAcao(e.acao)}</span>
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
      </section>
      {corrigir}
    </div>
  );
}
