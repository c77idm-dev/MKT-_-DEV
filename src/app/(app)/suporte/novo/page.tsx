import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ALERTA_ATENCAO, LINK_VOLTAR } from '@/components/estilos';
import { FormularioPedidoSuporte } from '@/components/suporte/FormularioPedidoSuporte';
import { obterDb } from '@/db';
import { exigirUsuario } from '@/modules/auth/servidor';
import { configSuporte } from '@/modules/suporte/config';
import { bitbrainIdDoUsuario, MENSAGEM_SEM_BITBRAIN } from '@/modules/suporte/servidor';

export const metadata: Metadata = { title: 'Novo pedido ao suporte · Gestão de Devoluções' };
export const dynamic = 'force-dynamic';

const REFERENCIA = /^(DEV|RF)-\d{1,9}$/;
const primeiro = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * (extra, E39) Novo pedido ao suporte. `?referencia=` (só DEV-… ou RF-…) e `?de=` (o caminho de onde a pessoa veio) vão
 * para o servidor, que confere o acesso ao registro e normaliza a tela.
 */
export default async function PaginaNovoPedidoSuporte({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const usuario = await exigirUsuario();
  if (!configSuporte().ligado) notFound();
  const bitbrainId = await bitbrainIdDoUsuario(obterDb(), usuario.id);
  const busca = await searchParams;
  const pedida = primeiro(busca.referencia) ?? '';
  const referencia = REFERENCIA.test(pedida) ? pedida : null;
  const de = (primeiro(busca.de) ?? '/suporte').slice(0, 200);

  return (
    <section className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      <Link href="/suporte" className={LINK_VOLTAR}>
        ← Meus pedidos
      </Link>
      <h1 className="text-xl font-bold">Novo pedido ao suporte</h1>
      {bitbrainId ? <FormularioPedidoSuporte referencia={referencia} de={de} /> : <p className={ALERTA_ATENCAO}>{MENSAGEM_SEM_BITBRAIN}</p>}
    </section>
  );
}
