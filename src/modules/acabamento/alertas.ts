import type { DbOuTx } from '@/db/client';
import type { Perfil } from '@/modules/auth/perfis';
import type { Escopo } from '@/modules/empresas/tipos';
import type { TomSelo } from '@/modules/devolucoes/selos';
import { configML } from '@/modules/mercado-livre/config';
import { obterContaML } from '@/modules/mercado-livre/contas';
import { contaAtrasada, contarContasDiretasParaReconectar, contarContasIndisponiveis, listarContasBitbrain } from '@/modules/mercado-livre/contas-bitbrain';
import { sincronizacaoAtrasada } from '@/modules/mercado-livre/dominio';
import { contarRespostasParaDarNoML } from '@/modules/mercado-livre/respostas-manuais';
import {
  codigosDasRetiradas, contarRegistrosSemEmpresa, contarSemFornecedor, contestacoesComPrazoVencendo, devolucoesComAlertaLote, devolucoesComAnaliseParada,
  devolucoesComMLEncerradoAposChegada, devolucoesComPrazoVencendo, devolucoesDecididasNaoGuardadas, devolucoesEntreguesSemLeitura,
  lotesComAlertaNfCancelada, notasRejeitadas, retiradasComAnaliseParada, retiradasDecididasNaoGuardadas,
} from './alertas-devolucoes';
import { detalheDasEntradas, entradasDeEmergencia } from './alertas-emergencia';
import { operadoresComTodasAsEmpresas } from './alertas-empresas';
import { alertasDoPerfil, DEFINICAO_ALERTA, discoQuaseCheio, percentualUso, type IdAlerta, type UsoDisco } from './alertas-regras';
import { backupEstaAtrasado } from './backup';
import { usoDiscoMidia } from './disco';
import { contarFalhasAbertas } from './falhas';

export type AlertaPainel = { id: IdAlerta; titulo: string; quantidade: number | null; detalhe: string | null; tom: TomSelo; href: string };
export type FontesAlertas = { usoDisco?: () => Promise<UsoDisco | null> };

type Resultado = { quantidade: number | null; detalhe?: string | null } | null;

/**
 * (extra, E34) O painel é da empresa do escopo: os alertas por devolução contam só a empresa ativa. Os de sistema (contas do
 * ML, falhas, backup, disco), os de lote e os de empresa (vínculos, registros sem empresa) valem para todas.
 */
async function calcular(id: IdAlerta, db: DbOuTx, escopo: Escopo, perfil: Perfil, agora: Date, fontes: FontesAlertas): Promise<Resultado> {
  const contagem = (n: number): Resultado => (n > 0 ? { quantidade: n } : null);
  const condicao = (ativo: boolean): Resultado => (ativo ? { quantidade: null } : null);
  switch (id) {
    case 'prazo_ml': {
      const devs = await devolucoesComPrazoVencendo(db, escopo, agora);
      const contestacoes = perfil === 'GESTOR' ? await contestacoesComPrazoVencendo(db, escopo, agora) : [];
      return contagem(devs.length + contestacoes.length);
    }
    case 'respostas_ml':
      // D10: só no modo bitbrain, onde as respostas ao ML são dadas à mão.
      return configML().modo === 'bitbrain' ? contagem(await contarRespostasParaDarNoML(db, escopo)) : null;
    // (extra, E35) As retiradas do fluxo 2 somam nos dois alertas da análise.
    case 'guarda_vencida':
      return contagem((await devolucoesDecididasNaoGuardadas(db, escopo, agora)).length + (await retiradasDecididasNaoGuardadas(db, escopo, agora)).length);
    case 'analise_parada':
      return contagem((await devolucoesComAnaliseParada(db, escopo, agora)).length + (await retiradasComAnaliseParada(db, escopo, agora)).length);
    case 'conta_bitbrain_indisponivel':
      return configML().modo === 'bitbrain' ? contagem(await contarContasIndisponiveis(db)) : null;
    case 'nf_rejeitada': {
      const n = await notasRejeitadas(db, escopo);
      return contagem(n.devolucaoIds.length + n.lotes.length);
    }
    case 'conta_ml_reconectar':
      // (extra) Modo bitbrain: conta direta marcada que precisa reconectar; a quantidade é o número de contas.
      if (configML().modo === 'bitbrain') return contagem(await contarContasDiretasParaReconectar(db));
      return condicao((await obterContaML(db))?.situacao === 'RECONECTAR');
    case 'sincronizacao_ml': {
      // Modo bitbrain (§4.4): uma conta marcada parada há mais de 1 h já conta; a quantidade é o número de contas.
      if (configML().modo === 'bitbrain') return contagem((await listarContasBitbrain(db)).filter((c) => contaAtrasada(c, agora)).length);
      const conta = await obterContaML(db);
      return condicao(conta?.situacao === 'ATIVA' && sincronizacaoAtrasada(conta.ultimaSincronizacaoEm ?? conta.conectadaEm, agora));
    }
    case 'sem_fornecedor':
      return contagem(await contarSemFornecedor(db, escopo));
    case 'entregue_sem_leitura':
      return contagem((await devolucoesEntreguesSemLeitura(db, escopo, agora)).length);
    case 'ml_status_apos_chegada':
      return contagem((await devolucoesComMLEncerradoAposChegada(db, escopo, agora)).length);
    case 'lote_nf_cancelada':
      return contagem((await devolucoesComAlertaLote(db, escopo, agora)).length + (await lotesComAlertaNfCancelada(db, agora)).length);
    case 'operadores_todas_empresas': {
      const operadores = await operadoresComTodasAsEmpresas(db);
      return operadores.length > 0 ? { quantidade: operadores.length, detalhe: operadores.map((o) => o.nome).join(', ') } : null;
    }
    case 'sem_empresa':
      return contagem(await contarRegistrosSemEmpresa(db));
    case 'entrada_emergencia': {
      const usos = await entradasDeEmergencia(db, agora);
      return usos.length > 0 ? { quantidade: usos.length, detalhe: detalheDasEntradas(usos) } : null;
    }
    case 'falhas':
      return contagem(await contarFalhasAbertas(db));
    case 'backup':
      return condicao(await backupEstaAtrasado(db, agora));
    case 'disco': {
      const uso = await (fontes.usoDisco ?? usoDiscoMidia)();
      return uso && discoQuaseCheio(uso) ? { quantidade: null, detalhe: `${Math.round(percentualUso(uso))}% em uso` } : null;
    }
  }
}

