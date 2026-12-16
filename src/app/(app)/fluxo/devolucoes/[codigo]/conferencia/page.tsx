import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { ConversaDevolucao } from '@/components/chat/ConversaDevolucao';
import { configSuporte } from '@/modules/suporte/config';
import { AssistenteConferencia } from '@/components/conferencia/AssistenteConferencia';
import { QuadroMotivoCliente } from '@/components/conferencia/QuadroMotivoCliente';
import { TelaOperadorV2, type ModoOperadorV2 } from '@/components/conferencia/v2/TelaOperadorV2';
import { RegistrarServiceWorker } from '@/components/pwa/RegistrarServiceWorker';
import { obterDb } from '@/db';
import { primeiroValor } from '@/lib/parametros';
import { pode } from '@/modules/auth/permissoes';
import { exigirPermissao } from '@/modules/auth/servidor';
import { obterConferenciaComAcesso, type DadosConferencia } from '@/modules/conferencia/leitura';
import { FLUXO_E34, guardaVencida } from '@/modules/devolucoes/dominio';
import { empresasEAtiva } from '@/modules/empresas/escopo-servidor';
import { motivoDoCliente } from '@/modules/mercado-livre/motivo-cliente';
import { linksDasEvidencias } from '@/modules/midia/links-evidencias';
import { SecaoHistorico } from '../secoes/SecaoHistorico';
import {
  concluirAcao,
  desistirAcao,
  editarUnidadeAcao,
  enviarParaAnaliseAcao,
  guardarNoEstoqueAcao,
  registrarEanAcao,
  removerFotoAvariaAcao,
  salvarItemAcao,
  salvarItemV2Acao,
} from './acoes';

type Props = { params: Promise<{ codigo: string }>; searchParams: Promise<{ passo?: string | string[] }> };

export async function generateMetadata({ params }: Pick<Props, 'params'>): Promise<Metadata> {
  const { codigo } = await params;
  return { title: `Conferência ${codigo} · Gestão de Devoluções` };
}

/** (extra, E34) Em que tela do fluxo novo a pessoa está; null = nada a fazer aqui (vai ao detalhe). */
function modoDoFluxoNovo(d: DadosConferencia, usuarioId: string): ModoOperadorV2 | null {
  if (d.status === 'EM_CONFERENCIA') return d.conferenteId === usuarioId ? 'conferencia' : null;
  if (d.status === 'AGUARDANDO_ANALISE') return 'aguardando';
  if (d.status === 'AGUARDANDO_GUARDAR') return 'guardar';
  return null;
}

/**
 * Spec §6.3 (etapa "Em Conferência / Triagem & Registro de Evidências"). Só quem está com a trava abre.
 * (extra, E34) Só da empresa que a pessoa acessa (senão, "não encontrada"). No fluxo novo, a mesma página é a tela do
 * Operador nos três passos: conferência (12 fotos), aguardando o Gestor (edição) e decidida ("Guardei no estoque"); embaixo,
 * a linha do tempo da devolução e a conversa com o Gestor.
 */
