'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ALERTA_ERRO, BOTAO_PRIMARIO } from '@/components/estilos';
import { esquemaListaPedidos, type PedidoResumo } from '@/modules/suporte/contrato';
import { enviar, erroDaResposta } from './envio';
import { ListaPedidosSuporte } from './ListaPedidosSuporte';

type Estado = { tipo: 'carregando' } | { tipo: 'pronto'; pedidos: PedidoResumo[] } | { tipo: 'erro'; mensagem: string; semConta: boolean };

/**
 * (extra, E39) Aba "Suporte do sistema" da conversa de um registro: os pedidos desta pessoa sobre o código e o botão
 * "Novo pedido sobre DEV-…". A tela de origem vai no `de` (o caminho desta página); o servidor confere o acesso ao código.
 */
export function PainelSuporteRegistro({ codigo }: { codigo: string }) {
  const [estado, setEstado] = useState<Estado>({ tipo: 'carregando' });
  // O painel só aparece depois do toque na aba (no navegador): ler o caminho aqui não diverge do HTML do servidor.
  const [de] = useState(() => (typeof window === 'undefined' ? '' : window.location.pathname));

  useEffect(() => {
    let vivo = true;
    void (async () => {
      const r = await enviar(`/api/suporte/pedidos?referencia=${encodeURIComponent(codigo)}`, { cache: 'no-store', headers: { accept: 'application/json' } });
      if (r?.ok) {
        const lida = esquemaListaPedidos.safeParse(await r.json().catch(() => null));
        if (vivo) setEstado(lida.success ? { tipo: 'pronto', pedidos: lida.data.pedidos } : { tipo: 'erro', mensagem: 'O suporte não respondeu. Tente de novo em instantes.', semConta: false });
        return;
      }
      const mensagem = await erroDaResposta(r);
      if (vivo) setEstado({ tipo: 'erro', mensagem, semConta: r?.status === 403 });
    })();
    return () => {
      vivo = false;
    };
  }, [codigo]);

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