/** Os alertas ativos do perfil, na ordem de prioridade. Só consulta o que o perfil vê. (extra, E34) Da empresa do escopo. */
export async function carregarAlertas(db: DbOuTx, escopo: Escopo, agora: Date = new Date(), fontes: FontesAlertas = {}): Promise<AlertaPainel[]> {
  const perfil = escopo.usuario.perfil;
  const ids = alertasDoPerfil(perfil);
  const resultados = await Promise.all(ids.map((id) => calcular(id, db, escopo, perfil, agora, fontes)));
  return ids.flatMap((id, i) => {
    const r = resultados[i];
    if (!r) return [];
    const def = DEFINICAO_ALERTA[id];
    return [{ id, titulo: def.titulo, quantidade: r.quantidade, detalhe: r.detalhe ?? null, tom: def.tom, href: def.href }];
  });
}

export type DetalheAlerta = { id: IdAlerta; titulo: string; devolucaoIds: string[]; links: { texto: string; href: string }[] };

const linkLote = (codigo: string) => ({ texto: codigo, href: `/lotes/${codigo}` });

async function detalhar(id: IdAlerta, db: DbOuTx, escopo: Escopo, agora: Date): Promise<Pick<DetalheAlerta, 'devolucaoIds' | 'links'>> {
  switch (id) {
    case 'prazo_ml': {
      const contestacoes = escopo.usuario.perfil === 'GESTOR' ? await contestacoesComPrazoVencendo(db, escopo, agora) : [];
      return {
        devolucaoIds: await devolucoesComPrazoVencendo(db, escopo, agora),
        links: contestacoes.map((c) => ({ texto: `Contestação da ${c.devolucaoCodigo}`, href: `/contestacoes/${c.id}` })),
      };
    }
    // (extra, E35) A retirada vira link pelo código: a parada abre o painel da análise; a não guardada, a página dela.
    case 'guarda_vencida': {
      const retiradas = await codigosDasRetiradas(db, escopo, await retiradasDecididasNaoGuardadas(db, escopo, agora));
      return {
        devolucaoIds: await devolucoesDecididasNaoGuardadas(db, escopo, agora),
        links: retiradas.map((codigo) => ({ texto: codigo, href: `/fluxo/retiradas-full/${codigo}` })),
      };
    }
    case 'analise_parada': {
      const retiradas = await codigosDasRetiradas(db, escopo, await retiradasComAnaliseParada(db, escopo, agora));
      return {
        devolucaoIds: await devolucoesComAnaliseParada(db, escopo, agora),
        links: retiradas.map((codigo) => ({ texto: codigo, href: `/fluxo/analise?codigo=${codigo}` })),
      };
    }
    case 'nf_rejeitada': {
      const n = await notasRejeitadas(db, escopo);
      return { devolucaoIds: n.devolucaoIds, links: n.lotes.map((l) => linkLote(l.codigo)) };
    }
    case 'entregue_sem_leitura':
      return { devolucaoIds: await devolucoesEntreguesSemLeitura(db, escopo, agora), links: [] };
    case 'ml_status_apos_chegada':
      return { devolucaoIds: await devolucoesComMLEncerradoAposChegada(db, escopo, agora), links: [] };
    case 'lote_nf_cancelada': {
      const codigos = await lotesComAlertaNfCancelada(db, agora);
      return { devolucaoIds: await devolucoesComAlertaLote(db, escopo, agora), links: codigos.map((l) => linkLote(l.codigo)) };
    }
    default:
      return { devolucaoIds: [], links: [] };
  }
}

/**
 * O que a página /fluxo/alertas lista: só os alertas que apontam devoluções (ou lotes e contestações) e que o perfil vê.
 * (extra, E34) Da empresa do escopo.
 */
export async function detalhesDosAlertas(db: DbOuTx, escopo: Escopo, agora: Date = new Date()): Promise<DetalheAlerta[]> {
  const ids = alertasDoPerfil(escopo.usuario.perfil);
  const todos = await Promise.all(ids.map(async (id) => ({ id, ...(await detalhar(id, db, escopo, agora)) })));
  return todos
    .filter((d) => d.devolucaoIds.length > 0 || d.links.length > 0)
    .map((d) => ({ ...d, titulo: DEFINICAO_ALERTA[d.id].titulo }));
}
