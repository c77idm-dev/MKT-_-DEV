import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ALERTA_ATENCAO, BOTAO_PRIMARIO } from '@/components/estilos';
import { MeusPedidosSuporte } from '@/components/suporte/MeusPedidosSuporte';
import { obterDb } from '@/db';
import { exigirUsuario } from '@/modules/auth/servidor';
import { configSuporte } from '@/modules/suporte/config';
import { bitbrainIdDoUsuario, MENSAGEM_SEM_BITBRAIN } from '@/modules/suporte/servidor';

export const metadata: Metadata = { title: 'Suporte · Gestão de Devoluções' };
export const dynamic = 'force-dynamic';

/**
 * (extra, E39) Os pedidos de suporte da pessoa, abertos pelas Devoluções. A lista vem pela rota `/api/suporte/pedidos`,
 * no navegador: um caminho só até o Bitbrain (o mesmo do contador, da aba e da conversa).
 */
export default async function PaginaSuporte({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const usuario = await exigirUsuario();
  if (!configSuporte().ligado) notFound();
  const bitbrainId = await bitbrainIdDoUsuario(obterDb(), usuario.id);
  // A tela de onde o botão do cabeçalho veio segue para o "Novo pedido" (o servidor normaliza ao gravar).
  const pedida = (await searchParams).de;
  const de = typeof pedida === 'string' && pedida.startsWith('/') ? pedida.slice(0, 200) : '/suporte';

  return (
    <section className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-bold">Suporte</h1>
        {bitbrainId && (
          <Link href={`/suporte/novo?de=${encodeURIComponent(de)}`} className={BOTAO_PRIMARIO}>
            + Novo pedido
          </Link>
        )}
      </div>
      {bitbrainId ? <MeusPedidosSuporte /> : <p className={ALERTA_ATENCAO}>{MENSAGEM_SEM_BITBRAIN}</p>}
    </section>
  );
}
