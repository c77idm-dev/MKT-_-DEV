'use client';

import { ALERTA_ERRO } from '@/components/estilos';
import { ListaPedidosSuporte } from './ListaPedidosSuporte';
import { usePedidosSuporte } from './usePedidosSuporte';

/** (extra, E39) A lista da `/suporte`, buscada no navegador pela rota (abrir a página não depende do Bitbrain responder). */
export function MeusPedidosSuporte() {
  const estado = usePedidosSuporte();
  if (estado.tipo === 'carregando') return <p className="text-sm text-texto-2">Carregando os pedidos…</p>;
  if (estado.tipo === 'erro') {
    return (
      <p role="alert" className={ALERTA_ERRO}>
        {estado.mensagem}
      </p>
    );
  }
  return <ListaPedidosSuporte pedidos={estado.pedidos} />;
}
