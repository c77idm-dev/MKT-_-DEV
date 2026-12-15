import type { Metadata } from 'next';
import { AtalhoReputacao } from '@/components/AtalhoReputacao';
import { BuscaAvancada } from '@/components/BuscaAvancada';
import { EtapasCelular } from '@/components/EtapasCelular';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { MensagemSucesso } from '@/components/MensagemSucesso';
import { MenuAcoesFluxo, type AcaoFluxo } from '@/components/MenuAcoesFluxo';
import { SecaoPlanilha } from '@/components/planilha/SecaoPlanilha';
import { BOTAO_PRIMARIO, VAZIO } from '@/components/estilos';
import { IconePlanilha } from '@/components/planilha/IconesPlanilha';
import { DivisaoEstoque } from '@/components/fiscal/DivisaoEstoque';
import { CartaoLote } from '@/components/lotes/CartaoLote';
import { obterDb } from '@/db';
import { primeiroValor, type ParametrosBusca } from '@/lib/parametros';
import { contagemParaDecidir } from '@/modules/analise/consultas';
import { mensagemApagada } from '@/modules/apagadas/dominio';
import { pode, type Acao } from '@/modules/auth/permissoes';
import { exigirOuBancada } from '@/modules/auth/servidor';
import { ETAPAS } from '@/modules/devolucoes/etapas';
import { montarQuadro } from '@/modules/devolucoes/quadro';
import { contarAfetamReputacao } from '@/modules/devolucoes/reputacao';
import { obterEscopo } from '@/modules/empresas/escopo-servidor';
import { lerParametrosPlanilha, urlSemVisao } from '@/modules/planilha/parametros';

export const metadata: Metadata = { title: 'Fluxo · Gestão de Devoluções' };

/**
 * Opção C (decisão do usuário em 19/11/2026): o menu "O que você quer fazer?" substitui as 4 entradas soltas no topo
 * (Recebimento, Nova devolução, Retiradas do Full e Planilha Volta ao armazém). Cada perfil vê só o que pode usar;
 * o Fiscal chega às Retiradas do Full ((extra), melhoria 3) e à planilha por aqui.
 * (E29) O Operador não vê o Fluxo (a Bancada é a tela dele); a Nova devolução é só do Gestor (cadastrar_devolucoes) e a
 * planilha, de quem acompanha. (E36, decisão do usuário 03/12) O Fluxo é só gestão: o "Receber pacote" saiu daqui
 * (receber e conferir são do Operador, na Bancada).
 */
const ACOES_FLUXO: (AcaoFluxo & { permissao: Acao; exceto?: Acao })[] = [
  { permissao: 'cadastrar_devolucoes', href: '/fluxo/devolucoes/nova', quando: 'Vai chegar uma devolução', rotulo: 'Nova devolução', icone: 'mais' },
  { permissao: 'ver_listas', href: '/fluxo/retiradas-full', quando: 'Voltou do armazém do ML', rotulo: 'Retiradas do Full', icone: 'caminhao' },
  {
    permissao: 'acompanhar',
    href: '/fluxo/estoque-bom',
    quando: 'Ver o que volta para venda',
    rotulo: 'Planilha Volta ao armazém',
    icone: 'planilha',
  },
  // (extra, 11/12/2026) Sem o Quadro no computador, a etapa 4 (Estoque Bom e Estoque Problema) ganha a sua entrada aqui, só
  // para o Fiscal (é onde ele emite a NF de devolução). O Gestor chega a ela pelo cartão em Configurações (decisão do Nathan).
  {
    permissao: 'gerir_fiscal',
    exceto: 'administrar',
    href: '/fluxo/etapa/4',
    quando: 'Ver Estoque Bom e Estoque Problema',
    rotulo: 'Destinação Fiscal e Estoque',
    icone: 'pacote',
  },
  // (extra, E34) As telas novas do Gestor: a Análise, o Histórico e as Conversas.
  { permissao: 'acompanhar', href: '/fluxo/analise', quando: 'Decidir o destino do que chegou', rotulo: 'Análise', icone: 'analise' },
  { permissao: 'acompanhar', href: '/fluxo/historico', quando: 'Ver o que já foi feito', rotulo: 'Histórico', icone: 'historico' },
  { permissao: 'acompanhar', href: '/fluxo/mensagens', quando: 'Falar com o Operador', rotulo: 'Conversas', icone: 'conversa' },
  // (extra) A aba Operador do Gestor (também no menu de abas).
  { permissao: 'analisar_devolucoes', href: '/operador', quando: 'Acompanhar o operador', rotulo: 'Operador', icone: 'pessoa' },
  // (extra, E29) O que foi apagado, de onde o Gestor restaura.
  { permissao: 'administrar', href: '/fluxo/apagadas', quando: 'Apagou algo por engano', rotulo: 'Apagadas', icone: 'lixeira' },
];

