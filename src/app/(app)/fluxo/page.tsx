import type { Metadata } from 'next';
import { AlertasPainel, ALERTAS_NO_PAINEL } from '@/components/acabamento/AlertasPainel';
import { AtalhoReputacao } from '@/components/AtalhoReputacao';
import { BuscaAvancada } from '@/components/BuscaAvancada';
import { EtapasCelular } from '@/components/EtapasCelular';
import Link from 'next/link';
import { MensagemSucesso } from '@/components/MensagemSucesso';
import { MenuAcoesFluxo, type AcaoFluxo } from '@/components/MenuAcoesFluxo';
import { QuadroFluxo } from '@/components/QuadroFluxo';
import { AbasVisao } from '@/components/planilha/AbasVisao';
import { SecaoPlanilha } from '@/components/planilha/SecaoPlanilha';
import { BOTAO_PRIMARIO, BOTAO_SECUNDARIO, VAZIO } from '@/components/estilos';
import { IconePlanilha } from '@/components/planilha/IconesPlanilha';
import { DivisaoEstoque } from '@/components/fiscal/DivisaoEstoque';
import { CartaoLote } from '@/components/lotes/CartaoLote';
import { obterDb } from '@/db';
import { primeiroValor, type ParametrosBusca } from '@/lib/parametros';
import { carregarAlertas } from '@/modules/acabamento/alertas';
import { contagemParaDecidir } from '@/modules/analise/consultas';
import { mensagemApagada } from '@/modules/apagadas/dominio';
import { pode, type Acao } from '@/modules/auth/permissoes';
import { exigirOuBancada } from '@/modules/auth/servidor';
import { ETAPAS } from '@/modules/devolucoes/etapas';
import { montarQuadro } from '@/modules/devolucoes/quadro';
import { contarAfetamReputacao } from '@/modules/devolucoes/reputacao';
import { obterEscopo } from '@/modules/empresas/escopo-servidor';
import { lerParametrosPlanilha, lerVisao } from '@/modules/planilha/parametros';

export const metadata: Metadata = { title: 'Fluxo · Gestão de Devoluções' };

/**
 * Opção C (decisão do usuário em 19/11/2026): o menu "O que você quer fazer?" substitui as 4 entradas soltas no topo
 * (Recebimento, Nova devolução, Retiradas do Full e Planilha Volta ao armazém). Cada perfil vê só o que pode usar;
 * o Fiscal chega às Retiradas do Full ((extra), melhoria 3) e à planilha por aqui.
 * (E29) O Operador não vê o Fluxo (a Bancada é a tela dele); o "Receber pacote" do Gestor abre a Bancada, a Nova
 * devolução é só do Gestor (cadastrar_devolucoes) e a planilha, de quem acompanha.
 */
const ACOES_FLUXO: (AcaoFluxo & { permissao: Acao })[] = [
  {
    permissao: 'operar_devolucoes',
    href: '/bancada',
    quando: 'Chegou um pacote na bancada',
    rotulo: 'Receber pacote',
    icone: 'pacote',
    destaque: true,
  },
  { permissao: 'cadastrar_devolucoes', href: '/fluxo/devolucoes/nova', quando: 'Vai chegar uma devolução', rotulo: 'Nova devolução', icone: 'mais' },
  { permissao: 'ver_listas', href: '/fluxo/retiradas-full', quando: 'Voltou do armazém do ML', rotulo: 'Retiradas do Full', icone: 'caminhao' },
  {
    permissao: 'acompanhar',
    href: '/fluxo/estoque-bom',
    quando: 'Ver o que volta para venda',
    rotulo: 'Planilha Volta ao armazém',
    icone: 'planilha',
  },
  // (extra, E34) As telas novas do Gestor: a Análise, o Histórico e as Conversas.
  { permissao: 'acompanhar', href: '/fluxo/analise', quando: 'Decidir o destino do que chegou', rotulo: 'Análise', icone: 'analise' },
  { permissao: 'acompanhar', href: '/fluxo/historico', quando: 'Ver o que já foi feito', rotulo: 'Histórico', icone: 'historico' },
  { permissao: 'acompanhar', href: '/fluxo/mensagens', quando: 'Falar com o Operador', rotulo: 'Conversas', icone: 'conversa' },
  // (extra, E29) O que foi apagado, de onde o Gestor restaura.
  { permissao: 'administrar', href: '/fluxo/apagadas', quando: 'Apagou algo por engano', rotulo: 'Apagadas', icone: 'lixeira' },
];