export default async function PaginaConferencia({ params, searchParams }: Props) {
  const usuario = await exigirPermissao('operar_devolucoes');
  const { codigo } = await params;
  const dados = await obterConferenciaComAcesso(obterDb(), usuario, codigo);
  if (!dados) notFound();
  // (extra, 11/12) O quadro "Motivo do cliente" no topo, nos dois fluxos: o Operador testa o que o cliente reclamou.
  const [links, motivo] = await Promise.all([linksDasEvidencias(dados.evidencias), motivoDoCliente(obterDb(), dados.id)]);
  const evidencias = dados.evidencias.map((e) => ({ id: e.id, tipo: e.tipo, itemId: e.itemId, situacao: e.situacao, erro: e.erro, url: links.get(e.id) ?? null }));

  if (dados.fluxoVersao === FLUXO_E34) {
    const modo = modoDoFluxoNovo(dados, usuario.id);
    if (!modo) redirect(`/fluxo/devolucoes/${dados.codigo}`);
    // R9-8: aberta de outra empresa (que a pessoa acessa), a tela avisa em vez de dizer "não encontrada".
    const { ativa } = await empresasEAtiva(usuario);
    const deOutraEmpresa = ativa !== null && dados.empresaId !== null && ativa.id !== dados.empresaId;
    return (
      // (extra, 08/12) No computador (lg), a tela usa a largura (a TelaOperadorV2 vira duas colunas).
      <div className="mx-auto flex w-full max-w-md flex-col gap-6 lg:max-w-6xl">
        <RegistrarServiceWorker />
        {deOutraEmpresa && (
          <p role="note" className="rounded-lg bg-atencao-suave px-3 py-2 text-sm font-semibold text-atencao">
            {`Esta devolução é da empresa ${dados.empresaNome ?? ''}.`}
          </p>
        )}
        <TelaOperadorV2
          key={dados.status}
          modo={modo}
          devolucao={{
            id: dados.id,
            codigo: dados.codigo,
            rastreio: dados.rastreio,
            canal: dados.canal,
            empresaId: dados.empresaId,
            empresaNome: dados.empresaNome,
            dadosVersao: dados.dadosVersao,
            decisaoVersao: dados.decisaoVersao,
            enviadaAnaliseEm: dados.enviadaAnaliseEm,
            analisadaEm: dados.analisadaEm,
            analisadaPorNome: dados.analisadaPorNome,
            analiseObservacao: dados.analiseObservacao,
            editadaAposDecisaoEm: dados.editadaAposDecisaoEm,
            correcaoPedidaMotivo: dados.correcaoPedidaMotivo,
            vencida: dados.status === 'AGUARDANDO_GUARDAR' && guardaVencida(dados.analisadaEm, new Date()),
          }}
          itens={dados.itens}
          evidencias={evidencias}
          videoObrigatorio={dados.videoObrigatorio}
          // Na conferência e na edição enquanto o Gestor não decidiu; no "Guardar no estoque" o teste já passou.
          quadroMotivo={modo === 'guardar' ? undefined : <QuadroMotivoCliente motivo={motivo} className="lg:col-span-2" />}
          acoes={{
            salvarItem: salvarItemV2Acao,
            registrarEan: registrarEanAcao,
            enviar: enviarParaAnaliseAcao,
            desistir: desistirAcao,
            editarUnidade: editarUnidadeAcao,
            guardar: guardarNoEstoqueAcao,
          }}
        />
        {/* A linha do tempo (Frente B, visão do Operador) e a conversa com o Gestor (Frente C): esqueletos até lá. */}
        {/* (extra, 08/12) No computador, o histórico e a conversa lado a lado; abaixo de lg o div é `contents`. */}
        <div className="contents lg:grid lg:grid-cols-2 lg:items-start lg:gap-x-8">
          <SecaoHistorico devolucaoId={dados.id} codigo={dados.codigo} />
          <ConversaDevolucao devolucaoId={dados.id} codigo={dados.codigo} podeResolver={pode(usuario.perfil, 'resolver_conversa')} suporte={configSuporte().ligado} />
        </div>
      </div>
    );
  }

  if (dados.status !== 'EM_CONFERENCIA' || dados.conferenteId !== usuario.id) redirect(`/fluxo/devolucoes/${dados.codigo}`);
  const passo = Number.parseInt(primeiroValor((await searchParams).passo), 10);
  return (
    // (extra, 08/12) Fluxo antigo: um pouco mais larga no computador (o assistente é de passos, uma coluna).
    <div className="mx-auto flex w-full max-w-md flex-col gap-4 lg:max-w-2xl">
      <RegistrarServiceWorker />
      <AssistenteConferencia
        devolucao={{ id: dados.id, codigo: dados.codigo, rastreio: dados.rastreio }}
        itens={dados.itens}
        evidencias={evidencias}
        videoObrigatorio={dados.videoObrigatorio}
        quadroMotivo={<QuadroMotivoCliente motivo={motivo} />}
        passoInicial={Number.isFinite(passo) ? passo : 0}
        acoes={{ salvarItem: salvarItemAcao, registrarEan: registrarEanAcao, concluir: concluirAcao, desistir: desistirAcao, removerFotoAvaria: removerFotoAvariaAcao }}
      />
    </div>
  );
}
