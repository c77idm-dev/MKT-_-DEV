'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ALERTA_ERRO, BOTAO_PRIMARIO } from '@/components/estilos';
import { ListaPedidosSuporte } from './ListaPedidosSuporte';
import { usePedidosSuporte } from './usePedidosSuporte';

/**
 * (extra, E39) Aba "Suporte do sistema" da conversa de um registro: os pedidos desta pessoa sobre o código e o botão
 * "Novo pedido sobre DEV-…". A tela de origem vai no `de` (o caminho desta página); o servidor confere o acesso ao código.
 */
export function PainelSuporteRegistro({ codigo }: { codigo: string }) {
  const estado = usePedidosSuporte(codigo);
  // O painel só aparece depois do toque na aba (no navegador): ler o caminho aqui não diverge do HTML do servidor.
  const [de] = useState(() => (typeof window === 'undefined' ? '' : window.location.pathname));

  const novo = `/suporte/novo?${new URLSearchParams({ referencia: codigo, de: de || '/suporte' }).toString()}`;
  return (
    <div role="tabpanel" aria-label="Suporte do sistema" className="flex flex-col gap-3" data-testid="painel-suporte-registro">
      {estado.tipo === 'carregando' && <p className="text-sm text-texto-2">Carregando os pedidos…</p>}
      {estado.tipo === 'pronto' && <ListaPedidosSuporte pedidos={estado.pedidos} referencia={codigo} />}
      {estado.tipo === 'erro' && (
        <p role="alert" className={ALERTA_ERRO}>
          {estado.mensagem}
        </p>
      )}
      {!(estado.tipo === 'erro' && estado.semConta) && (
        <Link href={novo} className={`${BOTAO_PRIMARIO} self-start`}>
          {`Novo pedido sobre ${codigo}`}
        </Link>
      )}
    </div>
  );
}