export default async function PaginaFluxo({ searchParams }: { searchParams: Promise<ParametrosBusca> }) {
  // (E29) O quadro é de quem acompanha; o Operador vai para a Bancada.
  const usuario = await exigirOuBancada('acompanhar');
  const parametros = await searchParams;
  const textoEtapa = primeiroValor(parametros.etapa);
  // (extra, E29) Depois de apagar uma devolução, o detalhe some: a confirmação aparece aqui. Só o código vem da URL.
  const apagada = primeiroValor(parametros.apagada).toUpperCase();
  const confirmacao = /^DEV-\d+$/.test(apagada) ? mensagemApagada(apagada) : null;
  const pedida = /^\d+$/.test(textoEtapa) ? Number(textoEtapa) : 0;
  // (extra, E33) No computador a Planilha é a visão padrão; o Quadro por etapas é `?visao=quadro`. O celular não muda.
  const visao = lerVisao(parametros);
  // (extra, E34) Tudo da empresa ativa (contrato §3.3); a coluna dos lotes continua reunindo as empresas.
  const escopo = await obterEscopo(usuario, primeiroValor(parametros.empresa));
  const db = obterDb();
  const [quadro, alertas, afetamReputacao, paraDecidir] = await Promise.all([
    montarQuadro(db, escopo),
    carregarAlertas(db, escopo),
    contarAfetamReputacao(db, escopo),
    contagemParaDecidir(db, escopo),
  ]);
  // Coluna 4: os links Estoque Bom e Estoque Problema substituem o "Ver lista" (spec §6.4, D16).
  // Coluna 5: os lotes por fornecedor (decisão 15), contados em "lotes".
  const colunas = quadro.map((c) => {
    if (c.numero === 4) return { ...c, href: undefined };
    if (c.numero !== 5) return c;
    const lotes = c.lotes ?? [];
    return {
      ...c,
      unidade: { singular: 'lote', plural: 'lotes' },
      exibidos: lotes.length,
      conteudo:
        lotes.length > 0 ? (
          <ul className="flex flex-col gap-2">
            {lotes.map((l) => (
              <li key={l.id}>
                <CartaoLote lote={l} href={`/lotes/${l.codigo}`} />
              </li>
            ))}
          </ul>
        ) : (
          <p className={VAZIO}>Nenhum lote em andamento.</p>
        ),
    };
  });
  const estoque = quadro.find((c) => c.numero === 4)?.estoque;
  // Sem etapa válida na URL, o celular abre a primeira etapa que tem devoluções (ou a 1).
  const selecionada = ETAPAS.some((e) => e.numero === pedida) ? pedida : (colunas.find((c) => c.total > 0)?.numero ?? 1);
  const acoes = ACOES_FLUXO.filter((a) => pode(usuario.perfil, a.permissao));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Devoluções</h1>
        <div className="flex flex-wrap items-center gap-3">
          {/* (extra, E34 D) Na Planilha (computador): os dois atalhos mais usados, conforme as permissões; o menu segue para o resto. */}
          {visao === 'planilha' && (
            <>
              {pode(usuario.perfil, 'operar_devolucoes') && (
                <Link href="/bancada" className={`${BOTAO_SECUNDARIO} max-md:hidden`}>
                  Receber pacote
                </Link>
              )}
              {pode(usuario.perfil, 'cadastrar_devolucoes') && (
                <Link href="/fluxo/devolucoes/nova" className={`${BOTAO_PRIMARIO} max-md:hidden`}>
                  <IconePlanilha nome="mais" />
                  Nova devolução
                </Link>
              )}
            </>
          )}
          <MenuAcoesFluxo acoes={acoes} secundario={visao === 'planilha'} />
        </div>
      </div>
      {confirmacao && <MensagemSucesso texto={confirmacao} />}
      <AlertasPainel alertas={alertas} limite={ALERTAS_NO_PAINEL} />
      {/* (extra) "Afetam a reputação · N" ao lado de "Filtros" (aprovado pelo usuário); some quando N = 0. Na Planilha (computador),
          a barra de ferramentas da própria planilha faz esse papel; no celular e no Quadro, fica a Busca Avançada. */}
      <div className={visao === 'planilha' ? 'md:hidden' : undefined}>
        <BuscaAvancada acao="/fluxo/busca" filtros={{}} atalho={<AtalhoReputacao total={afetamReputacao} />} />
      </div>
      <div className="md:hidden">
        {/* Mobile-first: Estoque Bom / Estoque Problema no TOPO da etapa 4, acima dos cartões, pelo ponto de extensão
            `conteudoEtapa` da Parte A (o EtapasCelular é congelado; contrato §10, E5). */}
        <EtapasCelular
          colunas={colunas}
          selecionada={selecionada}
          conteudoEtapa={estoque ? { 4: <DivisaoEstoque bom={estoque.bom} problema={estoque.problema} /> } : undefined}
        />
      </div>
      <div className="hidden md:block">
        <AbasVisao visao={visao} />
      </div>
      <div className="hidden md:block">
        {visao === 'quadro' ? (
          <QuadroFluxo colunas={colunas} />
        ) : (
          <SecaoPlanilha
            escopo={escopo}
            atual={lerParametrosPlanilha(parametros)}
            afetamReputacao={afetamReputacao}
            podeCorrigir={pode(usuario.perfil, 'administrar')}
            paraDecidir={paraDecidir}
          />
        )}
      </div>
    </div>
  );
}
