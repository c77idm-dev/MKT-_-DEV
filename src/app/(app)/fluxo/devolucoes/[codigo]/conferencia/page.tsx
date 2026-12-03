import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { ConversaDevolucao } from '@/components/chat/ConversaDevolucao';
import { AssistenteConferencia } from '@/components/conferencia/AssistenteConferencia';
import { TelaOperadorV2, type ModoOperadorV2 } from '@/components/conferencia/v2/TelaOperadorV2';
import { RegistrarServiceWorker } from '@/components/pwa/RegistrarServiceWorker';
import { obterDb } from '@/db';
import { primeiroValor } from '@/lib/parametros';
import { pode } from '@/modules/auth/permissoes';
import { exigirPermissao } from '@/modules/auth/servidor';
import { obterConferenciaComAcesso, type DadosConferencia } from '@/modules/conferencia/leitura';
import { FLUXO_E34, guardaVencida } from '@/modules/devolucoes/dominio';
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
  const links = await linksDasEvidencias(dados.evidencias);
  const evidencias = dados.evidencias.map((e) => ({ id: e.id, tipo: e.tipo, itemId: e.itemId, situacao: e.situacao, erro: e.erro, url: links.get(e.id) ?? null }));

  if (dados.fluxoVersao === FLUXO_E34) {
    const modo = modoDoFluxoNovo(dados, usuario.id);
    if (!modo) redirect(`/fluxo/devolucoes/${dados.codigo}`);
    return (
      <div className="mx-auto flex w-full max-w-md flex-col gap-6">
        <RegistrarServiceWorker />
        <TelaOperadorV2
          key={`${dados.status}-${dados.decisaoVersao}`}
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
        <SecaoHistorico devolucaoId={dados.id} codigo={dados.codigo} />
        <ConversaDevolucao devolucaoId={dados.id} codigo={dados.codigo} podeResolver={pode(usuario.perfil, 'resolver_conversa')} />
      </div>
    );
  }

  if (dados.status !== 'EM_CONFERENCIA' || dados.conferenteId !== usuario.id) redirect(`/fluxo/devolucoes/${dados.codigo}`);
  const passo = Number.parseInt(primeiroValor((await searchParams).passo), 10);
  return (
    <div className="mx-auto flex w-full max-w-md flex-col gap-4">
      <RegistrarServiceWorker />
      <AssistenteConferencia
        devolucao={{ id: dados.id, codigo: dados.codigo, rastreio: dados.rastreio }}
        itens={dados.itens}
        evidencias={evidencias}
        videoObrigatorio={dados.videoObrigatorio}
        passoInicial={Number.isFinite(passo) ? passo : 0}
        acoes={{ salvarItem: salvarItemAcao, registrarEan: registrarEanAcao, concluir: concluirAcao, desistir: desistirAcao, removerFotoAvaria: removerFotoAvariaAcao }}
      />
    </div>
  );
}