export default async function PaginaFluxo({ searchParams }: { searchParams: Promise<ParametrosBusca> }) {
  // (E29) O Fluxo é de quem acompanha; o Operador vai para a Bancada.
  const usuario = await exigirOuBancada('acompanhar');
  const parametros = await searchParams;
  // (extra, pedido do Nathan em 11/12/2026) Sem "Quadro | Planilha": o endereço antigo do Quadro cai na Planilha.
  const semVisao = urlSemVisao(parametros);
  if (semVisao) redirect(semVisao);
  const textoEtapa = primeiroValor(parametros.etapa);
  // (extra, E29) Depois de apagar uma devolução, o detalhe some: a confirmação aparece aqui. Só o código vem da URL.
  const apagada = primeiroValor(parametros.apagada).toUpperCase();
  const confirmacao = /^DEV-\d+$/.test(apagada) ? mensagemApagada(apagada) : null;
  const pedida = /^\d+$/.test(textoEtapa) ? Number(textoEtapa) : 0;
  // (extra, E34) Tudo da empresa ativa (contrato §3.3); a coluna dos lotes continua reunindo as empresas.
  const escopo = await obterEscopo(usuario, primeiroValor(parametros.empresa));
  const db = obterDb();
  const [quadro, afetamReputacao, paraDecidir] = await Promise.all([
    montarQuadro(db, escopo),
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
  const acoes = ACOES_FLUXO.filter((a) => pode(usuario.perfil, a.permissao) && !(a.exceto && pode(usuario.perfil, a.exceto)));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Devoluções</h1>
        <div className="flex flex-wrap items-center gap-3">
          {/* (extra, E34 D) No computador: o atalho mais usado, conforme as permissões; o menu segue para o resto.
              (E36) Sem o "Receber pacote": receber é do Operador, na Bancada. */}
          {pode(usuario.perfil, 'cadastrar_devolucoes') && (
            <Link href="/fluxo/devolucoes/nova" className={`${BOTAO_PRIMARIO} max-md:hidden`}>
              <IconePlanilha nome="mais" />
              Nova devolução
            </Link>
          )}
          <MenuAcoesFluxo acoes={acoes} secundario />
        </div>
      </div>
      {confirmacao && <MensagemSucesso texto={confirmacao} />}
      {/* (extra) "Afetam a reputação · N" ao lado de "Filtros" (aprovado pelo usuário); some quando N = 0. Na Planilha (computador),
          a barra de ferramentas da própria planilha faz esse papel; no celular, fica a Busca Avançada. */}
      <div className="md:hidden">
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
      {/* (extra, E33; 11/12/2026) No computador, só a Planilha: a escolha "Quadro | Planilha" saiu a pedido do Nathan. */}
      <div className="hidden md:block">
        <SecaoPlanilha
          escopo={escopo}
          atual={lerParametrosPlanilha(parametros)}
          afetamReputacao={afetamReputacao}
          podeCorrigir={pode(usuario.perfil, 'administrar')}
          paraDecidir={paraDecidir}
        />
      </div>
    </div>
  );
}
