import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ALERTA_ATENCAO, ALERTA_ERRO, BOTAO_PRIMARIO } from '@/components/estilos';
import { ListaPedidosSuporte } from '@/components/suporte/ListaPedidosSuporte';
import { obterDb } from '@/db';
import { exigirUsuario } from '@/modules/auth/servidor';
import { ErroSuporte, listarPedidos, mensagemDoErro } from '@/modules/suporte/cliente';
import { configSuporte } from '@/modules/suporte/config';
import type { PedidoResumo } from '@/modules/suporte/contrato';
import { bitbrainIdDoUsuario, MENSAGEM_SEM_BITBRAIN } from '@/modules/suporte/servidor';

export const metadata: Metadata = { title: 'Suporte · Gestão de Devoluções' };
export const dynamic = 'force-dynamic';

/** (extra, E39) Os pedidos de suporte da pessoa, abertos pelas Devoluções. */
export default async function PaginaSuporte() {
  const usuario = await exigirUsuario();
  const config = configSuporte();
  if (!config.ligado) notFound();
  const bitbrainId = await bitbrainIdDoUsuario(obterDb(), usuario.id);

  let pedidos: PedidoResumo[] = [];
  let erro: string | null = null;
  if (bitbrainId) {
    try {
      pedidos = await listarPedidos({ url: config.url, token: config.token, fetchFn: config.fetchFn }, bitbrainId);
    } catch (e) {
      erro = e instanceof ErroSuporte ? mensagemDoErro(e) : 'O suporte não respondeu. Tente de novo em instantes.';
    }
  }

  return (
    <section className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-bold">Suporte</h1>
        {bitbrainId && (
          <Link href="/suporte/novo?de=/suporte" className={BOTAO_PRIMARIO}>
            + Novo pedido
          </Link>
        )}
      </div>
      {!bitbrainId ? (
        <p className={ALERTA_ATENCAO}>{MENSAGEM_SEM_BITBRAIN}</p>
      ) : erro ? (
        <p role="alert" className={ALERTA_ERRO}>
          {erro}
        </p>
      ) : (
        <ListaPedidosSuporte pedidos={pedidos} />
      )}
    </section>
  );
}
