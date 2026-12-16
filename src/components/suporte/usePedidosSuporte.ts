'use client';

import { useEffect, useState } from 'react';
import { esquemaListaPedidos, type PedidoResumo } from '@/modules/suporte/contrato';
import { enviar, erroDaResposta, MENSAGEM_SEM_RESPOSTA } from './envio';

export type EstadoPedidos = { tipo: 'carregando' } | { tipo: 'pronto'; pedidos: PedidoResumo[] } | { tipo: 'erro'; mensagem: string; semConta: boolean };

/**
 * (extra, E39) Os pedidos da pessoa, sempre pela rota `/api/suporte/pedidos` (o mesmo caminho do contador e da conversa).
 * Com `referencia`, só os pedidos sobre aquele código. `semConta`: 403, a pessoa não entrou pelo Bitbrain.
 */
export function usePedidosSuporte(referencia?: string): EstadoPedidos {
  const [estado, setEstado] = useState<EstadoPedidos>({ tipo: 'carregando' });

  useEffect(() => {
    let vivo = true;
    const url = referencia ? `/api/suporte/pedidos?referencia=${encodeURIComponent(referencia)}` : '/api/suporte/pedidos';
    void (async () => {
      const r = await enviar(url, { cache: 'no-store', headers: { accept: 'application/json' } });
      if (r?.ok) {
        const lida = esquemaListaPedidos.safeParse(await r.json().catch(() => null));
        if (vivo) setEstado(lida.success ? { tipo: 'pronto', pedidos: lida.data.pedidos } : { tipo: 'erro', mensagem: MENSAGEM_SEM_RESPOSTA, semConta: false });
        return;
      }
      const mensagem = await erroDaResposta(r);
      if (vivo) setEstado({ tipo: 'erro', mensagem, semConta: r?.status === 403 });
    })();
    return () => {
      vivo = false;
    };
  }, [referencia]);

  return estado;
}
