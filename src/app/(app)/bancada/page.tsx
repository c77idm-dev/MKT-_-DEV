import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { LINK_VOLTAR } from '@/components/estilos';
import { MensagemSucesso } from '@/components/MensagemSucesso';
import { RegistrarServiceWorker } from '@/components/pwa/RegistrarServiceWorker';
import { obterDb } from '@/db';
import { primeiroValor, type ParametrosBusca } from '@/lib/parametros';
import { pode } from '@/modules/auth/permissoes';
import { exigirPermissao } from '@/modules/auth/servidor';
import { codigoConferido, codigoDoAviso, mensagemConferida, mensagemEnviada, mensagemGuardada } from '@/modules/bancada/dominio';
import { contagemDaBancada, listarFilaBancada } from '@/modules/bancada/fila';
import { escopoDe } from '@/modules/empresas/escopo';
import { CAMINHO_SEM_EMPRESA, empresasEAtiva } from '@/modules/empresas/escopo-servidor';
import { empresasParaAbrirRetirada } from '@/modules/retiradas/empresa-pelo-pedido';
import { FormularioRecebimento } from '../fluxo/recebimento/FormularioRecebimento';
import { AbasEmpresa } from './AbasEmpresa';
import { FilaBancada } from './FilaBancada';
import { TirarConferidaDaUrl } from './TirarConferidaDaUrl';

export const metadata: Metadata = { title: 'Bancada · Gestão de Devoluções' };

/**
 * (E29, extra) Bancada do Operador: a tela inicial de quem só recebe e confere. No topo, "Chegou um pacote" (o Receber
 * pacote, com as proteções da câmera da E27); embaixo, o que espera conferência e as retiradas do Full abertas. (E36) O Gestor
 * não tem atalho para cá (a tela dele é só gestão); pelo link direto, ainda abre. Depois de concluir a conferência, o Operador volta para cá com o aviso
 * "DEV-… conferida." (`?conferida=`; só o código vem da URL).
 * (extra, E34) Por empresa: uma aba por empresa que a pessoa acessa (`?empresa=`, com o contador), e a fila só da empresa
 * ativa; as seções "Aguardando o Gestor" e "Para guardar" do fluxo novo; os avisos "enviada" e "guardada".
 */
export default async function PaginaBancada({ searchParams }: { searchParams: Promise<ParametrosBusca> }) {
  const usuario = await exigirPermissao('operar_devolucoes');
  const params = await searchParams;
  const { permitidas, ativa } = await empresasEAtiva(usuario, primeiroValor(params.empresa) || null);
  if (!ativa) redirect(CAMINHO_SEM_EMPRESA);
  const db = obterDb();
  // As abas: as empresas que recebem registro (ativas, fora do balde), mais a ativa (o Gestor pode estar no balde).
  const abas = permitidas.filter((e) => (e.ativa && !e.aClassificar) || e.id === ativa.id);
  // (extra, 11/12) As que recebem registro (ativas, fora do balde), com o código da sacola do Full.
  const [fila, contagem, paraReceber] = await Promise.all([
    listarFilaBancada(db, escopoDe(ativa, usuario)),
    abas.length > 1 ? contagemDaBancada(db, usuario, abas) : Promise.resolve({}),
    empresasParaAbrirRetirada(db, usuario),
  ]);
  const conferida = codigoConferido(primeiroValor(params.conferida));
  const enviada = codigoDoAviso(primeiroValor(params.enviada));
  const guardada = codigoDoAviso(primeiroValor(params.guardada));
  const aviso = conferida ? mensagemConferida(conferida) : enviada ? mensagemEnviada(enviada) : guardada ? mensagemGuardada(guardada) : null;
  return (
    // (extra, 08/12) No computador (lg), mais larga: o "Chegou um pacote" à esquerda e a fila à direita.
    <div className="mx-auto flex w-full max-w-md flex-col gap-4 lg:max-w-6xl">
      <RegistrarServiceWorker />
      {pode(usuario.perfil, 'acompanhar') && (
        <Link href="/fluxo" className={`${LINK_VOLTAR} -mb-2 self-start`}>
          ← Fluxo
        </Link>
      )}
      <div>
        <h1 className="text-xl font-bold">Bancada</h1>
        <p className="text-sm text-texto-2">Receba os pacotes, fotografe e guarde no estoque (extra).</p>
      </div>
      <AbasEmpresa empresas={abas} ativaId={ativa.id} contagem={contagem} />
      {aviso && <MensagemSucesso texto={aviso} />}
      {aviso && <TirarConferidaDaUrl />}
      {/* (extra, 08/12) Abaixo de lg os dois divs são `contents`: o celular fica como era. */}
      <div className="contents lg:grid lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:items-start lg:gap-8">
        <div className="contents lg:flex lg:flex-col lg:gap-4">
          <FormularioRecebimento empresaId={ativa.id} empresas={paraReceber} />
        </div>
        <FilaBancada fila={fila} />
      </div>
    </div>
  );
}
