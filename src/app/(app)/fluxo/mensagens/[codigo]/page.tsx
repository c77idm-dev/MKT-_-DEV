import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ConversaDevolucao } from '@/components/chat/ConversaDevolucao';
import { configSuporte } from '@/modules/suporte/config';
import { ConversaRetirada } from '@/components/chat/ConversaRetirada';
import { Selo } from '@/components/Selo';
import { ALERTA_ATENCAO, LINK_VOLTAR } from '@/components/estilos';
import { obterDb } from '@/db';
import { pode } from '@/modules/auth/permissoes';
import { exigirPermissao } from '@/modules/auth/servidor';
import { cabecalhoDaConversa, rotuloSituacaoRetirada } from '@/modules/chat/cabecalho';
import { normalizarCodigoConversa } from '@/modules/chat/dominio';
import { ROTULO_CANAL } from '@/modules/devolucoes/dominio';
import { empresasEAtiva } from '@/modules/empresas/escopo-servidor';

type Props = { params: Promise<{ codigo: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { codigo } = await params;
  return { title: `Conversa ${codigo} · Gestão de Devoluções` };
}

/**
 * (extra, E34, Frente C) A conversa de uma devolução em tela cheia (celular primeiro): o "Perguntar ao Gestor" do
 * Operador, aberto a partir da devolução (Bancada, conferência, detalhe). O Gestor também chega aqui; o Fiscal só lê.
 * Inexistente, apagada e fora da empresa: a mesma "não encontrada".
 * (extra, E35, Frente C) O código RF-… abre a conversa da retirada do Full, com as mesmas regras e o selo "Retirada do Full".
 */
export default async function PaginaConversa({ params }: Props) {
  const usuario = await exigirPermissao('ver_listas');
  const codigo = normalizarCodigoConversa((await params).codigo);
  if (!codigo) notFound();
  const c = await cabecalhoDaConversa(obterDb(), usuario, codigo);
  if (!c) notFound();
  const { ativa } = await empresasEAtiva(usuario);
  const retirada = c.tipo === 'RETIRADA';
  const titulo =
    usuario.perfil === 'OPERADOR'
      ? 'Perguntar ao Gestor'
      : usuario.perfil === 'GESTOR'
        ? 'Conversa com o Operador'
        : retirada
          ? 'Conversa da retirada'
          : 'Conversa da devolução';
  const detalhes = (
    c.tipo === 'RETIRADA' ? [c.empresaNome, rotuloSituacaoRetirada(c.situacao), c.produto] : [c.empresaNome, c.canal ? ROTULO_CANAL[c.canal] : null, c.produto]
  )
    .filter(Boolean)
    .join(' · ');
  const voltar = retirada ? `/fluxo/retiradas-full/${c.codigo}` : `/fluxo/devolucoes/${c.codigo}`;

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-3 lg:max-w-4xl">
      <div>
        <Link href={voltar} className={`${LINK_VOLTAR} font-mono`}>
          ← {c.codigo}
        </Link>
        <h1 className="text-xl font-bold md:text-2xl">{titulo}</h1>
        {retirada && <Selo texto="Retirada do Full" tom="neutro" />}
        <p className="text-sm text-texto-2 [overflow-wrap:anywhere]">{detalhes}</p>
        {pode(usuario.perfil, 'acompanhar') && (
          <Link href="/fluxo/mensagens" className={LINK_VOLTAR}>
            Todas as conversas
          </Link>
        )}
      </div>
      {ativa && c.empresaId && ativa.id !== c.empresaId && c.empresaNome && (
        <p className={ALERTA_ATENCAO}>
          {retirada ? 'Esta retirada' : 'Esta devolução'} é da empresa {c.empresaNome}.
        </p>
      )}
      {c.tipo === 'RETIRADA' ? (
        <ConversaRetirada retiradaId={c.retiradaId} codigo={c.codigo} podeResolver={pode(usuario.perfil, 'resolver_conversa')} suporte={configSuporte().ligado} />
      ) : (
        <ConversaDevolucao devolucaoId={c.devolucaoId} codigo={c.codigo} podeResolver={pode(usuario.perfil, 'resolver_conversa')} suporte={configSuporte().ligado} />
      )}
    </div>
  );
}
