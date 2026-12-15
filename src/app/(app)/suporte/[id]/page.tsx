import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ALERTA_ATENCAO, LINK_VOLTAR } from '@/components/estilos';
import { ConversaSuporte } from '@/components/suporte/ConversaSuporte';
import { obterDb } from '@/db';
import { exigirUsuario } from '@/modules/auth/servidor';
import { configSuporte } from '@/modules/suporte/config';
import { idValido } from '@/modules/suporte/http';
import { bitbrainIdDoUsuario, MENSAGEM_SEM_BITBRAIN } from '@/modules/suporte/servidor';

export const metadata: Metadata = { title: 'Pedido ao suporte · Gestão de Devoluções' };
export const dynamic = 'force-dynamic';

/** (extra, E39) A conversa de um pedido de suporte. Quem confere que o pedido é da pessoa é o Bitbrain (404 se não for). */
export default async function PaginaPedidoSuporte({ params }: { params: Promise<{ id: string }> }) {
  const usuario = await exigirUsuario();
  if (!configSuporte().ligado) notFound();
  const id = idValido((await params).id);
  if (id === null) notFound();
  const bitbrainId = await bitbrainIdDoUsuario(obterDb(), usuario.id);

  return (
    <section className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      <Link href="/suporte" className={LINK_VOLTAR}>
        ← Meus pedidos
      </Link>
      {bitbrainId ? <ConversaSuporte pedidoId={id} /> : <p className={ALERTA_ATENCAO}>{MENSAGEM_SEM_BITBRAIN}</p>}
    </section>
  );
}
